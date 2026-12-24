import type { ActionCard, Prisma } from '@prisma/client';
import { cardBodySchemas } from '@campaign/shared';
import type { CardPayload } from './assistant-cards';
import { nextCreditEntry } from './credit-balance';
import { weekPosts } from './week-card';

type Tx = Prisma.TransactionClient;
const number = new Intl.NumberFormat('vi-VN');

/** Credit already spoken for: posts approved but not delivered yet, and rewrites under way. It is charged on delivery. */
export async function promised(tx: Tx, brandId: string) {
  const [posts, rewrites] = await Promise.all([
    tx.planItem.aggregate({ where: { brandId, status: 'approved', ideaId: { not: null }, content: null }, _sum: { estimateCredits: true } }),
    tx.contentVersion.aggregate({ where: { brandId, state: 'making' }, _sum: { credits: true } }),
  ]);
  return (posts._sum.estimateCredits ?? 0) + (rewrites._sum.credits ?? 0);
}

/**
 * Whether "Tự duyệt kế hoạch" may approve this card, and what to tell the owner. Null when the switch does not cover it:
 * off, or the plan was asked for before it was turned on. Callers hold the brand lock.
 */
export async function autoApprovalOf(tx: Tx, card: ActionCard): Promise<{ ok: boolean; credits: number; text: string } | null> {
  const { autoApprovePlansAt: since } = await tx.brand.findUniqueOrThrow({ where: { id: card.brandId }, select: { autoApprovePlansAt: true } });
  if (!since || (await tx.actionCard.findUniqueOrThrow({ where: { id: card.id }, select: { state: true } })).state !== 'pending') return null;
  const payload = card.payload as CardPayload;
  let askedAt: Date;
  let costs: number[];
  if (card.kind === 'week_review') {
    const { draftId } = cardBodySchemas.week_review.parse(payload.body);
    askedAt = (await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } })).createdAt;
    costs = (await weekPosts(tx, draftId)).map((post) => post.estimateCredits);
  } else if (card.kind === 'plan_review' && payload.workflowRunId) {
    const run = await tx.jobRun.findUniqueOrThrow({ where: { id: payload.workflowRunId } });
    askedAt = run.createdAt;
    costs = (await tx.planItem.findMany({ where: { brandId: card.brandId, ideaId: run.ideaId, status: 'review' } })).map((post) => post.estimateCredits);
  } else return null;
  if (askedAt < since || !costs.length) return null;

  const credits = costs.reduce((sum, cost) => sum + cost, 0);
  const free = Math.max(0, (await nextCreditEntry(tx, card.brandId)).balance - await promised(tx, card.brandId));
  if (free < credits) {
    return { ok: false, credits, text: `Đội chưa tự duyệt kế hoạch này: cần ${number.format(credits)} credit, bạn còn dùng được ${number.format(free)} credit sau khi trừ phần các bài đã duyệt. Kế hoạch vẫn chờ bạn duyệt ở thẻ trên.` };
  }
  const what = costs.length > 1 ? `kế hoạch ${costs.length} bài` : 'kế hoạch này';
  return { ok: true, credits, text: `Đội đã tự duyệt ${what} vì bạn đang bật Tự duyệt kế hoạch, và bắt đầu viết. ${costs.length > 1 ? `Tổng cộng ${number.format(credits)} credit, trừ dần khi giao từng bài` : `Bài này ${number.format(credits)} credit, trừ khi giao bài`}. Bạn vẫn xem và duyệt nội dung trước khi đăng.` };
}
