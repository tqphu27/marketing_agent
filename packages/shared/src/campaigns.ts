import { z } from 'zod';
import { campaignStatusSchema, creatorTierSchema, moneySchema, paginationSchema, positiveMoneySchema } from './domain';

const optionalKey = z.string().trim().min(1).max(80).nullable().optional();
const optionalDate = z.iso.datetime({ offset: true }).nullable().optional();
const briefItems = z.array(z.string().trim().min(1).max(300)).max(40);
export const httpsUrlSchema = z.url({ protocol: /^https?$/ }).max(2048);
export const selectionModeSchema = z.enum(['automatic', 'manual']);

export const packageInputSchema = z.object({
  channel: z.string().trim().min(1).max(80),
  contentType: z.string().trim().min(1).max(80),
  slots: z.int().min(1).max(10_000),
  fee: positiveMoneySchema,
  dueAt: z.iso.datetime({ offset: true }),
  keepDays: z.int().min(0).max(3650),
});

export const campaignDraftSchema = z.object({
  name: z.string().trim().min(1).max(180),
  branchId: z.uuid().nullable().optional(),
  template: optionalKey,
  startAt: optionalDate,
  endAt: optionalDate,
  brief: z.string().trim().max(20_000).optional(),
  briefUrl: httpsUrlSchema.nullable().optional(),
  briefImageId: z.uuid().nullable().optional(),
  checklist: briefItems.optional(),
  forbidden: briefItems.optional(),
  selectionMode: selectionModeSchema.optional(),
  areaCode: optionalKey,
  minTier: creatorTierSchema.optional(),
  packages: z.array(packageInputSchema).max(100).optional(),
});

export const campaignPatchSchema = campaignDraftSchema.partial().extend({ version: z.int().nonnegative() });
export const campaignListQuerySchema = paginationSchema.extend({
  status: campaignStatusSchema.optional(),
  sort: z.enum(['newest', 'oldest', 'name']).default('newest'),
});
export const campaignActionSchema = z.enum(['edit', 'submit', 'approve', 'reject', 'pay', 'pause', 'resume', 'cancel', 'duplicate']);

export const campaignResponseSchema = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  branchId: z.uuid().nullable(),
  name: z.string(),
  template: z.string().nullable(),
  status: campaignStatusSchema,
  previousStatus: campaignStatusSchema.nullable(),
  startAt: z.iso.datetime().nullable(),
  endAt: z.iso.datetime().nullable(),
  brief: z.string(),
  briefUrl: httpsUrlSchema.nullable(),
  briefImageId: z.uuid().nullable(),
  checklist: z.array(z.string()),
  forbidden: z.array(z.string()),
  selectionMode: selectionModeSchema,
  areaCode: z.string().nullable(),
  minTier: creatorTierSchema,
  feeRate: z.number().nonnegative(),
  totalAmount: moneySchema,
  version: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  packages: z.array(packageInputSchema.extend({ id: z.uuid() })),
  allowedActions: z.array(campaignActionSchema),
});

export const quoteResponseSchema = z.object({ subtotal: moneySchema, fee: moneySchema, feeRate: z.number(), total: moneySchema });
export const briefSuggestionRequestSchema = z.object({ template: z.string().min(1).max(80) });
export const briefSuggestionResponseSchema = z.object({ brief: z.string(), simulated: z.literal(true) });
export const idempotencyKeySchema = z.string().trim().regex(/^[\w.:-]{8,128}$/);
export const paymentResponseSchema = z.object({
  id: z.uuid(),
  campaignId: z.uuid(),
  amount: moneySchema,
  status: z.literal('succeeded'),
  reference: z.string(),
  simulated: z.literal(true),
});

export type CampaignDraft = z.infer<typeof campaignDraftSchema>;
export type CampaignPatch = z.infer<typeof campaignPatchSchema>;
export type CampaignListQuery = z.infer<typeof campaignListQuerySchema>;
export type CampaignAction = z.infer<typeof campaignActionSchema>;

export const reportResponseSchema = z.object({
  id: z.uuid(), name: z.string(), status: campaignStatusSchema,
  invited: z.int().nonnegative(), accepted: z.int().nonnegative(), submitted: z.int().nonnegative(),
  approved: z.int().nonnegative(), published: z.int().nonnegative(),
  spent: moneySchema, budget: moneySchema, views: z.int().nonnegative(), interactions: z.int().nonnegative(),
  costPerThousandViews: z.number().nonnegative().nullable(), capturedAt: z.iso.datetime().nullable(), source: z.literal('manual'),
});
export type ReportView = z.infer<typeof reportResponseSchema>;
