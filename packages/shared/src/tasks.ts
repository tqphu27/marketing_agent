import { z } from 'zod';
import { moneySchema, paginationSchema, taskStatusSchema, versionSchema } from './domain';

export const taskActionSchema = z.enum([
  'accept', 'decline', 'start', 'submit_draft', 'post_link', 'submit_metrics', 'open_dispute',
  'approve_draft', 'request_changes', 'extend', 'replace', 'approve_task', 'report_removed',
]);
export const taskResponseSchema = z.object({
  id: z.uuid(),
  campaignId: z.uuid(),
  campaignName: z.string(),
  brandName: z.string(),
  packageId: z.uuid(),
  status: taskStatusSchema,
  version: z.int().nonnegative(),
  channel: z.string(),
  contentType: z.string(),
  areaCode: z.string().nullable(),
  fee: moneySchema,
  keepDays: z.int().nonnegative(),
  brief: z.string(),
  briefUrl: z.string().nullable(),
  briefImageUrl: z.url().nullable(),
  checklist: z.array(z.string()),
  forbidden: z.array(z.string()),
  dueAt: z.iso.datetime(),
  inviteExpiresAt: z.iso.datetime(),
  experiencedAt: z.iso.datetime().nullable(),
  postedAt: z.iso.datetime().nullable(),
  revisionCount: z.int().nonnegative(),
  remainingSlots: z.int().nonnegative(),
  allowedActions: z.array(taskActionSchema),
});
export const taskListQuerySchema = paginationSchema.extend({
  status: taskStatusSchema.optional(),
  channel: z.string().trim().max(80).optional(),
  areaCode: z.string().trim().max(80).optional(),
  minFee: z.coerce.number().int().nonnegative().optional(),
});
export const startTaskSchema = versionSchema.extend({ experiencedConfirmed: z.literal(true) });

export type TaskAction = z.infer<typeof taskActionSchema>;
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export type TaskView = z.infer<typeof taskResponseSchema>;

export const submitDraftSchema = versionSchema.extend({
  caption: z.string().trim().min(1).max(20_000),
  fileId: z.uuid(),
  experiencedConfirmed: z.literal(true),
});
export const postLinkSchema = versionSchema.extend({ url: z.url({ protocol: /^https?$/ }).max(2048) });
export const reviseDraftSchema = versionSchema.extend({
  reason: z.string().trim().min(1).max(2000),
  failedItems: z.array(z.string().trim().min(1).max(300)).min(1).max(40),
});
export const submissionResponseSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  type: z.enum(['draft', 'post']),
  round: z.int().positive(),
  caption: z.string().nullable(),
  url: z.string().nullable(),
  fileId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  review: z.object({
    decision: z.enum(['approved', 'changes_requested']),
    reason: z.string().nullable(),
    failedItems: z.array(z.string()),
  }).nullable(),
});
export const reviewQueueItemSchema = submissionResponseSchema.extend({
  campaignId: z.uuid(),
  campaignName: z.string(),
  creatorName: z.string(),
  version: z.int().nonnegative(),
  checklist: z.array(z.string()),
  reviewDueAt: z.iso.datetime(),
  allowedActions: z.array(taskActionSchema),
});
export const metricInputSchema = versionSchema.extend({
  checkpointHours: z.int().nonnegative(),
  views: z.int().min(0).max(2_147_483_647),
  likes: z.int().min(0).max(2_147_483_647),
  comments: z.int().min(0).max(2_147_483_647),
  shares: z.int().min(0).max(2_147_483_647),
  fileId: z.uuid(),
});
export type MetricInput = z.infer<typeof metricInputSchema>;
export type SubmitDraft = z.infer<typeof submitDraftSchema>;
export type PostLink = z.infer<typeof postLinkSchema>;
export type ReviseDraft = z.infer<typeof reviseDraftSchema>;

export const metricResponseSchema = metricInputSchema.omit({ version: true }).extend({
  id: z.uuid(), fileId: z.uuid().nullable(), source: z.enum(['manual', 'api']), capturedAt: z.iso.datetime(),
});
export const metricScheduleSchema = z.object({
  checkpointHours: z.int().nonnegative(),
  dueAt: z.iso.datetime(),
  snapshot: metricResponseSchema.nullable(),
});
