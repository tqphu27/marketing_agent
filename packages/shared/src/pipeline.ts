import { z } from 'zod';
import { scriptJudgeSchema } from './ai-tasks';
import { jobRunKindSchema, jobRunStateSchema, knowledgeRefSchema, type JobRunState } from './job-runs';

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
  'paused', 'revision_requested', 'revision_stopped', 'post_moved', 'post_cancelled',
  'owner_retried', 'auto_rewrite', 'requeued',
]);
export type PipelineEventKind = z.infer<typeof pipelineEventKindSchema>;

export const pipelineActorSchema = z.enum(['system', 'owner', 'staff']);
export type PipelineActor = z.infer<typeof pipelineActorSchema>;

export const jobAttemptOutcomeSchema = z.enum(['passed', 'failed', 'needs_input', 'error']);
export type JobAttemptOutcome = z.infer<typeof jobAttemptOutcomeSchema>;

/**
 * The only state changes a job may make. Creating a job is the move from `new`. A script job is committed once its own
 * draft is saved; gathering the bundle then moves it again (to review, to waiting for credit) or charges it in place.
 * A change the owner asks for queues the committed script job again; a rewrite that is given up goes back to committed,
 * because the version delivered before still stands. `needs_review` is a post that stopped after the team's own tries: the
 * owner has a card to try again or drop it, and staff may restart it too. `waiting_allowance` waits for the brand's plan to
 * have model allowance again and then goes on by itself. The owner may
 * cancel a post at any step: what is still open stops without a charge.
 */
export const allowedTransitions: Record<JobRunState | 'new', readonly JobRunState[]> = {
  new: ['queued'],
  queued: ['waiting_user', 'needs_review', 'waiting_credit', 'waiting_allowance', 'committed', 'cancelled_no_charge'],
  waiting_user: ['queued', 'cancelled_no_charge', 'committed'],
  waiting_credit: ['queued', 'cancelled_no_charge', 'committed'],
  waiting_allowance: ['queued', 'cancelled_no_charge', 'committed'],
  needs_review: ['queued', 'committed', 'cancelled_no_charge'],
  committed: ['needs_review', 'waiting_credit', 'queued'],
  cancelled_no_charge: [],
};

/** After a failed check the team writes the step again this many times, told what was wrong, before the post stops. */
export const maxAutoRewrites = 2;
/**
 * Model calls one post may use, judge included, from one push by a person (plan approved, a change asked for, "Thử lại") to
 * the next. The usual worst case is 12: three tries of each step, one rewrite after a low score and two scores.
 */
export const maxModelCallsPerPost = 20;

export const canTransition = (from: JobRunState | 'new', to: JobRunState) => allowedTransitions[from].includes(to);

export const pipelineStepLabels: Record<PipelineStep, string> = {
  plan_draft: 'Kế hoạch', plan_approval: 'Chủ thương hiệu duyệt kế hoạch', script_write: 'Kịch bản', caption_write: 'Caption',
  edit_spec_write: 'Brief quay/dựng', bundle: 'Gom bộ và trừ credit', bundle_approval: 'Chủ thương hiệu duyệt bộ nội dung',
};
export const pipelineEventLabels: Record<PipelineEventKind, string> = {
  state_changed: 'Đổi trạng thái', plan_approved: 'Chủ thương hiệu duyệt kế hoạch', story_answered: 'Chủ thương hiệu gửi câu chuyện',
  story_declined: 'Chủ thương hiệu dừng bài', credit_charged: 'Trừ credit', bundle_approved: 'Chủ thương hiệu duyệt bộ nội dung',
  staff_retried: 'Nhân viên cho chạy lại', discarded: 'Bỏ bản cũ để viết lại', paused: 'Đang tạm dừng, chờ chạy lại',
  revision_requested: 'Chủ thương hiệu yêu cầu sửa', revision_stopped: 'Dừng lần sửa, giữ bản cũ',
  post_moved: 'Chủ thương hiệu đổi ngày đăng', post_cancelled: 'Chủ thương hiệu huỷ bài',
  owner_retried: 'Chủ thương hiệu bấm thử lại', auto_rewrite: 'Đội tự viết lại', requeued: 'Tự xếp lại vào hàng đợi',
};
export const jobAttemptOutcomeLabels: Record<JobAttemptOutcome, string> = {
  passed: 'Đạt', failed: 'Trượt kiểm tra', needs_input: 'Thiếu chất liệu', error: 'Lỗi hệ thống',
};
export const pipelineActorLabels: Record<PipelineActor, string> = { system: 'Hệ thống', owner: 'Chủ thương hiệu', staff: 'Nhân viên' };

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

/**
 * Alerts. Critical means the system failed at its own job (money, a stalled line, a deadline it did not enforce) and
 * someone must act now; warning is something to watch. An owner answering slowly is never critical.
 */
export const pipelineAlertSeveritySchema = z.enum(['critical', 'warning']);
export type PipelineAlertSeverity = z.infer<typeof pipelineAlertSeveritySchema>;
export const pipelineAlertStateSchema = z.enum(['open', 'acknowledged', 'resolved']);
export type PipelineAlertState = z.infer<typeof pipelineAlertStateSchema>;

export const pipelineAlertRuleSchema = z.enum([
  'double_charge', 'charge_without_bundle', 'bundle_without_charge', 'balance_mismatch', 'queue_stalled', 'queue_maintenance_stale',
  'job_lost', 'overdue_wait', 'review_backlog', 'plan_waiting', 'story_expiring', 'credit_waiting', 'repeated_errors',
  'release_regression', 'pause_long',
]);
export type PipelineAlertRule = z.infer<typeof pipelineAlertRuleSchema>;

/** What each rule means and what to do about it: the runbook line shown next to every alert. */
export const pipelineAlertRules: Record<PipelineAlertRule, { severity: PipelineAlertSeverity; title: string; action: string }> = {
  double_charge: { severity: 'critical', title: 'Một bài bị trừ credit hơn một lần', action: 'Hoàn lại phần trừ thừa và báo kỹ thuật kiểm tra bước gom bộ.' },
  charge_without_bundle: { severity: 'critical', title: 'Đã trừ credit nhưng chưa có bộ nội dung', action: 'Kiểm tra bài; nếu bộ nội dung không thể giao thì hoàn credit.' },
  bundle_without_charge: { severity: 'critical', title: 'Đã giao bộ nội dung nhưng không trừ credit', action: 'Kiểm tra sổ credit của thương hiệu và báo kỹ thuật.' },
  balance_mismatch: { severity: 'critical', title: 'Số dư credit lệch với sổ', action: 'Đối chiếu sổ credit của thương hiệu trước khi thương hiệu nạp hoặc trừ tiếp.' },
  queue_stalled: { severity: 'critical', title: 'Hàng đợi làm nội dung đứng', action: 'Kiểm tra worker còn chạy không; khởi động lại nếu cần.' },
  queue_maintenance_stale: { severity: 'critical', title: 'Hàng đợi không còn được bảo trì', action: 'Worker hoặc lịch của pg-boss đã dừng; kiểm tra tiến trình nền.' },
  job_lost: { severity: 'critical', title: 'Bước ghi là đang chạy nhưng không còn trong hàng đợi', action: 'Hệ thống tự xếp lại trong vài phút; còn cảnh báo thì kiểm tra worker và báo kỹ thuật.' },
  overdue_wait: { severity: 'critical', title: 'Quá hạn chờ mà hệ thống chưa dừng bài', action: 'Kiểm tra lịch dừng bài quá hạn; bài này cần được dừng, không trừ credit.' },
  review_backlog: { severity: 'warning', title: 'Bài đang dừng quá 24 giờ, chủ thương hiệu chưa chọn', action: 'Chủ thương hiệu đã có thẻ để thử lại hoặc bỏ bài. Xem lý do dừng; nhiều bài dừng cùng một lý do thì báo kỹ thuật.' },
  plan_waiting: { severity: 'warning', title: 'Kế hoạch chờ chủ thương hiệu duyệt quá 48 giờ', action: 'Nhắc chủ thương hiệu duyệt kế hoạch.' },
  story_expiring: { severity: 'warning', title: 'Chờ câu chuyện, còn dưới 24 giờ là bài tự dừng', action: 'Nhắc chủ thương hiệu kể câu chuyện trước hạn.' },
  credit_waiting: { severity: 'warning', title: 'Bộ nội dung chờ nạp credit quá 24 giờ', action: 'Nhắc chủ thương hiệu nạp credit để nhận bài.' },
  repeated_errors: { severity: 'warning', title: 'Một bước lỗi hệ thống từ 3 lần trở lên', action: 'Xem lỗi trong dòng thời gian của bài; báo kỹ thuật nếu lỗi lặp lại.' },
  release_regression: { severity: 'warning', title: 'Sau khi đăng một mục kiến thức, tỉ lệ trượt tăng', action: 'Mở mục kiến thức, xem các lần trượt; nếu do bản mới thì bấm "Về bản trước".' },
  pause_long: { severity: 'warning', title: 'Đang tạm dừng quá 24 giờ', action: 'Chạy lại, hoặc báo chủ thương hiệu bị ảnh hưởng là bài sẽ chậm.' },
};

export const pipelineAlertSchema = z.object({
  id: z.uuid(), rule: pipelineAlertRuleSchema, severity: pipelineAlertSeveritySchema, state: pipelineAlertStateSchema,
  title: z.string(), action: z.string(), detail: z.string().nullable(), step: pipelineStepSchema.nullable(),
  brandId: z.uuid().nullable(), brandName: z.string().nullable(), ideaId: z.uuid().nullable(), topic: z.string().nullable(),
  jobRunId: z.uuid().nullable(), firstSeenAt: iso, lastSeenAt: iso, acknowledgedAt: iso.nullable(), acknowledgedByName: z.string().nullable(),
});
export type PipelineAlert = z.infer<typeof pipelineAlertSchema>;

/** Who the work at a node is waiting on: the system (queued or running), the owner, or staff. */
export const pipelineWaitSchema = z.enum(['system', 'owner', 'staff']);
export type PipelineWait = z.infer<typeof pipelineWaitSchema>;
export const pipelineWaitLabels: Record<PipelineWait, string> = { system: 'Hệ thống đang làm', owner: 'Chờ chủ thương hiệu', staff: 'Chờ nhân viên' };

export const brainLiveItemSchema = z.object({
  ideaId: z.uuid(), jobRunId: z.uuid().nullable(), topic: z.string(), brandId: z.uuid(), brandName: z.string(),
  wait: pipelineWaitSchema, label: z.string(), enteredAt: iso, dueAt: iso.nullable(), alert: pipelineAlertSeveritySchema.nullable(),
});
export type BrainLiveItem = z.infer<typeof brainLiveItemSchema>;

export const brainLiveNodeSchema = z.object({
  step: pipelineStepSchema, open: z.int(), byWait: z.record(pipelineWaitSchema, z.int()), oldestAt: iso.nullable(),
  alerts: z.object({ critical: z.int(), warning: z.int() }), items: z.array(brainLiveItemSchema),
});
export type BrainLiveNode = z.infer<typeof brainLiveNodeSchema>;

export const brainLiveSchema = z.object({
  at: iso,
  brands: z.array(z.object({ id: z.uuid(), name: z.string() })),
  health: z.object({
    queue: z.object({ ready: z.int(), active: z.int(), oldestReadyAt: iso.nullable(), lastCompletedAt: iso.nullable() }),
    maintainedAt: iso.nullable(),
    sweep: z.object({ lastRunAt: iso.nullable(), stale: z.boolean() }),
    money: z.object({ violations: z.int() }),
  }),
  nodes: z.array(brainLiveNodeSchema),
  done: z.object({ delivered: z.int(), approved: z.int(), cancelled: z.int() }),
  alerts: z.array(pipelineAlertSchema),
  /** Knowledge drafts nobody has published or thrown away for more than 7 days. */
  knowledge: z.object({ staleDrafts: z.int() }),
  pauses: z.array(z.lazy(() => pipelinePauseSchema)),
});
export type BrainLive = z.infer<typeof brainLiveSchema>;

/**
 * One real attempt of one step, newest first by `offset`: what it was given (the snapshot without knowledge), the
 * knowledge versions it read, how the checks ended and what it wrote. Attempts from before snapshots were kept show
 * the artifact when they passed and nothing otherwise.
 */
export const brainSampleSchema = z.object({
  total: z.int(), offset: z.int(),
  attempt: z.object({
    id: z.uuid(), jobRunId: z.uuid(), attempt: z.int(), finishedAt: iso, outcome: jobAttemptOutcomeSchema, rule: z.string().nullable(),
    detail: z.string().nullable(), topic: z.string(), brandName: z.string(), input: z.unknown(), output: z.unknown(), refs: z.array(knowledgeRefSchema),
    /** The judge's marks of a passed script (plan 8.4, 5c); null when it was not judged. */
    judge: scriptJudgeSchema.nullable(),
  }).nullable(),
});
export type BrainSample = z.infer<typeof brainSampleSchema>;

/**
 * Pauses. Staff stop all of the pipeline, one step or one brand. A paused step keeps its state (still queued, nothing
 * charged) and is tried again every 5 minutes; resuming queues the waiting steps at once.
 */
export const pipelinePauseScopeSchema = z.enum(['all', 'step', 'brand']);
export type PipelinePauseScope = z.infer<typeof pipelinePauseScopeSchema>;
/** Steps a pause can name: the ones the system runs. */
export const pausableStepSchema = z.enum(['plan_draft', 'script_write', 'caption_write', 'edit_spec_write', 'bundle']);
export const pipelinePauseInputSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('all'), reason: z.string().trim().min(1).max(300) }).strict(),
  z.object({ scope: z.literal('step'), value: pausableStepSchema, reason: z.string().trim().min(1).max(300) }).strict(),
  z.object({ scope: z.literal('brand'), value: z.uuid(), reason: z.string().trim().min(1).max(300) }).strict(),
]);
export type PipelinePauseInput = z.infer<typeof pipelinePauseInputSchema>;
export const pipelinePauseSchema = z.object({
  id: z.uuid(), scope: pipelinePauseScopeSchema, value: z.string().nullable(), label: z.string(), reason: z.string(),
  pausedAt: iso, pausedByName: z.string().nullable(),
});
export type PipelinePause = z.infer<typeof pipelinePauseSchema>;

/**
 * Two weeks day by day (Vietnam time, oldest first) for the small trend lines on the Operations tab, plus how many
 * bundles the owner approved without asking for changes in the last 7 days.
 */
export const brainTrendSchema = z.object({
  days: z.array(z.object({
    day: z.string(),
    /** Ideas that started (plan drafted). */
    started: z.int(),
    /** Attempts of the writing steps, and how many passed every check. */
    runs: z.int(), passed: z.int(),
    /** Bundles handed to the owner. */
    delivered: z.int(),
  })),
  approvals: z.object({ approved: z.int(), clean: z.int() }),
});
export type BrainTrend = z.infer<typeof brainTrendSchema>;

/** Who wrote an attempt: the template filler, or a model. Which model writes which task is set in `ai_routes` (ai-tasks.ts). */
/** `mcp`: an outside app wrote it over MCP (plan 9.9); it is checked like a model's. */
export const writerSchema = z.enum(['template', 'model', 'mcp']);
export type Writer = z.infer<typeof writerSchema>;
