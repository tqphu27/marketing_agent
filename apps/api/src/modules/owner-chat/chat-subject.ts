import { chatSubjectSchema, itemKindSchema, type ChatSubject, type ChatSubjectView } from '@campaign/shared';
import type { Prisma } from '@prisma/client';

/** What a chat message is about (plan 10.2, step 6b): a planned post, a week's plan or something the brand makes posts about, always looked up inside the brand. */
type Db = Prisma.TransactionClient;

const dayMonth = (at: Date) => at.toISOString().slice(5, 10).split('-').reverse().join('/');

/** Names for the chip. A subject that no longer exists, or is not this brand's, is left out. */
export async function subjectViews(db: Db, brandId: string, subjects: (ChatSubject | null)[]): Promise<Map<string, ChatSubjectView>> {
  const idsOf = (type: ChatSubject['type']) => [...new Set(subjects.filter((item) => item?.type === type).map((item) => item!.id))];
  const [postIds, planIds, itemIds] = [idsOf('post'), idsOf('plan'), idsOf('item')];
  const [posts, plans, items] = await Promise.all([
    postIds.length ? db.planItem.findMany({ where: { brandId, id: { in: postIds } }, select: { id: true, topic: true } }) : [],
    planIds.length ? db.plan.findMany({ where: { brandId, id: { in: planIds } }, select: { id: true, weekStart: true } }) : [],
    itemIds.length ? db.menuItem.findMany({ where: { brandId, id: { in: itemIds } }, select: { id: true, name: true, kind: true } }) : [],
  ]);
  return new Map<string, ChatSubjectView>([
    ...posts.map((row) => [row.id, { type: 'post', id: row.id, label: row.topic }] as const),
    ...plans.map((row) => [row.id, { type: 'plan', id: row.id, label: `Kế hoạch tuần ${dayMonth(row.weekStart)}` }] as const),
    ...items.map((row) => [row.id, { type: 'item', id: row.id, label: row.name, itemKind: itemKindSchema.parse(row.kind) }] as const),
  ]);
}

export async function findSubject(db: Db, brandId: string, subject: ChatSubject): Promise<ChatSubjectView | null> {
  return (await subjectViews(db, brandId, [subject])).get(subject.id) ?? null;
}

/** The stored columns as a subject; anything unknown (a type from a later version) reads as none. */
export function subjectOfRow(row: { subjectType: string | null; subjectId: string | null }): ChatSubject | null {
  return chatSubjectSchema.safeParse({ type: row.subjectType, id: row.subjectId }).data ?? null;
}

/** The post a card is about: its content (asset_review, publish_pack, metrics_request) or the job that made the card. */
export async function postOfCard(db: Db, brandId: string, payload: unknown): Promise<string | null> {
  const { workflowRunId, body } = (payload ?? {}) as { workflowRunId?: unknown; body?: { contentId?: unknown; postId?: unknown } };
  if (typeof body?.contentId === 'string') {
    const content = await db.content.findFirst({ where: { id: body.contentId, brandId }, select: { planItemId: true } });
    if (content) return content.planItemId;
  }
  if (typeof body?.postId === 'string') return (await db.planItem.findFirst({ where: { id: body.postId, brandId }, select: { id: true } }))?.id ?? null;
  if (typeof workflowRunId !== 'string') return null;
  const run = await db.jobRun.findFirst({ where: { id: workflowRunId, brandId }, select: { ideaId: true } });
  return run ? (await db.planItem.findFirst({ where: { ideaId: run.ideaId, brandId }, select: { id: true } }))?.id ?? null : null;
}

/** Columns for a message that belongs to a card: its subject comes from the card, never from a guess. */
export async function subjectColumns(db: Db, brandId: string, payload: unknown) {
  const id = await postOfCard(db, brandId, payload);
  const { planId } = ((payload ?? {}) as { body?: { planId?: unknown } }).body ?? {};
  if (!id && typeof planId === 'string') return { subjectType: 'plan', subjectId: planId };
  return id ? { subjectType: 'post', subjectId: id } : {};
}

/** Posts still open plus the plans around this week: what the owner can pick for the chip. */
export async function openSubjects(db: Db, brandId: string, now = new Date()): Promise<ChatSubjectView[]> {
  const day = 86_400_000;
  const [posts, plans] = await Promise.all([
    db.planItem.findMany({
      where: { brandId, status: { notIn: ['posted', 'cancelled'] }, NOT: { content: { status: 'posted' } }, scheduledAt: { gte: new Date(now.getTime() - 14 * day) } },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }], take: 12, select: { id: true },
    }),
    db.plan.findMany({ where: { brandId, weekStart: { gt: new Date(now.getTime() - 8 * day) } }, orderBy: { weekStart: 'asc' }, take: 3, select: { id: true } }),
  ]);
  const wanted: ChatSubject[] = [...posts.map(({ id }) => ({ type: 'post' as const, id })), ...plans.map(({ id }) => ({ type: 'plan' as const, id }))];
  const views = await subjectViews(db, brandId, wanted);
  return wanted.flatMap(({ id }) => views.get(id) ?? []);
}

/** Everything the owner can point at in a message: open posts and plans, then what the brand makes posts about, by name. */
export async function pickableSubjects(db: Db, brandId: string): Promise<ChatSubjectView[]> {
  const [open, items, cards] = await Promise.all([
    openSubjects(db, brandId),
    db.menuItem.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ name: 'asc' }], take: 50, select: { id: true, name: true, kind: true } }),
    db.actionCard.findMany({ where: { brandId, kind: 'asset_review', state: 'pending', expiresAt: { gt: new Date() } }, select: { id: true, payload: true } }),
  ]);
  const review = new Map((await Promise.all(cards.map(async (card) => [await postOfCard(db, brandId, card.payload), card.id] as const))).filter(([postId]) => postId));
  return [
    ...open.map((row) => ({ ...row, ...(row.type === 'post' && review.has(row.id) ? { reviewCardId: review.get(row.id) } : {}) })),
    ...items.map((row) => ({ type: 'item' as const, id: row.id, label: row.name, itemKind: itemKindSchema.parse(row.kind) })),
  ];
}
