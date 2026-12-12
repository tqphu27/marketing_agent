import { z } from 'zod';

export const campaignStatusSchema = z.enum([
  'draft', 'pending_review', 'pending_payment', 'recruiting', 'running',
  'paused', 'reconciling', 'completed', 'cancelled',
]);
export const taskStatusSchema = z.enum([
  'invited', 'waitlisted', 'accepted', 'drafting', 'in_review', 'changes_requested',
  'ready_to_post', 'posted', 'approved', 'paid', 'overdue', 'disputed',
  'declined', 'expired', 'replaced', 'cancelled',
]);
export const creatorTierSchema = z.enum(['new', 'trusted', 'priority']);
export const payoutStatusSchema = z.enum(['reconciling', 'ready', 'paid', 'held', 'void']);
export const verificationStatusSchema = z.enum(['draft', 'pending', 'approved', 'rejected']);

export const versionSchema = z.object({ version: z.int().nonnegative() });
export const positiveMoneySchema = z.int().positive();
export const moneySchema = z.int().nonnegative();
export const reasonSchema = z.string().trim().min(1).max(2000);

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.string().max(80).optional(),
  status: z.string().max(80).optional(),
});

export function pageResponseSchema<T>(item: z.ZodType<T>) {
  return z.object({
    data: z.array(item),
    meta: z.object({ page: z.int().positive(), pageSize: z.int().positive(), total: z.int().nonnegative() }),
  });
}

const catalogKey = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]*$/).max(80);
const catalogItem = z.object({ id: catalogKey, label: z.string().trim().min(1).max(120) });

export const metaResponseSchema = z.object({
  industries: z.array(catalogItem).min(1),
  channels: z.array(catalogItem.extend({ domains: z.array(z.hostname()).min(1) })).min(1),
  contentTypes: z.array(catalogItem).min(1),
  areas: z.array(catalogItem).min(1),
  templates: z.array(catalogItem.extend({ brief: z.string().min(1) })).min(1),
  adLabels: z.array(z.string().trim().min(1).max(120)).min(1),
});
export type Meta = z.infer<typeof metaResponseSchema>;

export const businessSettingsSchema = z.object({
  INVITE_TTL_HOURS: z.int().positive(),
  DEFAULT_ACCEPT_RATE: z.number().positive().max(1),
  REMINDER_BEFORE_DUE_HOURS: z.int().positive(),
  MAX_REVISIONS: z.int().nonnegative(),
  REVIEW_SLA_HOURS: z.int().positive(),
  METRIC_CHECKPOINTS_HOURS: z.array(z.int().nonnegative()).min(1).refine(
    (list) => list[0] === 0 && list.every((hours, i) => i === 0 || hours > list[i - 1]),
    'Mốc số liệu phải bắt đầu từ 0 và tăng dần.',
  ),
  HOLD_DAYS: z.int().nonnegative(),
  NEW_CREATOR_MAX_ACTIVE: z.int().positive(),
  TRUSTED_MIN_APPROVED: z.int().positive(),
  ANOMALY_VIEW_MULTIPLIER: z.number().positive(),
  PLATFORM_FEE_RATE: z.number().min(0).max(1).multipleOf(0.000001),
  TAX_WITHHOLDING_ENABLED: z.boolean(),
});

export const settingsResponseSchema = z.object({
  business: businessSettingsSchema,
  meta: metaResponseSchema,
});
export type BusinessSettings = z.infer<typeof businessSettingsSchema>;
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
