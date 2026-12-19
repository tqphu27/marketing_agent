import { Inject, Injectable } from '@nestjs/common';
import { cardBodySchemas, maxPostDaysAhead, type PipelineStep, type PostChange, type PostMoveInput, type SessionUser } from '@campaign/shared';
import type { Content, Plan, PlanItem, Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { BrandsService } from '../brands/brands.service';
import { weekdayOf } from '../owner-chat/chat-context';
import { createAssistantCard, planCardDays, type CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { recordEvent, type Actor } from './pipeline-events';
import { VideoWorkflow } from './video-workflow';
import { addDays, vnDate, weekStartOf } from './week';
import { refreshWeekCard } from './week-card';

type Tx = Prisma.TransactionClient;
type Post = PlanItem & { plan: Plan; content: Content | null };

const vnClock = (at: Date) => new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);
export const postTime = (at: Date) => { const day = vnDate(at); return `${weekdayOf(day)} ${day.slice(8, 10)}/${day.slice(5, 7)} lúc ${vnClock(at)}`; };

/**
 * Moving a planned post to another day, or cancelling it. The chat puts the change on a card for the owner's yes; the
 * plan screen asks in its own window. Both end in `apply`, so the rules are the same.
 */
@Injectable()
export class PostChanges {
  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly workflow: VideoWorkflow,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** A card for the owner's yes; nothing changes yet. A newer request about the same post replaces the older card. */
  propose(brandId: string, postId: string, asked: { type: 'cancel' } | ({ type: 'move'; day: string; time: string | null })) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const post = await this.open(tx, brandId, postId);
      const change: PostChange = asked.type === 'cancel' ? { type: 'cancel', delivered: Boolean(post.content) }
        : { type: 'move', at: this.newTime(post, asked.day, asked.time ?? vnClock(post.scheduledAt)).toISOString() };
      const now = new Date();
      const waiting = await tx.actionCard.findMany({
        where: { brandId, kind: 'post_change', state: 'pending', expiresAt: { gt: now }, payload: { path: ['body', 'postId'], equals: postId } }, select: { id: true, payload: true },
      });
      const same = waiting.find((card) => {
        const before = cardBodySchemas.post_change.safeParse((card.payload as CardPayload).body).data?.change;
        return before?.type === 'move' ? change.type === 'move' && before.at === change.at : before?.type === change.type && before.delivered === (change as { delivered?: boolean }).delivered;
      });
      if (same) return { waiting: true as const };
      await tx.actionCard.updateMany({ where: { id: { in: waiting.map((card) => card.id) }, state: 'pending' }, data: { state: 'expired' } });
      const text = change.type === 'move' ? `«${post.topic}»: ${postTime(post.scheduledAt)} → ${postTime(new Date(change.at))}`
        : `«${post.topic}», hẹn ${postTime(post.scheduledAt)}. ${change.delivered ? 'Bài đã giao rồi nên credit đã trừ không được hoàn lại.' : 'Bài chưa giao nên không trừ credit.'}`;
      await createAssistantCard(tx, brandId, 'post_change', { title: change.type === 'move' ? 'Đổi ngày đăng' : 'Huỷ bài', body: { postId, change, text } },
        change.type === 'move' ? 'Bạn xem lại ngày mới giúp mình nhé.' : 'Bạn chắc chắn muốn huỷ bài này chứ?', new Date(now.getTime() + this.config.CARD_TTL_HOURS * 3_600_000));
      return { waiting: false as const, text };
    });
  }

  /** From the plan screen: the owner already confirmed there. The team says it in the chat too, so both places agree. */
  async change(brandId: string, postId: string, user: SessionUser, asked: ({ type: 'move' } & PostMoveInput) | { type: 'cancel'; delivered: boolean }) {
    await this.brands.requireMember(user, brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const change: PostChange = asked.type === 'cancel' ? asked
        : { type: 'move', at: this.newTime(await this.open(tx, brandId, postId), asked.day, asked.time).toISOString() };
      const text = await this.apply(tx, brandId, postId, change, user.id);
      await tx.chatMessage.create({ data: { brandId, role: 'assistant', text, subjectType: 'post', subjectId: postId } });
    });
  }

  /** The owner said yes. Returns what to say back. Callers hold the brand lock. */
  async apply(tx: Tx, brandId: string, postId: string, change: PostChange, userId: string): Promise<string> {
    const post = await this.open(tx, brandId, postId);
    const by: Actor = { actor: 'owner', actorId: userId };
    const step: PipelineStep = post.content ? 'bundle_approval' : post.status === 'review' ? 'plan_approval' : 'script_write';
    if (change.type === 'move') {
      const at = new Date(change.at);
      this.checkTime(at);
      await this.move(tx, post, at);
      if (post.ideaId) await recordEvent(tx, { brandId, ideaId: post.ideaId, step, event: 'post_moved', by, detail: { from: post.scheduledAt.toISOString(), to: change.at } });
      return `Đội đã chuyển bài «${post.topic}» sang ${postTime(at)}.${post.content ? ' Nội dung bài giữ nguyên.' : ''}`;
    }
    // The owner agreed to what the card said about credit; a post delivered (and charged) since then is asked again.
    if (Boolean(post.content) !== change.delivered) throw ruleViolation('POST_CHANGED', 'Bài này vừa được giao và đã trừ credit trong lúc chờ bạn. Bạn xem bài trước, vẫn muốn huỷ thì gửi lại yêu cầu nhé.');
    await this.cancel(tx, post, by);
    if (post.ideaId) await recordEvent(tx, { brandId, ideaId: post.ideaId, step, event: 'post_cancelled', by, detail: { delivered: change.delivered } });
    return `Đội đã huỷ bài «${post.topic}». ${change.delivered ? 'Credit đã trừ không được hoàn lại; bạn vẫn xem được nội dung ở mục Nội dung.' : 'Không trừ credit cho bài này.'}`;
  }

  /** A post of this brand that is neither posted nor cancelled. */
  private async open(tx: Tx, brandId: string, postId: string): Promise<Post> {
    const post = await tx.planItem.findFirst({ where: { id: postId, brandId }, include: { plan: true, content: true } });
    if (!post) throw notFound('Không tìm thấy bài này.');
    if (post.status === 'cancelled') throw ruleViolation('POST_CANCELLED', 'Bài này đã huỷ rồi.');
    if (post.status === 'posted' || post.content?.status === 'posted') throw ruleViolation('POST_PUBLISHED', 'Bài này đã đăng nên không đổi ngày hay huỷ được nữa.');
    return post;
  }

  private newTime(post: Post, day: string, time: string) {
    const at = new Date(`${day}T${time}:00+07:00`);
    this.checkTime(at);
    if (at.getTime() === post.scheduledAt.getTime()) throw ruleViolation('NO_CHANGE', `Bài này đang hẹn đúng ${postTime(at)} rồi.`);
    return at;
  }

  private checkTime(at: Date) {
    const now = new Date();
    if (Number.isNaN(at.getTime()) || at <= now || vnDate(at) > addDays(vnDate(now), maxPostDaysAhead)) {
      throw ruleViolation('INVALID_TIME', `Giờ đăng phải sau lúc này và trong ${maxPostDaysAhead} ngày tới.`);
    }
  }

  private async move(tx: Tx, post: Post, at: Date) {
    const weekStart = new Date(`${weekStartOf(at)}T00:00:00Z`);
    let planId = post.planId;
    if (weekStart.getTime() !== post.plan.weekStart.getTime()) {
      const status = post.status === 'review' ? 'review' : 'approved';
      const target = await tx.plan.upsert({
        where: { brandId_weekStart: { brandId: post.brandId, weekStart } },
        create: { brandId: post.brandId, weekStart, status, estimateCredits: post.estimateCredits }, update: { estimateCredits: { increment: post.estimateCredits } },
      });
      planId = target.id;
    }
    await tx.planItem.update({ where: { id: post.id }, data: { scheduledAt: at, planId } });
    // The writing steps read the day from the idea.
    if (post.ideaId) await tx.contentIdea.update({ where: { id: post.ideaId }, data: { scheduledAt: at } });
    if (planId !== post.planId) await this.leavePlan(tx, post.planId, post.estimateCredits);
    for (const card of await this.cardsOf(tx, post, ['plan_review'])) {
      const payload = card.payload as CardPayload;
      const body = { ...payload.body, days: planCardDays({ type: post.type, channel: post.channel, scheduledAt: at, topic: post.topic }) };
      await tx.actionCard.updateMany({ where: { id: card.id, state: 'pending' }, data: { payload: { ...payload, body } as Prisma.InputJsonObject } });
    }
    await this.refreshWeek(tx, post);
  }

  private async cancel(tx: Tx, post: Post, by: Actor) {
    if (post.ideaId) await this.workflow.stopPost(tx, post.brandId, post.ideaId, by);
    await tx.planItem.update({ where: { id: post.id }, data: { status: 'cancelled' } });
    if (post.content) await tx.content.update({ where: { id: post.content.id }, data: { status: 'cancelled' } });
    await this.leavePlan(tx, post.planId, post.content ? 0 : post.estimateCredits);
    const cards = await this.cardsOf(tx, post);
    await tx.actionCard.updateMany({ where: { id: { in: cards.map((card) => card.id) }, state: 'pending' }, data: { state: 'expired' } });
    await this.refreshWeek(tx, post);
  }

  private async refreshWeek(tx: Tx, post: Post) {
    const idea = post.ideaId && await tx.contentIdea.findUnique({ where: { id: post.ideaId }, select: { weekDraftId: true } });
    if (idea && idea.weekDraftId) await refreshWeekCard(tx, idea.weekDraftId);
  }

  /** A week without this post: its estimate drops, and it counts as approved once nothing in it waits for approval. */
  private async leavePlan(tx: Tx, planId: string, credits: number) {
    const plan = await tx.plan.findUniqueOrThrow({ where: { id: planId }, include: { items: { select: { status: true } } } });
    const live = plan.items.filter((item) => item.status !== 'cancelled');
    await tx.plan.update({
      where: { id: planId },
      data: {
        estimateCredits: Math.max(0, plan.estimateCredits - credits),
        ...(plan.status === 'review' && live.length && live.every((item) => item.status !== 'review') ? { status: 'approved' } : {}),
      },
    });
  }

  /** Cards about this post still waiting for the owner. */
  private async cardsOf(tx: Tx, post: Post, kinds?: string[]) {
    const runs = post.ideaId ? (await tx.jobRun.findMany({ where: { brandId: post.brandId, ideaId: post.ideaId }, select: { id: true } })).map((run) => run.id) : [];
    const cards = await tx.actionCard.findMany({ where: { brandId: post.brandId, state: 'pending', ...(kinds ? { kind: { in: kinds } } : {}) }, select: { id: true, payload: true } });
    return cards.filter(({ payload }) => {
      const { workflowRunId, body } = payload as CardPayload;
      return body?.postId === post.id || (post.content && body?.contentId === post.content.id) || (workflowRunId && runs.includes(workflowRunId));
    });
  }
}
