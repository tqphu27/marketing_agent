import { z } from 'zod';

export const chatThreadSchema = z.object({
  taskId: z.uuid(),
  campaignName: z.string(),
  counterpart: z.string(),
  status: z.string(),
  canSend: z.boolean(),
  unread: z.number().int().nonnegative(),
  lastMessage: z.object({ body: z.string(), createdAt: z.iso.datetime(), mine: z.boolean() }).nullable(),
  updatedAt: z.iso.datetime(),
});
export const chatMessageSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  mine: z.boolean(),
  author: z.string(),
});
export const chatInputSchema = z.object({ body: z.string().trim().min(1, 'Nhập nội dung tin nhắn.').max(2000) });
export const chatUnreadSchema = z.object({ count: z.number().int().nonnegative() });
export type ChatThread = z.infer<typeof chatThreadSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
