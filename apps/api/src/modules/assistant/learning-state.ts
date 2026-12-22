import { postsForLesson, strategyRefreshDays } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { readableFacts } from '../knowledge/knowledge.service';
import { postFigures } from '../knowledge/learning-signals';

type Tx = Prisma.TransactionClient;
const day = 86_400_000;

/** Beside "Đã thử gì": the lessons in date, and how many posts can be compared. */
export async function learningOf(db: Tx, brandId: string) {
  const now = new Date();
  const [figures, lessons, cards] = await Promise.all([
    postFigures(db, brandId), db.brandLesson.findMany({ where: { brandId, expiresAt: { gt: now } }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 10 }),
    db.actionCard.findMany({ where: { brandId, kind: 'fact_review', state: 'pending', expiresAt: { gt: now } }, select: { id: true, payload: true } }),
  ]);
  const topics = new Map((await db.content.findMany({ where: { brandId, id: { in: lessons.flatMap((row) => row.sourceContentIds) } }, select: { id: true, planItem: { select: { topic: true } } } })).map((row) => [row.id, row.planItem.topic]));
  const cardOf = new Map(cards.map((card) => [(card.payload as { body?: { lessonId?: string } }).body?.lessonId, card.id]));
  return {
    posts: figures.posts.length, needed: postsForLesson,
    lessons: lessons.map((row) => ({
      id: row.id, text: row.text, status: row.status as 'proposed' | 'confirmed', basedOnPosts: row.basedOnPosts,
      topics: row.sourceContentIds.flatMap((id) => topics.get(id) ?? []), cardId: cardOf.get(row.id) ?? null,
    })),
  };
}

/** Whether the strategy in use is due another look: 8 more posts with numbers, or a month with something new to read. */
export async function refreshDueSince(db: Tx, brandId: string, since: Date) {
  const figures = await postFigures(db, brandId);
  const fresh = figures.posts.length < postsForLesson ? 0 : await db.content.count({
    where: { id: { in: figures.posts.map((post) => post.id) }, metrics: { some: { checkpointHours: figures.hours, createdAt: { gt: since } } } },
  });
  if (fresh >= postsForLesson) return true;
  if (Date.now() - since.getTime() < strategyRefreshDays * day) return false;
  if (fresh) return true;
  const after = { gt: since };
  const [lessons, facts, answers, research] = await Promise.all([
    db.brandLesson.count({ where: { brandId, status: 'confirmed', confirmedAt: after, expiresAt: { gt: new Date() } } }),
    db.brandFact.count({ where: { ...readableFacts(brandId), lastConfirmedAt: after } }),
    db.brandAnswer.count({ where: { brandId, status: 'confirmed', confirmedAt: after } }),
    db.brandResearch.count({ where: { brandId, status: 'confirmed', confirmedAt: after } }),
  ]);
  return lessons + facts + answers + research > 0;
}
