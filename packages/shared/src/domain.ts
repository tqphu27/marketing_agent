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

export const defaultKnowledgeStreams = [
  { id: 'short_video', label: 'Video ngắn' }, { id: 'photo_post', label: 'Bài ảnh và slide' },
  { id: 'paid_ads', label: 'Quảng cáo trả phí' }, { id: 'customer_care', label: 'Chăm sóc khách' },
];
export const defaultKnowledgeSources = [{
  id: 'content_os_v3', label: 'Content OS V3',
  sections: [
    { id: '01', label: 'Quy trình tổng' }, { id: '02', label: 'Khai thác thương hiệu' }, { id: '03', label: 'Chiến lược nội dung' },
    { id: '04', label: 'Công thức kịch bản' }, { id: '05', label: 'Tư duy truyền thông' }, { id: '06', label: 'Kiểm duyệt chất lượng' },
    { id: '07', label: 'Giọng văn và bài mẫu' }, { id: '08', label: 'Feedback và tối ưu' },
  ],
}];

/** Suffixes many sites share: blocking one would block a whole country's shops. */
const sharedSuffix = /^(com|net|org|edu|gov|info|name|co|ac)\.[a-z]{2}$/;
/** A site as an admin types or pastes it, link or name, kept as its bare name: `https://www.Vidu.vn/bai` is `vidu.vn`. */
export const blockedDomainSchema = z.string().trim().min(1).max(500).transform((text, context) => {
  let host = '';
  try { host = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/\.$/, '').replace(/^www\./, ''); } catch { /* Reported below. */ }
  if (z.hostname().safeParse(host).success && /\.[a-z][a-z0-9-]*$/.test(host) && !sharedSuffix.test(host)) return host;
  context.addIssue({ code: 'custom', message: `«${text.slice(0, 80)}» chưa phải tên trang. Ghi như vidu.vn.` });
  return z.NEVER;
});
export const maxBlockedDomains = 500;
export const blockedDomainsInputSchema = z.object({
  domains: z.array(blockedDomainSchema).max(maxBlockedDomains, `Tối đa ${maxBlockedDomains} trang.`).transform((rows) => [...new Set(rows)].sort()),
}).strict();
export type BlockedDomainsInput = z.infer<typeof blockedDomainsInputSchema>;

export const metaResponseSchema = z.object({
  industries: z.array(catalogItem).min(1),
  channels: z.array(catalogItem.extend({ domains: z.array(z.hostname()).min(1) })).min(1),
  contentTypes: z.array(catalogItem).min(1),
  areas: z.array(catalogItem).min(1),
  templates: z.array(catalogItem.extend({ brief: z.string().min(1) })).min(1),
  adLabels: z.array(z.string().trim().min(1).max(120)).min(1),
  /** Lines of work the knowledge store is split by (short video, photo posts, ads...). An item with none applies to all. */
  knowledgeStreams: z.array(catalogItem).min(1).default(defaultKnowledgeStreams),
  /** Documents loaded into the knowledge store, with their modules, so staff review one module at a time. */
  knowledgeSources: z.array(catalogItem.extend({ sections: z.array(catalogItem).max(40) })).max(50).default(defaultKnowledgeSources),
  /** Sites research never takes a claim from, subdomains included: fake reviews, sellers of personal data. */
  researchBlockedDomains: z.array(z.hostname()).max(maxBlockedDomains).default([]),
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
  /** Credits one storytelling video costs, fixed on the idea when it is made (later changes leave it). */
  VIDEO_IDEA_CREDITS: z.int().positive().max(1000),
  /** Credits one more rewrite of a delivered post costs once the free ones (MAX_REVISIONS) are used. */
  VIDEO_REVISION_CREDITS: z.int().nonnegative().max(1000),
});

export const settingsResponseSchema = z.object({
  business: businessSettingsSchema,
  meta: metaResponseSchema,
});
export type BusinessSettings = z.infer<typeof businessSettingsSchema>;
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** The settings the AI team reads; the rest only the creator marketplace uses and are hidden while it is off. */
export const assistantSettingKeys = ['MAX_REVISIONS', 'VIDEO_IDEA_CREDITS', 'VIDEO_REVISION_CREDITS'] as const;
/** Saving some of the settings: what is not sent keeps its value. */
export const businessPatchSchema = businessSettingsSchema.partial().strict();
export type BusinessPatch = z.infer<typeof businessPatchSchema>;

/** Every catalogue but the blocked sites, which are saved on their own from the model screen. */
export const catalogNames = ['industries', 'areas', 'knowledgeStreams', 'knowledgeSources', 'channels', 'contentTypes', 'templates', 'adLabels'] as const;
export type CatalogName = typeof catalogNames[number];
export const catalogNameSchema = z.enum(catalogNames);
/** Lists where each entry must have its own code. */
export function repeatedCatalogIds(rows: readonly unknown[]): string[] {
  const ids = rows.map((row) => (typeof row === 'string' ? row : (row as { id: string }).id));
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}
/** Parsed with `metaResponseSchema.shape[name]`: the same check the whole settings pass. */
export const catalogInputSchema = z.object({ items: z.array(z.unknown()) }).strict();
export type CatalogInput = z.infer<typeof catalogInputSchema>;

/**
 * Codes something in the database still points at, per catalogue, each with where it is used.
 * Modules of a knowledge source are keyed `source/module` under `knowledgeSections`.
 */
export const catalogUsageSchema = z.record(z.string(), z.record(z.string(), z.string()));
export type CatalogUsage = z.infer<typeof catalogUsageSchema>;
