import { Injectable, Logger } from '@nestjs/common';
import type { Content, PlanItem, Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { JobsService, queues } from '../jobs/jobs.service';
import { lockBrand } from './credit-balance';
import { postTime } from './post-changes';
import { PostReports } from './post-reports';
import { VideoWorkflow } from './video-workflow';

type Tx = Prisma.TransactionClient;
type Post = PlanItem & { content: Content | null };
const hour = 3_600_000;
/** A post still waiting for approval is brought up this long before its time: the evening before, for a morning post. */
export const reviewReminderHours = 12;
/** A post handed over just now already has its card in front of the owner. */
const freshMs = hour;
/** "Nhắc lại sau" on the publishing card. */
export const remindAgainHours = 24;

const same = (a: Date | null, b: Date) => a?.getTime() === b.getTime();

/** What the owner should hear about this post now; once for each time it is planned at. */
export function reminderFor(post: Post, now: Date): 'post' | 'review' | null {
  if (!post.content || post.isDemo || post.status === 'posted' || post.status === 'cancelled') return null;
  const due = post.scheduledAt <= now;
  if (post.content.status === 'approved') return due && (!same(post.postRemindedFor, post.scheduledAt) || (post.postRemindAt && post.postRemindAt <= now)) ? 'post' : null;
  if (post.content.status !== 'review' || due || same(post.reviewRemindedFor, post.scheduledAt)) return null;
  return post.scheduledAt.getTime() - now.getTime() <= reviewReminderHours * hour && now.getTime() - post.content.updatedAt.getTime() >= freshMs ? 'review' : null;
}

/** Reminds the owner in the chat, on a card in "Cần bạn làm" and in the app's notifications when a post's time has come. */
@Injectable()
export class PostReminders {
  private readonly logger = new Logger(PostReminders.name);

  constructor(
    private readonly database: Database, private readonly reports: PostReports, private readonly workflow: VideoWorkflow, private readonly jobs: JobsService,
  ) {}

  async run(now = new Date()) {
    const soon = new Date(now.getTime() + reviewReminderHours * hour);
    const rows = await this.database.$queryRaw<{ id: string; brand_id: string }[]>`
      SELECT p.id, p.brand_id FROM plan_items p JOIN contents c ON c.plan_item_id = p.id
      WHERE NOT p.is_demo AND p.status NOT IN ('posted', 'cancelled') AND (
        (c.status = 'approved' AND p.scheduled_at <= ${now} AND (p.post_reminded_for IS DISTINCT FROM p.scheduled_at OR p.post_remind_at <= ${now}))
        OR (c.status = 'review' AND p.scheduled_at > ${now} AND p.scheduled_at <= ${soon} AND p.review_reminded_for IS DISTINCT FROM p.scheduled_at))
      ORDER BY p.scheduled_at`;
    for (const row of rows) {
      try {
        await this.database.$transaction((tx) => this.remind(tx, row.brand_id, row.id, now));
      } catch (error) {
        this.logger.warn(`Không nhắc được bài ${row.id}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`);
      }
    }
  }

  private async remind(tx: Tx, brandId: string, postId: string, now: Date) {
    await lockBrand(tx, brandId);
    const post = await tx.planItem.findUniqueOrThrow({ where: { id: postId }, include: { content: true } });
    const kind = reminderFor(post, now);
    if (!kind) return;
    const content = post.content!;
    const at = postTime(post.scheduledAt);
    const again = kind === 'post' && same(post.postRemindedFor, post.scheduledAt);
    await tx.planItem.update({ where: { id: postId }, data: kind === 'post' ? { postRemindedFor: post.scheduledAt, postRemindAt: null } : { reviewRemindedFor: post.scheduledAt } });
    if (kind === 'post') {
      const text = `${again ? 'Đội nhắc lại: bài' : 'Bài'} «${post.topic}» đã tới giờ đăng (${at}). Bạn lấy caption trong gói đăng, đăng xong thì bấm "Đã đăng" nhé.`;
      const { cardId, made } = await this.reports.pack(tx, { ...post, content }, text);
      if (!made) await this.say(tx, post, text, cardId, 'Mở gói đăng');
    } else {
      const text = `Bài «${post.topic}» hẹn đăng ${at} mà chưa được duyệt. Bạn xem và duyệt để kịp giờ nhé.`;
      const waiting = await tx.actionCard.findFirst({
        where: { brandId, kind: 'asset_review', state: 'pending', expiresAt: { gt: new Date() }, payload: { path: ['body', 'contentId'], equals: content.id } }, orderBy: { createdAt: 'desc' }, select: { id: true },
      });
      if (waiting) await this.say(tx, post, text, waiting.id, 'Mở thẻ duyệt');
      else if (!post.ideaId || !await this.workflow.resendReview(tx, brandId, post.ideaId, content, text)) await this.say(tx, post, text);
    }
    const type = kind === 'post' ? 'post.due' : 'post.review_due';
    const stamp = (again ? post.postRemindAt! : post.scheduledAt).toISOString();
    for (const { userId } of await tx.brandMember.findMany({ where: { brandId }, select: { userId: true } })) {
      await this.jobs.send(tx, queues.notification, { userId, type, payload: { brandId, postId }, key: `${type}:${postId}:${stamp}:${userId}` });
    }
  }

  private say(tx: Tx, post: Post, text: string, cardId?: string, label = '') {
    return tx.chatMessage.create({ data: {
      brandId: post.brandId, role: 'assistant', text, subjectType: 'post', subjectId: post.id, ...(cardId ? { action: { type: 'open_card', cardId, label } } : {}),
    } });
  }
}
