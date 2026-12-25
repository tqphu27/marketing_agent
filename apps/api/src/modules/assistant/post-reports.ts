import { Inject, Injectable } from '@nestjs/common';
import { checkpointHours, type CardKind, type PostFigures } from '@campaign/shared';
import type { Content, PlanItem, Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { postTime } from './post-changes';
import { vnDate } from './week';

type Tx = Prisma.TransactionClient;
const metricKeys = ['views', 'likes', 'comments', 'shares', 'saves'] as const;
/** `made` is false when the numbers or link went onto a card that was already waiting. */
export type ReportCard = { cardId: string; made: boolean };

/** What the owner tells the team about a post they put up themselves: that it is up, and how it is doing. */
@Injectable()
export class PostReports {
  constructor(private readonly database: Database, @Inject(CONFIG) private readonly config: Config) {}

  /** "Đăng rồi nè", from the chat: filled in on a card, recorded when the owner taps it. */
  proposePosted(brandId: string, postId: string, told: { link: string | null; day: string | null }): Promise<ReportCard> {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const { content, ...post } = await this.delivered(tx, brandId, postId);
      if (content.status === 'review') throw ruleViolation('POST_NOT_APPROVED', 'Bài này còn chờ duyệt. Duyệt bài trên thẻ trước rồi mới ghi nhận đã đăng.');
      if (content.status === 'posted' && (!told.link || told.link === content.postUrl)) throw ruleViolation('ALREADY_POSTED', 'Bài này đã ghi nhận là đã đăng rồi.');
      if (told.day && (told.day > vnDate(new Date()) || told.day < vnDate(content.createdAt))) throw ruleViolation('INVALID_DAY', 'Ngày đăng phải từ lúc đội giao bài tới hôm nay.');
      const clock = new Date(post.scheduledAt.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);
      const at = told.day ? new Date(Math.min(Date.parse(`${told.day}T${clock}:00+07:00`), Date.now())).toISOString() : undefined;
      return this.put(tx, brandId, 'publish_pack', content.id, {
        title: content.status === 'posted' ? 'Thêm link bài đã đăng' : 'Ghi nhận bài đã đăng', context: post.topic,
        body: { contentId: content.id, caption: content.caption, hashtags: content.hashtags, suggestedAt: postTime(post.scheduledAt) },
      }, { reported: true, ...(told.link ? { draftUrl: told.link } : {}), ...(at ? { postedAt: at } : {}) }, 'Bạn xem lại rồi bấm lưu để đội ghi nhận bài này nhé.');
    });
  }

  /** The publishing card of an approved post, at its time or when the owner opens it again; the one still waiting is reused. */
  pack(tx: Tx, post: PlanItem & { content: Content }, text: string): Promise<ReportCard> {
    const { content } = post;
    return this.put(tx, post.brandId, 'publish_pack', content.id, {
      title: 'Đăng bài', context: post.topic, body: { contentId: content.id, caption: content.caption, hashtags: content.hashtags },
    }, { suggestedAt: postTime(post.scheduledAt) }, text);
  }

  /** "Mở lại gói đăng" on a card that ran out. */
  reopenPack(brandId: string, contentId: string) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const found = await tx.content.findFirst({ where: { id: contentId, brandId }, select: { planItemId: true } });
      if (!found) throw notFound('Không tìm thấy bài này.');
      const post = await this.delivered(tx, brandId, found.planItemId);
      if (post.content.status === 'posted') throw ruleViolation('ALREADY_POSTED', 'Bài này đã ghi nhận là đã đăng rồi.');
      if (post.content.status !== 'approved') throw ruleViolation('POST_NOT_APPROVED', 'Bài này chưa được duyệt nên chưa có gói đăng.');
      return this.pack(tx, post, `Gói đăng của bài «${post.topic}» đây. Đăng xong bạn bấm "Đã đăng" nhé.`);
    });
  }

  /** Numbers the owner typed, in the chat or (`entered`) on the post itself, put on a card to check and send. */
  proposeFigures(brandId: string, postId: string, told: Partial<PostFigures> & { views: number }, entered = false): Promise<ReportCard> {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const { content, topic } = await this.delivered(tx, brandId, postId);
      if (content.status !== 'posted' || !content.postedAt) throw ruleViolation('NOT_POSTED', 'Bài này chưa ghi nhận là đã đăng. Ghi nhận đã đăng trước rồi mới nhập số liệu.');
      const hours = (Date.now() - content.postedAt.getTime()) / 3_600_000;
      const checkpoint = checkpointHours.filter((item) => item <= hours).at(-1) ?? 0;
      const before = await tx.contentMetric.findUnique({ where: { contentId_checkpointHours: { contentId: content.id, checkpointHours: checkpoint } } });
      // What they left out keeps the number already on file for this checkpoint.
      const draft = Object.fromEntries(metricKeys.flatMap((key) => { const value = told[key] ?? before?.[key]; return value === undefined ? [] : [[key, value]]; }));
      return this.put(tx, brandId, 'metrics_request', content.id, {
        title: checkpoint ? `Số liệu bài sau ${checkpoint} giờ` : 'Số liệu bài mới đăng', context: topic, body: { contentId: content.id, checkpointHours: checkpoint },
      }, { draft }, entered ? `Số liệu bạn vừa nhập cho bài «${topic}».` : 'Bạn xem lại số rồi bấm gửi để đội lưu nhé.', checkpoint);
    });
  }

  /** The owner's yes. Callers hold no lock: the card settles once, and a post cancelled meanwhile stays cancelled. */
  async recordPosted(tx: Tx, brandId: string, contentId: string, postUrl: string | null, postedAt?: unknown) {
    const content = await tx.content.findFirst({ where: { id: contentId, brandId, status: { not: 'cancelled' } }, select: { status: true, planItemId: true } });
    if (!content) return;
    if (content.status === 'posted') {
      if (postUrl) await tx.content.update({ where: { id: contentId }, data: { postUrl } });
      return;
    }
    const told = typeof postedAt === 'string' ? Date.parse(postedAt) : Number.NaN;
    await tx.content.update({ where: { id: contentId }, data: { status: 'posted', postedAt: new Date(Number.isNaN(told) ? Date.now() : Math.min(told, Date.now())), postUrl } });
    await tx.planItem.update({ where: { id: content.planItemId }, data: { status: 'posted' } });
  }

  private async delivered(tx: Tx, brandId: string, postId: string): Promise<PlanItem & { content: Content }> {
    const post = await tx.planItem.findFirst({ where: { id: postId, brandId }, include: { content: true } });
    if (!post) throw notFound('Không tìm thấy bài này.');
    if (post.status === 'cancelled' || post.content?.status === 'cancelled') throw ruleViolation('POST_CANCELLED', 'Bài này đã huỷ rồi.');
    if (!post.content) throw ruleViolation('NOT_DELIVERED', 'Đội chưa giao nội dung của bài này.');
    return { ...post, content: post.content };
  }

  /** One waiting card per post and kind (and checkpoint): told again, the newest words replace what it was filled with. */
  private async put(tx: Tx, brandId: string, kind: CardKind, contentId: string, payload: CardPayload, filled: Record<string, unknown>, text: string, checkpoint?: number): Promise<ReportCard> {
    const now = new Date();
    const waiting = (await tx.actionCard.findMany({
      where: { brandId, kind, state: 'pending', expiresAt: { gt: now }, payload: { path: ['body', 'contentId'], equals: contentId } }, orderBy: { createdAt: 'desc' },
    })).find((card) => checkpoint === undefined || ((card.payload as CardPayload).body?.checkpointHours ?? 24) === checkpoint);
    if (waiting) {
      const old = waiting.payload as CardPayload;
      await tx.actionCard.update({ where: { id: waiting.id }, data: { payload: { ...old, body: { ...old.body, ...filled } } as Prisma.InputJsonObject } });
      return { cardId: waiting.id, made: false };
    }
    const card = await createAssistantCard(tx, brandId, kind, { ...payload, body: { ...payload.body, ...filled } }, text, new Date(now.getTime() + this.config.CARD_TTL_HOURS * 3_600_000));
    return { cardId: card.id, made: true };
  }
}
