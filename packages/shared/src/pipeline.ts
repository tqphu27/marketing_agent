import { z } from 'zod';
import { jobRunKindSchema, jobRunStateSchema, type JobRunState } from './job-runs';

/**
 * The pipeline's own log. Every state change of a job and every action of the owner, staff or the system on a post is
 * written as one event in the same transaction as the change, and every execution of a step as one attempt. Both are
 * kept after pg-boss archives or deletes its jobs, and after a script rerun discards its caption and edit spec.
 */
export const pipelineStepSchema = z.enum([
  'plan_draft', 'plan_approval', 'script_write', 'caption_write', 'edit_spec_write', 'bundle', 'bundle_approval',
]);
export type PipelineStep = z.infer<typeof pipelineStepSchema>;

export const pipelineEventKindSchema = z.enum([
  'state_changed', 'plan_approved', 'story_answered', 'story_declined', 'credit_charged', 'bundle_approved', 'staff_retried', 'discarded',
]);
export type PipelineEventKind = z.infer<typeof pipelineEventKindSchema>;

export const pipelineActorSchema = z.enum(['system', 'owner', 'staff']);
export type PipelineActor = z.infer<typeof pipelineActorSchema>;

export const jobAttemptOutcomeSchema = z.enum(['passed', 'failed', 'needs_input', 'error']);
export type JobAttemptOutcome = z.infer<typeof jobAttemptOutcomeSchema>;

/**
 * The only state changes a job may make. Creating a job is the move from `new`. A script job is committed once its own
 * draft is saved; gathering the bundle then moves it again (to review, to waiting for credit) or charges it in place.
 */
export const allowedTransitions: Record<JobRunState | 'new', readonly JobRunState[]> = {
  new: ['queued'],
  queued: ['waiting_user', 'needs_review', 'waiting_credit', 'committed'],
  waiting_user: ['queued', 'cancelled_no_charge'],
  waiting_credit: ['queued', 'cancelled_no_charge'],
  needs_review: ['queued'],
  committed: ['needs_review', 'waiting_credit'],
  cancelled_no_charge: [],
};

export const canTransition = (from: JobRunState | 'new', to: JobRunState) => allowedTransitions[from].includes(to);

export const pipelineStepLabels: Record<PipelineStep, string> = {
  plan_draft: 'Kế hoạch', plan_approval: 'Chủ quán duyệt kế hoạch', script_write: 'Kịch bản', caption_write: 'Caption',
  edit_spec_write: 'Brief quay/dựng', bundle: 'Gom bộ và trừ credit', bundle_approval: 'Chủ quán duyệt bộ nội dung',
};
export const pipelineEventLabels: Record<PipelineEventKind, string> = {
  state_changed: 'Đổi trạng thái', plan_approved: 'Chủ quán duyệt kế hoạch', story_answered: 'Chủ quán gửi câu chuyện',
  story_declined: 'Chủ quán dừng bài', credit_charged: 'Trừ credit', bundle_approved: 'Chủ quán duyệt bộ nội dung',
  staff_retried: 'Nhân viên cho chạy lại', discarded: 'Bỏ bản cũ để viết lại',
};
export const jobAttemptOutcomeLabels: Record<JobAttemptOutcome, string> = {
  passed: 'Đạt', failed: 'Trượt kiểm tra', needs_input: 'Thiếu chất liệu', error: 'Lỗi hệ thống',
};
export const pipelineActorLabels: Record<PipelineActor, string> = { system: 'Hệ thống', owner: 'Chủ quán', staff: 'Nhân viên' };

const iso = z.iso.datetime({ offset: true });

/** One line of a post's timeline: an event, or one execution of a step. */
export const pipelineTimelineEntrySchema = z.object({
  id: z.string(), at: iso, type: z.enum(['event', 'attempt']), step: pipelineStepSchema,
  jobRunId: z.uuid().nullable(), kind: jobRunKindSchema.nullable(),
  event: pipelineEventKindSchema.nullable(), fromState: jobRunStateSchema.nullable(), toState: jobRunStateSchema.nullable(),
  actor: pipelineActorSchema, actorName: z.string().nullable(),
  attempt: z.int().nullable(), outcome: jobAttemptOutcomeSchema.nullable(), rule: z.string().nullable(), detail: z.string().nullable(),
  durationMs: z.int().nullable(),
});
export type PipelineTimelineEntry = z.infer<typeof pipelineTimelineEntrySchema>;

export const pipelineTimelineSchema = z.object({
  ideaId: z.uuid(), topic: z.string(), brandId: z.uuid(), brandName: z.string(), entries: z.array(pipelineTimelineEntrySchema),
});
export type PipelineTimeline = z.infer<typeof pipelineTimelineSchema>;
