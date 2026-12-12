import { z } from 'zod';
import { moneySchema, payoutStatusSchema } from './domain';

export const payoutResponseSchema = z.object({
  id: z.uuid(), taskId: z.uuid(), campaignName: z.string(), creatorName: z.string(),
  gross: moneySchema, taxWithheld: moneySchema, net: moneySchema,
  status: payoutStatusSchema, version: z.int().nonnegative(), paidAt: z.iso.datetime().nullable(),
  reference: z.string().nullable(), simulated: z.literal(true),
});
export const payoutPreviewSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(50).refine((ids) => new Set(ids).size === ids.length),
});
export const payoutConfirmSchema = z.object({
  confirmation: z.string().min(1).max(12_000),
  reference: z.string().trim().min(1).max(160),
});
export const payoutPreviewResponseSchema = z.object({
  count: z.int().positive(), total: moneySchema, confirmation: z.string(), expiresAt: z.iso.datetime(), simulated: z.literal(true),
});

export type PayoutView = z.infer<typeof payoutResponseSchema>;
