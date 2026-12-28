import { citedResearchSchema, ideaAngleSchema } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { liveFindings } from '../knowledge/brand-researcher';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { nextCreditEntry } from './credit-balance';

type Tx = Prisma.TransactionClient;

/** Posts of a drafted week that still wait for the owner's approval, by day. */
export function weekPosts(tx: Tx, draftId: string) {
  return tx.planItem.findMany({
    where: { status: 'review', idea: { weekDraftId: draftId } }, orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    include: { idea: { include: { menuItem: { select: { name: true } }, jobs: { where: { kind: 'plan_draft' } } } } },
  });
}

async function weekBody(tx: Tx, draft: { id: string; brandId: string; noteRead: boolean }) {
  const posts = await weekPosts(tx, draft.id);
  if (!posts.length) return null;
  const ideas = posts.map((post) => post.idea!);
  const told = new Set((await tx.brandMaterial.findMany({ where: { brandId: draft.brandId, key: { in: ideas.map((idea) => idea.materialKey) } }, select: { key: true } })).map((row) => row.key));
  const bank = new Map((await tx.ideaBankItem.findMany({ where: { brandId: draft.brandId, ideaId: { in: ideas.map((idea) => idea.id) } }, select: { ideaId: true, angle: true, pillar: true, occasion: true, researchIds: true } })).map((row) => [row.ideaId, row]));
  const live = await liveFindings(tx, draft.brandId);
  const restsOn = (ids: string[] | undefined) => {
    const found = (ids ?? []).flatMap((id) => live.get(id) ?? []).map((row) => citedResearchSchema.parse(row));
    return found.length ? { research: found } : {};
  };
  const { balance } = await nextCreditEntry(tx, draft.brandId);
  const byPillar = ideas.every((idea) => bank.get(idea.id)?.pillar);
  return {
    draftId: draft.id, planId: posts[0].planId, balance: Math.max(0, balance),
    ...(draft.noteRead ? {} : { note: byPillar
      ? 'Đội chia bài theo các trụ cột bạn đã duyệt, còn lời dặn riêng thì chưa theo được hết. Bạn bỏ bớt bài chưa hợp nhé.'
      : 'Đội chưa theo được hết lời dặn của bạn. Bạn bỏ bớt bài chưa hợp nhé.' }),
    posts: posts.map((post) => ({
      postId: post.id, at: post.scheduledAt.toISOString(), topic: post.topic, about: post.idea!.menuItem.name,
      angle: ideaAngleSchema.safeParse(bank.get(post.idea!.id)?.angle).data ?? null, pillar: bank.get(post.idea!.id)?.pillar ?? null, occasion: bank.get(post.idea!.id)?.occasion ?? null, hasStory: told.has(post.idea!.materialKey), credits: post.estimateCredits, ...restsOn(bank.get(post.idea!.id)?.researchIds),
    })),
  };
}

/**
 * Sends the week's one card once every post of it has its plan. A post whose plan needs staff first does not hold up the
 * others; it gets its own card later. Does nothing while plans are still being written, or when the card is already out.
 */
export async function sendWeekCard(tx: Tx, draftId: string, ttlHours: number) {
  const draft = await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
  if (draft.status !== 'planned') return null;
  const writing = await tx.contentIdea.count({ where: { weekDraftId: draftId, planItem: null, jobs: { none: { kind: 'plan_draft', state: { in: ['needs_review', 'cancelled_no_charge'] } } } } });
  if (writing) return null;
  const body = await weekBody(tx, draft);
  if (!body) return null;
  const monday = draft.weekStart.toISOString();
  const card = await createAssistantCard(tx, draft.brandId, 'week_review', { title: `Kế hoạch tuần ${monday.slice(8, 10)}/${monday.slice(5, 7)}`, body },
    `Đội soạn xong ${body.posts.length} bài cho tuần ${monday.slice(8, 10)}/${monday.slice(5, 7)}. Bạn bỏ bài nào chưa ưng rồi duyệt một lần nhé.`, new Date(Date.now() + ttlHours * 3_600_000));
  await tx.weekDraft.update({ where: { id: draftId }, data: { status: 'sent', cardId: card.id } });
  return card;
}

/** A post of the week was moved or cancelled elsewhere: the waiting card shows what is left, and closes when nothing is. */
export async function refreshWeekCard(tx: Tx, draftId: string) {
  const draft = await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
  const card = draft.cardId && await tx.actionCard.findFirst({ where: { id: draft.cardId, state: 'pending' } });
  if (!card) return;
  const body = await weekBody(tx, draft);
  const payload = card.payload as CardPayload;
  const { draftNote } = payload.body ?? {};
  await tx.actionCard.updateMany({
    where: { id: card.id, state: 'pending' },
    data: body ? { payload: { ...payload, body: { ...body, ...(draftNote ? { draftNote } : {}) } } as Prisma.InputJsonObject } : { state: 'expired' },
  });
}
