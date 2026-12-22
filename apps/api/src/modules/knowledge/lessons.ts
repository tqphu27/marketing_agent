import { Injectable } from '@nestjs/common';
import {
  brandLessonsSchema, knowledgeInputSchema, lessonPromotionMinBrands, lessonPromotionsSchema,
  type LessonInput, type LessonPromoteInput, type SessionUser,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { KnowledgeService, lessonLimit } from './knowledge.service';

const day = 86_400_000;
/** Pairs of syllables in a lesson, lowercased, punctuation dropped: two lessons alike share most of them. */
const pairsOf = (text: string) => {
  const words = text.normalize('NFC').toLocaleLowerCase('vi-VN').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return new Set(words.slice(1).map((word, index) => `${words[index]} ${word}`));
};
const alike = (left: Set<string>, right: Set<string>) => {
  const shared = [...left].filter((pair) => right.has(pair)).length;
  return shared / Math.max(1, new Set([...left, ...right]).size);
};
/** How long a lesson the team found stays in use. */
const lessonDays = 60;
/** The card still asking about a lesson. */
const cardOf = (lessonId: string): Prisma.ActionCardWhereInput => ({ kind: 'fact_review', state: 'pending', payload: { path: ['body', 'lessonId'], equals: lessonId } });
/** Lessons are counted as the same when at least half their syllable pairs are shared. */
export const lessonSimilarity = 0.5;

/**
 * A shop's lessons (plan 7.2, 4b): staff add them as proposals, the owner or an admin confirms them, and writers read
 * the confirmed ones. Lessons alike in several shops of one industry are offered as an industry principle draft.
 */
@Injectable()
export class LessonService {
  constructor(private readonly database: Database, private readonly audit: AuditService, private readonly knowledge: KnowledgeService) {}

  async list(brandId: string) {
    if (!await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
    const rows = await this.database.brandLesson.findMany({ where: { brandId }, orderBy: [{ status: 'desc' }, { createdAt: 'desc' }], take: 100 });
    const [users, posts] = await Promise.all([
      this.database.user.findMany({ where: { id: { in: rows.flatMap((row) => row.confirmedById ? [row.confirmedById] : []) } }, select: { id: true, name: true } }),
      this.database.content.findMany({
        where: { brandId, status: 'posted' }, orderBy: { postedAt: 'desc' }, take: 100,
        select: { id: true, planItem: { select: { topic: true } } },
      }),
    ]);
    const now = Date.now();
    return brandLessonsSchema.parse({
      limit: lessonLimit, posts: posts.map((row) => ({ id: row.id, topic: row.planItem.topic })),
      data: rows.map((row) => ({
        id: row.id, text: row.text, basedOnPosts: row.basedOnPosts, sourceContentIds: row.sourceContentIds, expiresAt: row.expiresAt.toISOString(), expired: row.expiresAt.getTime() <= now,
        status: row.status, confirmedAt: row.confirmedAt?.toISOString() ?? null, confirmedByName: users.find((user) => user.id === row.confirmedById)?.name ?? null,
        promoted: Boolean(row.promotedItemId), isDemo: row.isDemo,
      })),
    });
  }

  async create(brandId: string, input: LessonInput, actorId: string) {
    return this.database.$transaction(async (tx) => {
      if (!await tx.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
      const sourceContentIds = [...new Set(input.sourceContentIds)];
      if (sourceContentIds.length && await tx.content.count({ where: { id: { in: sourceContentIds }, brandId, status: 'posted' } }) !== sourceContentIds.length) {
        throw new ApiError(422, 'INVALID_LESSON_SOURCE', 'Chọn các bài đã đăng của thương hiệu này.');
      }
      const lesson = await tx.brandLesson.create({ data: {
        brandId, text: input.text, basedOnPosts: sourceContentIds.length || input.basedOnPosts,
        sourceContentIds, expiresAt: new Date(Date.now() + input.days * day),
      } });
      await this.audit.record(tx, { entity: 'brand_lesson', entityId: lesson.id, to: 'proposed', actorId, reason: 'Thêm bài học' });
      return { id: lesson.id };
    });
  }

  /** One the team found by itself; null when the brand already has one much like it. Callers hold the brand's lock. */
  async propose(tx: Prisma.TransactionClient, brandId: string, { text, sourceContentIds }: { text: string; sourceContentIds: string[] }, actorId: string) {
    const known = await tx.brandLesson.findMany({ where: { brandId, expiresAt: { gt: new Date() } }, select: { text: true } });
    const pairs = pairsOf(text);
    if (known.some((row) => alike(pairsOf(row.text), pairs) >= lessonSimilarity)) return null;
    // A post deleted meanwhile is no longer a source.
    const sources = (await tx.content.findMany({ where: { brandId, id: { in: sourceContentIds } }, select: { id: true } })).map((row) => row.id);
    if (!sources.length) return null;
    const lesson = await tx.brandLesson.create({ data: { brandId, text, basedOnPosts: sources.length, sourceContentIds: sources, expiresAt: new Date(Date.now() + lessonDays * day) } });
    await this.audit.record(tx, { entity: 'brand_lesson', entityId: lesson.id, to: 'proposed', actorId, reason: 'Đội rút ra từ lời sửa hoặc số liệu' });
    return lesson;
  }

  /** "Không đúng", or deleted from the results page: gone for good, and its card with it. */
  async reject(id: string, userId: string, tx?: Prisma.TransactionClient) {
    const run = async (db: Prisma.TransactionClient) => {
      const lesson = await db.brandLesson.findUnique({ where: { id }, select: { status: true } });
      if (!lesson) return;
      await db.brandLesson.delete({ where: { id } });
      await this.audit.record(db, { entity: 'brand_lesson', entityId: id, from: lesson.status, to: 'deleted', actorId: userId, reason: 'Bài học không đúng' });
      await db.actionCard.updateMany({ where: cardOf(id), data: { state: 'expired' } });
    };
    await (tx ? run(tx) : this.database.$transaction(run));
  }

  /** Confirming is the owner's call, or an admin's on the shop's behalf; done once, the second call changes nothing. */
  async confirm(id: string, user: Pick<SessionUser, 'id'>, tx?: Prisma.TransactionClient) {
    const run = async (db: Prisma.TransactionClient) => {
      const lesson = await db.brandLesson.findUnique({ where: { id } });
      if (!lesson) throw notFound();
      const changed = await db.brandLesson.updateMany({ where: { id, status: 'proposed' }, data: { status: 'confirmed', confirmedById: user.id, confirmedAt: new Date() } });
      if (changed.count) {
        await this.audit.record(db, { entity: 'brand_lesson', entityId: id, from: 'proposed', to: 'confirmed', actorId: user.id, reason: 'Xác nhận bài học' });
        // Said yes on the results page: its card has nothing left to ask.
        await db.actionCard.updateMany({ where: cardOf(id), data: { state: 'confirmed', confirmedAt: new Date(), actedById: user.id, result: { action: 'primary', note: null, data: null } } });
      }
      return { id, status: 'confirmed' as const };
    };
    return tx ? run(tx) : this.database.$transaction(run);
  }

  /** Confirmed lessons in date and not yet promoted, grouped when alike, by industry; a group of enough shops is offered. */
  async promotions() {
    const rows = await this.database.brandLesson.findMany({
      where: { status: 'confirmed', promotedItemId: null, expiresAt: { gt: new Date() } },
      include: { brand: { select: { id: true, name: true, industry: true } } }, orderBy: { createdAt: 'asc' },
    });
    const groups: { industry: string; seed: Set<string>; rows: typeof rows }[] = [];
    for (const row of rows) {
      const pairs = pairsOf(row.text);
      const group = groups.find((item) => item.industry === row.brand.industry && alike(item.seed, pairs) >= lessonSimilarity);
      if (group) group.rows.push(row);
      else groups.push({ industry: row.brand.industry, seed: pairs, rows: [row] });
    }
    return lessonPromotionsSchema.parse({
      minBrands: lessonPromotionMinBrands,
      data: groups.flatMap((group) => {
        const brands = new Set(group.rows.map((row) => row.brandId)).size;
        return brands < lessonPromotionMinBrands ? [] : [{
          industry: group.industry, brands,
          lessons: group.rows.map((row) => ({ id: row.id, brandId: row.brandId, brandName: row.brand.name, text: row.text })),
        }];
      }),
    });
  }

  /** An admin turns a group into an industry principle draft; it is published like any other item, after a trial. */
  async promote(input: LessonPromoteInput, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const rows = await tx.brandLesson.findMany({ where: { id: { in: input.lessonIds } }, include: { brand: { select: { industry: true } } } });
      if (rows.length !== new Set(input.lessonIds).size) throw notFound();
      if (rows.some((row) => row.status !== 'confirmed' || row.promotedItemId)) throw new ApiError(409, 'LESSON_NOT_OPEN', 'Có bài học chưa được xác nhận hoặc đã được nâng lên.');
      const industries = new Set(rows.map((row) => row.brand.industry));
      if (industries.size !== 1) throw new ApiError(422, 'MIXED_INDUSTRY', 'Các bài học phải cùng một ngành.');
      const brands = new Set(rows.map((row) => row.brandId)).size;
      if (brands < lessonPromotionMinBrands) throw new ApiError(422, 'TOO_FEW_BRANDS', `Cần bài học của ít nhất ${lessonPromotionMinBrands} thương hiệu.`);
      const item = await this.knowledge.createDraftIn(tx, knowledgeInputSchema.parse({
        level: 'industry', scopeCode: [...industries][0], kind: 'principle', key: `principle.lesson-${rows[0].id.slice(0, 8)}`, title: input.title,
        payload: { text: input.text, note: `Gộp từ bài học đã xác nhận của ${brands} thương hiệu.`, group: 'script' }, streams: ['short_video'],
      }), actorId);
      await tx.brandLesson.updateMany({ where: { id: { in: input.lessonIds } }, data: { promotedItemId: item.id } });
      return { id: item.id };
    });
  }
}
