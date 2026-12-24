import { z } from 'zod';

/** What staff see of the content pipeline: each job, its checks, what it read and what it wrote. */
export const jobRunKindSchema = z.enum(['plan_draft', 'script_write', 'caption_write', 'edit_spec_write']);
export const jobRunStateSchema = z.enum(['queued', 'waiting_user', 'needs_review', 'waiting_credit', 'waiting_allowance', 'committed', 'cancelled_no_charge']);
export type JobRunKind = z.infer<typeof jobRunKindSchema>;
export type JobRunState = z.infer<typeof jobRunStateSchema>;

export const jobRunKindLabels: Record<JobRunKind, string> = {
  plan_draft: 'Kế hoạch', script_write: 'Kịch bản', caption_write: 'Caption', edit_spec_write: 'Brief quay/dựng',
};
export const jobRunStateLabels: Record<JobRunState, string> = {
  queued: 'Đang chạy', waiting_user: 'Chờ chủ thương hiệu', needs_review: 'Đang dừng, chờ chọn', waiting_credit: 'Chờ nạp credit', waiting_allowance: 'Chờ thêm hạn mức',
  committed: 'Xong', cancelled_no_charge: 'Đã dừng',
};
export const jobCheckStatusLabels: Record<string, string> = { passed: 'Đạt', failed: 'Trượt', needs_input: 'Thiếu chất liệu' };
export const jobCheckRuleLabels: Record<string, string> = {
  schema: 'Cấu trúc', hard_rule: 'Luật cứng', fact_match: 'So khớp dữ kiện', story: 'Câu chuyện thật', knowledge: 'Kiến thức',
  judge: 'Điểm chấm', revision: 'Sửa theo yêu cầu', error: 'Lỗi hệ thống', call_limit: 'Hết lượt gọi mô hình',
};

/** One knowledge version a job read (see knowledge.ts). */
export const knowledgeRefSchema = z.object({
  id: z.uuid(), key: z.string(), version: z.int(), level: z.enum(['system', 'industry', 'sub_industry', 'brand']), title: z.string(),
});
export type KnowledgeRef = z.infer<typeof knowledgeRefSchema>;

const iso = z.iso.datetime({ offset: true });
export const jobCheckSchema = z.object({
  contextHash: z.string().optional(), status: z.string(), rule: z.string().optional(), detail: z.string().optional(),
});

export const jobRunSummarySchema = z.object({
  id: z.uuid(), kind: jobRunKindSchema, state: jobRunStateSchema, parentRunId: z.uuid().nullable(),
  attempts: z.int().nonnegative(), lastCheck: jobCheckSchema.nullable(), waitUntil: iso.nullable(), updatedAt: iso,
  /** When the job entered its current state, from the pipeline log; age is measured from here, not from the last edit. */
  stateEnteredAt: iso,
});
export type JobRunSummary = z.infer<typeof jobRunSummarySchema>;

export const videoPipelineSchema = z.object({
  ideaId: z.uuid(), topic: z.string(), keyMessage: z.string(), personaName: z.string(), scheduledAt: iso, credits: z.int(),
  planItemStatus: z.string().nullable(), contentId: z.uuid().nullable(),
  charge: z.object({ credits: z.int(), createdAt: iso }).nullable(),
  runs: z.array(jobRunSummarySchema),
});
export type VideoPipeline = z.infer<typeof videoPipelineSchema>;
export const videoPipelinesSchema = z.object({ data: z.array(videoPipelineSchema) });

export const jobRunEventSchema = z.object({
  id: z.uuid(), from: z.string().nullable(), to: z.string(), actorName: z.string().nullable(), reason: z.string().nullable(), at: iso,
});

export const jobRunDetailSchema = jobRunSummarySchema.extend({
  brandId: z.uuid(), brandName: z.string(), ideaId: z.uuid(), topic: z.string(),
  promptVersion: z.string(), playbookVersion: z.string(), inputTokens: z.int(), outputTokens: z.int(), createdAt: iso,
  checks: z.array(jobCheckSchema),
  artifact: z.object({
    schemaVersion: z.int(), contextHash: z.string(), contextSnapshot: z.unknown(), output: z.unknown(), createdAt: iso,
  }).nullable(),
  parent: jobRunSummarySchema.nullable(), children: z.array(jobRunSummarySchema),
  charge: z.object({ credits: z.int(), createdAt: iso }).nullable(),
  events: z.array(jobRunEventSchema), canRetry: z.boolean(), knowledge: z.array(knowledgeRefSchema),
});
export type JobRunDetail = z.infer<typeof jobRunDetailSchema>;

export const jobQueueFilterSchema = z.enum(['attention', 'waiting', 'all']);
export type JobQueueFilter = z.infer<typeof jobQueueFilterSchema>;
export const jobQueueRowSchema = jobRunSummarySchema.extend({ brandId: z.uuid(), brandName: z.string(), topic: z.string() });
export type JobQueueRow = z.infer<typeof jobQueueRowSchema>;
export const jobQueueSchema = z.object({
  data: z.array(jobQueueRowSchema), counts: z.object({ attention: z.int(), waiting: z.int(), all: z.int() }),
});
