import type { CardKind } from '@campaign/shared';
import type { Prisma } from '@prisma/client';

export type CardPayload = {
  title: string;
  context?: string | null;
  dueAt?: string | null;
  body?: Record<string, unknown>;
  workflowRunId?: string;
};

export async function createAssistantCard(
  tx: Prisma.TransactionClient, brandId: string, kind: CardKind, payload: CardPayload, text: string, expiresAt: Date,
) {
  const card = await tx.actionCard.create({ data: { brandId, kind, payload: payload as Prisma.InputJsonObject, expiresAt } });
  await tx.chatMessage.create({ data: { brandId, role: 'assistant', text, cardId: card.id } });
  return card;
}
