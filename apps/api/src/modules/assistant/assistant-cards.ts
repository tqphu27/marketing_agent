import { channelLabels, postTypeLabels, type CardKind } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { callScope } from '../knowledge/call-scope';
import { subjectColumns } from '../owner-chat/chat-subject';

export type CardPayload = {
  title: string;
  context?: string | null;
  dueAt?: string | null;
  body?: Record<string, unknown>;
  workflowRunId?: string;
};

const vnDay = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const vnTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
/** The "Duyệt kế hoạch" card's list for one post. */
export const planCardDays = (post: { type: string; channel: string; scheduledAt: Date; topic: string }) => [{
  day: vnDay.format(post.scheduledAt),
  items: [{
    type: postTypeLabels[post.type as keyof typeof postTypeLabels] ?? post.type, channel: channelLabels[post.channel as keyof typeof channelLabels] ?? post.channel,
    time: vnTime.format(post.scheduledAt), topic: post.topic,
  }],
}];

export async function createAssistantCard(
  tx: Prisma.TransactionClient, brandId: string, kind: CardKind, payload: CardPayload, text: string, expiresAt: Date,
) {
  const card = await tx.actionCard.create({ data: { brandId, kind, payload: payload as Prisma.InputJsonObject, expiresAt } });
  const scope = callScope();
  const replyToId = scope.chatBrandId === brandId ? scope.chatMessageId : undefined;
  await tx.chatMessage.create({ data: { brandId, role: 'assistant', text, cardId: card.id, replyToId, ...await subjectColumns(tx, brandId, payload) } });
  return card;
}
