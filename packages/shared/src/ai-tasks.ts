import { z } from 'zod';
import { evalResultSchema } from './knowledge';

const iso = z.iso.datetime({ offset: true });

/** Plan section 9.3: the three providers a task can be routed to. */
export const aiProviderSchema = z.enum(['anthropic', 'openai', 'google']);
export type AiProvider = z.infer<typeof aiProviderSchema>;
export const aiEffortSchema = z.enum(['low', 'medium', 'high']);
export type AiEffort = z.infer<typeof aiEffortSchema>;

/** Every task that will call a model (plan section 9.2). Only the ones marked `wired` call one so far. */
export const aiTaskKeySchema = z.enum([
  'plan_draft', 'script_write', 'caption_write', 'edit_spec_write', 'script_judge',
  'idea_suggest', 'strategy_draft', 'strategy_refresh', 'lesson_extract', 'research', 'chat_reply', 'chat_attachment', 'profile_extract', 'brand_extract', 'chat_compact', 'fact_extract', 'campaign_recap',
]);
export type AiTaskKey = z.infer<typeof aiTaskKeySchema>;

/** What the task does without a route of its own: fill the template, answer with a fixed sentence, skip the step, or use the chat's model. */
export const aiFallbackSchema = z.enum(['template', 'fixed_reply', 'skip', 'chat_model']);
export type AiFallback = z.infer<typeof aiFallbackSchema>;

export type AiTask = {
  key: AiTaskKey;
  /** Shown on the admin pages. */
  label: string;
  /**
   * Context blocks the task may read, in the order `ContextBuilder` lays them out (plan section 9.6). A block with no data
   * yet (voice, lessons, facts before GĐ4) is left out of the prompt and of what the call records as read.
   */
  reads: readonly string[];
  fallback: AiFallback;
  /** True once the code calls a model for this task; only those can be routed. */
  wired: boolean;
  /**
   * Turning a model on is tried on the sample posts first (plan 9.4, 9d). A task whose answer stops nothing, like the
   * judge that only records a score (5c), has nothing a trial could show and saves without one.
   */
  trial: boolean;
  /** Suggested route when an admin turns the task on (plan section 9.4). Not applied by itself: no row means fallback. */
  suggested: { provider: AiProvider; model: string; effort: AiEffort };
};

const opus = { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' } as const;
const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium' } as const;
const cheap = { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low' } as const;

export const aiTasks: readonly AiTask[] = [
  { key: 'plan_draft', label: 'Lên kế hoạch bài', reads: ['rules', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_facts', 'occasions'], fallback: 'template', wired: false, trial: true, suggested: sonnet },
  {
    key: 'script_write', label: 'Viết kịch bản',
    reads: ['rules', 'knowledge:script', 'knowledge:formulas', 'knowledge:principles', 'knowledge:concepts', 'knowledge:exemplars', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_story', 'brand_voice', 'brand_lessons', 'brand_facts', 'post', 'revision', 'retry'],
    fallback: 'template', wired: true, trial: true, suggested: opus,
  },
  { key: 'caption_write', label: 'Viết caption', reads: ['rules', 'knowledge:caption', 'knowledge:principles', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_story', 'brand_voice', 'brand_lessons', 'post', 'script', 'revision', 'retry'], fallback: 'template', wired: true, trial: true, suggested: sonnet },
  { key: 'edit_spec_write', label: 'Viết hướng dẫn dựng', reads: ['rules', 'knowledge:edit_spec', 'knowledge:principles', 'brand_profile', 'brand_answers', 'brand_story', 'brand_lessons', 'post', 'script', 'revision', 'retry'], fallback: 'template', wired: true, trial: true, suggested: sonnet },
  { key: 'script_judge', label: 'Chấm kịch bản', reads: ['rules', 'knowledge:script_qc', 'brand_answers', 'brand_story', 'brand_voice', 'post', 'script'], fallback: 'skip', wired: true, trial: false, suggested: sonnet },
  // Picks the dish and angle when the owner asks for a post without an idea; they still approve the plan on its card.
  { key: 'idea_suggest', label: 'Tự chọn bài mới', reads: ['rules', 'knowledge:principles', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_research', 'brand_lessons', 'brand_facts', 'occasions', 'post'], fallback: 'template', wired: true, trial: false, suggested: { ...sonnet, effort: 'low' } },
  // Runs rarely and steers every later post, so it has its own, stronger route (Q24). The owner confirms each section.
  { key: 'strategy_draft', label: 'Soạn chiến lược', reads: ['rules', 'knowledge:principles', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_research', 'brand_story', 'brand_facts', 'brand_lessons', 'post'], fallback: 'skip', wired: true, trial: false, suggested: opus },
  // Once a month or after enough new posts: proposes changes beside what is in use, never over it.
  { key: 'strategy_refresh', label: 'Xem lại chiến lược', reads: ['rules', 'knowledge:principles', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_research', 'brand_story', 'brand_facts', 'brand_lessons', 'post'], fallback: 'skip', wired: true, trial: false, suggested: opus },
  // Code finds what repeats and counts it; this only words it, and a member says whether it is right.
  { key: 'lesson_extract', label: 'Rút bài học', reads: ['rules', 'brand_lessons', 'evidence'], fallback: 'skip', wired: true, trial: false, suggested: cheap },
  // Searches the web when a member asks. Only an outside app can so far; code opens every page to check its quotes.
  { key: 'research', label: 'Tìm hiểu thị trường', reads: ['rules', 'brand_profile', 'brand_answers', 'brand_research'], fallback: 'skip', wired: true, trial: false, suggested: opus },
  // No sample conversations yet (plan 10.8, step 6d): turning the chat on needs a reason until they exist.
  { key: 'chat_reply', label: 'Trả lời chủ thương hiệu', reads: ['rules', 'tools', 'knowledge:personal_channel', 'brand_profile', 'brand_answers', 'brand_strategy', 'brand_facts', 'linked_brand', 'current_state', 'chat_summary', 'subject'], fallback: 'fixed_reply', wired: true, trial: false, suggested: sonnet },
  // Reads a photo or PDF the owner sent in the chat into text; the chat then works from that text, never from the file.
  { key: 'chat_attachment', label: 'Đọc ảnh và file chủ gửi', reads: ['rules', 'attachment'], fallback: 'skip', wired: true, trial: false, suggested: sonnet },
  // The answer is kept word for word either way; this only finds more in it, and the owner confirms each find.
  { key: 'profile_extract', label: 'Tách câu trả lời hồ sơ', reads: ['rules', 'profile_fields', 'profile_reply'], fallback: 'skip', wired: true, trial: false, suggested: cheap },
  // A page is untrusted text: code checks every quote against it, and the owner picks what is kept.
  { key: 'brand_extract', label: 'Đọc link điền hồ sơ', reads: ['rules', 'profile_fields', 'link_pages'], fallback: 'template', wired: true, trial: false, suggested: cheap },
  // Runs whenever the chat does: a conversation that forgets is worse than one summed up by the chat's own model.
  { key: 'chat_compact', label: 'Tóm tắt hội thoại', reads: ['rules', 'chat_summary', 'chat_older'], fallback: 'chat_model', wired: true, trial: false, suggested: cheap },
  { key: 'fact_extract', label: 'Rút ghi nhớ', reads: ['rules', 'brand_facts', 'owner_message'], fallback: 'skip', wired: true, trial: false, suggested: cheap },
  { key: 'campaign_recap', label: 'Tổng kết chiến dịch', reads: ['brand_profile', 'brand_lessons'], fallback: 'skip', wired: false, trial: true, suggested: sonnet },
];

export const aiTaskOf = (key: AiTaskKey) => aiTasks.find((task) => task.key === key)!;
/** The tasks a route can be saved for. Grows as tasks are wired. */
export const routableAiTaskSchema = z.enum(['script_write', 'caption_write', 'edit_spec_write', 'script_judge', 'idea_suggest', 'strategy_draft', 'strategy_refresh', 'lesson_extract', 'research', 'chat_reply', 'chat_attachment', 'chat_compact', 'profile_extract', 'brand_extract', 'fact_extract']);
/** Steps of a post an outside app may write over MCP (plan 9.9). */
export const mcpWritingSteps = ['script_write', 'caption_write', 'edit_spec_write'] as const;
/** Work outside a post's pipeline that an outside app may do too: it waits in `app_tasks`, and what comes back is only proposed. */
export const appAiTaskSchema = z.enum(['idea_suggest', 'strategy_draft', 'strategy_refresh', 'lesson_extract', 'research']);
export type AppAiTask = z.infer<typeof appAiTaskSchema>;
export const mcpTasks = [...mcpWritingSteps, ...appAiTaskSchema.options] as const;
/** A week's ideas wait this long for an outside app; then the team drafts the week from the ideas it has. */
export const weekAppWaitHours = 24;
/** A strategy or a look for lessons waits this long, then stops. */
export const appTaskWaitDays = 7;
/** Tasks a route can be tried for on the sample posts; the chat has no sample posts. */
export const trialAiTaskSchema = z.enum(['script_write', 'caption_write', 'edit_spec_write', 'script_judge']);
export type RoutableAiTask = z.infer<typeof routableAiTaskSchema>;

/** Model ids as providers write them: `claude-opus-5-5`, `gpt-5.2`, `gemini-3.8-flash`. */
export const aiModelIdSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,79}$/, 'Tên mô hình chỉ gồm chữ thường, số, dấu chấm và gạch ngang.');

/**
 * Who runs a task (plan 9.9): `api`, the brain calls the provider; `mcp`, the job waits for an outside app (Claude Code,
 * Claude app, ChatGPT) connected over MCP, and provider, model and effort are not used.
 */
export const aiExecutorSchema = z.enum(['api', 'mcp']);
export type AiExecutor = z.infer<typeof aiExecutorSchema>;
export const aiExecutorLabels: Record<AiExecutor, string> = { api: 'Gọi API', mcp: 'App ngoài qua MCP' };

export const aiRouteValueSchema = z.object({
  executor: aiExecutorSchema.default('api'),
  provider: aiProviderSchema,
  model: aiModelIdSchema,
  effort: aiEffortSchema,
  /** False on a brand's row keeps that brand on the fallback while the row for all brands uses a model. */
  enabled: z.boolean(),
}).strict();
export type AiRouteValue = z.infer<typeof aiRouteValueSchema>;

/** `route: null` removes the row: a brand then follows the row for all brands, and with no row the task uses its fallback. */
export const aiRouteInputSchema = z.object({
  task: routableAiTaskSchema,
  brandId: z.uuid().nullable(),
  route: aiRouteValueSchema.nullable(),
  reason: z.string().trim().min(5, 'Ghi lý do đổi, tối thiểu 5 ký tự.').max(500),
  /**
   * Turning a model on needs a trial on the sample posts, newer than the routes it compares with and not worse than
   * them (plan 9.4). `force` saves anyway; the reason says why.
   */
  force: z.boolean().default(false),
  /**
   * Only for `script_judge`: a passed script scored below this (1–100) is written once more with the judge's comments, and the
   * better one is delivered. Null records only.
   */
  blockBelow: z.int().min(1).max(100).nullable().default(null),
}).strict().refine((value) => value.blockBelow === null || (value.task === 'script_judge' && value.route?.enabled), {
  path: ['blockBelow'], message: 'Chỉ đặt ngưỡng viết lại cho việc Chấm kịch bản đang dùng mô hình.',
}).refine((value) => !['chat_reply', 'chat_attachment', 'chat_compact', 'profile_extract', 'brand_extract', 'fact_extract'].includes(value.task) || value.route?.executor !== 'mcp', {
  path: ['route', 'executor'], message: 'Việc này không chạy qua app ngoài.',
});
export type AiRouteInput = z.infer<typeof aiRouteInputSchema>;

export const aiRouteSchema = aiRouteValueSchema.extend({
  task: aiTaskKeySchema, brandId: z.uuid().nullable(), brandName: z.string().nullable(),
  /** False when the model has no row in `ai_model_prices`: its calls are costed at the highest price. */
  priced: z.boolean(),
  blockBelow: z.int().nullable(),
  updatedAt: iso, updatedByName: z.string().nullable(),
});
export type AiRoute = z.infer<typeof aiRouteSchema>;

/** Try a route on every sample post beside what the scope uses now, before saving it. */
export const aiRouteTrialInputSchema = z.object({
  task: trialAiTaskSchema, brandId: z.uuid().nullable(), route: aiRouteValueSchema,
}).strict();
export type AiRouteTrialInput = z.infer<typeof aiRouteTrialInputSchema>;

export const aiRouteTrialSchema = z.object({
  id: z.uuid(), at: iso, byName: z.string().nullable(),
  task: aiTaskKeySchema, brandId: z.uuid().nullable(), route: aiRouteValueSchema,
  total: z.int(), passed: z.int(), baselinePassed: z.int(),
  results: z.array(evalResultSchema), baseline: z.array(evalResultSchema),
  /** What the model calls of both sides cost, in micro-USD. */
  costMicroUsd: z.int(),
  /** No route of this scope changed since the trial, so its baseline is still what is in use. */
  fresh: z.boolean(),
});
export type AiRouteTrial = z.infer<typeof aiRouteTrialSchema>;
export const aiRouteTrialLatestSchema = z.object({ data: aiRouteTrialSchema.nullable() });

/** Seven days of one task: what its model calls cost and how often what the model wrote passed the checks. */
export const aiTaskStatsSchema = z.object({
  task: aiTaskKeySchema, calls: z.int(), failedCalls: z.int(), costMicroUsd: z.int(), attempts: z.int(), passed: z.int(),
});
export type AiTaskStats = z.infer<typeof aiTaskStatsSchema>;

/**
 * Whether the owners take what the team delivers (plan 8.7, 5e): over 30 days, delivered posts by who wrote the script
 * and how many were approved with no revision; and, for scored scripts, the mean score of those approved at once and
 * of those sent back. The judge may hold scripts only when the second shows the score foretells revisions.
 */
export const scriptQualitySchema = z.object({
  byWriter: z.array(z.object({ writer: z.enum(['template', 'model']), delivered: z.int(), clean: z.int() })),
  judged: z.object({
    clean: z.object({ count: z.int(), average: z.int().nullable() }),
    revised: z.object({ count: z.int(), average: z.int().nullable() }),
  }),
});
export type ScriptQuality = z.infer<typeof scriptQualitySchema>;

export const aiRoutesSchema = z.object({
  /** `ready` is false when the server has no key for the provider: tasks routed to it use their fallback. */
  providers: z.array(z.object({ provider: aiProviderSchema, ready: z.boolean() })),
  /** Whether the server may search the web itself (FEATURE_WEB_SEARCH); without it `research` only goes to an outside app. */
  webSearch: z.boolean(),
  tasks: z.array(z.object({
    key: aiTaskKeySchema, label: z.string(), reads: z.array(z.string()), fallback: aiFallbackSchema, wired: z.boolean(), trial: z.boolean(),
    suggested: z.object({ provider: aiProviderSchema, model: z.string(), effort: aiEffortSchema }),
    /** What the task runs on while no row covers it, from the server's AI_DEFAULT_ROUTE; null when it has none. */
    defaultRoute: z.object({ provider: aiProviderSchema, model: z.string(), effort: aiEffortSchema }).nullable(),
  })),
  data: z.array(aiRouteSchema),
  stats: z.array(aiTaskStatsSchema),
  /** Owners' approvals by writer and judge score, for every shop (plan 5e); the threshold editor reads it. */
  quality: scriptQualitySchema,
  /** Models with a price, by provider: what the form offers. */
  models: z.array(z.object({ provider: aiProviderSchema, model: z.string() })),
});
export type AiRoutes = z.infer<typeof aiRoutesSchema>;

/** The judge's marks for one script (plan 8.4): 0–2 for each rubric criterion it checks, with one sentence of reason. */
export const judgeMarkSchema = z.object({ id: z.string().min(1).max(80), score: z.int().min(0).max(2), reason: z.string().trim().min(1).max(400) });
export const scriptJudgeSchema = z.object({
  /** 0–100: the marks' sum over twice the number of criteria. */
  score: z.int().min(0).max(100),
  marks: z.array(judgeMarkSchema),
  model: z.string(),
  /** The rubric version the judge read, as `key@vN`. */
  rubric: z.string(),
});
export type ScriptJudge = z.infer<typeof scriptJudgeSchema>;


/** The threshold while no admin has set the judge's route: about "partly met" on most criteria. */
export const judgeDefaultThreshold = 60;

/** Scored, delivered scripts needed before the scores say anything about owners' revisions (plan 8.4: about two weeks, 200 runs). */
export const judgeEvidenceMin = 200;
/** Points by which scripts the owner sent back must score below those approved at once. */
export const judgeEvidenceGap = 5;

/** Whether the scores foretell revisions, to help an admin choose a threshold; the reason when not. */
export function judgeEvidence(quality: ScriptQuality): { ok: boolean; reason: string } {
  const { clean, revised } = quality.judged;
  const scored = clean.count + revised.count;
  if (scored < judgeEvidenceMin) return { ok: false, reason: `Mới có ${scored}/${judgeEvidenceMin} kịch bản có điểm đã giao cho chủ thương hiệu trong 30 ngày.` };
  if (!revised.count || clean.average === null || revised.average === null) return { ok: false, reason: 'Chưa có kịch bản có điểm bị chủ thương hiệu bắt sửa để so.' };
  if (clean.average - revised.average < judgeEvidenceGap) {
    return { ok: false, reason: `Bài bị sửa được ${revised.average}/100, bài duyệt ngay ${clean.average}/100: chênh dưới ${judgeEvidenceGap} điểm, điểm chưa báo trước được việc sửa.` };
  }
  return { ok: true, reason: `Bài bị sửa được ${revised.average}/100, bài duyệt ngay ${clean.average}/100, trên ${scored} kịch bản.` };
}

/** How long an outside app may hold a job over MCP before it goes back to the queue (plan 9.9). */
export const mcpHoldMinutes = 30;

export const mcpStaffScopeSchema = z.enum(['writer', 'admin']);
export type McpStaffScope = z.infer<typeof mcpStaffScopeSchema>;
export const mcpAdminCallsPerMinute = 60;
export const mcpAdminTokenDays = 30;

export const mcpTokenInputSchema = z.object({
  name: z.string().trim().min(2, 'Đặt tên cho token.').max(80),
  scope: mcpStaffScopeSchema.default('admin'),
}).strict();
export type McpTokenInput = z.infer<typeof mcpTokenInputSchema>;
export const mcpTokenSchema = z.object({
  id: z.uuid(), name: z.string(), prefix: z.string(), userName: z.string().nullable(), mine: z.boolean(),
  createdAt: iso, lastUsedAt: iso.nullable(), revokedAt: iso.nullable(),
  /** Issued to an app over OAuth (ChatGPT, Claude app) rather than made by hand. */
  oauth: z.boolean(),
  scope: mcpStaffScopeSchema, expiresAt: iso.nullable(),
});
export type McpToken = z.infer<typeof mcpTokenSchema>;
/** Tokens, what outside apps hold now, and their latest tool calls. */
export const mcpOverviewSchema = z.object({
  enabled: z.boolean(),
  /** The address an app connects to. */
  url: z.string(),
  tokens: z.array(mcpTokenSchema),
  holds: z.array(z.object({ jobRunId: z.uuid(), kind: z.string(), brandName: z.string(), userName: z.string().nullable(), app: z.string(), model: z.string().nullable(), heldAt: iso, expiresAt: iso })),
  calls: z.array(z.object({ at: iso, tool: z.string(), userName: z.string().nullable(), detail: z.string() })),
});
export type McpOverview = z.infer<typeof mcpOverviewSchema>;
/**
 * A connection a brand owner makes for one brand (plan 9.10b). It lets another app read the posts the team has delivered
 * to that brand, and nothing else: no writing, no approving, no other brand.
 */
export const brandMcpTokenInputSchema = z.object({ name: z.string().trim().min(2, 'Đặt tên cho kết nối, ví dụ "Máy tính của mình".').max(80) }).strict();
export type BrandMcpTokenInput = z.infer<typeof brandMcpTokenInputSchema>;
export const brandMcpTokenSchema = z.object({
  id: z.uuid(), name: z.string(), prefix: z.string(), createdAt: iso, lastUsedAt: iso.nullable(), revokedAt: iso.nullable(),
});
export const brandMcpOverviewSchema = z.object({
  /** False while the feature is off: the owner sees why there is nothing to connect. */
  enabled: z.boolean(),
  url: z.string(),
  tokens: z.array(brandMcpTokenSchema),
});
export type BrandMcpOverview = z.infer<typeof brandMcpOverviewSchema>;
/** Most calls one brand connection may make in a minute. */
export const brandMcpCallsPerMinute = 30;

/** The token itself, shown once. */
export const mcpTokenCreatedSchema = z.object({ id: z.uuid(), token: z.string() });

/**
 * An app asks a staff member for MCP access over OAuth (plan 9.9b): authorization code with PKCE S256 only. The consent
 * page reads these from its query string and sends them back with the decision.
 */
export const oauthRequestSchema = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.url(),
  code_challenge: z.string().regex(/^[\w-]{43,128}$/),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(1000).optional(),
  scope: z.string().max(500).optional(),
  resource: z.url().optional(),
});
export type OauthRequest = z.infer<typeof oauthRequestSchema>;
export const oauthDecisionSchema = oauthRequestSchema.extend({ approve: z.boolean() });
export type OauthDecision = z.infer<typeof oauthDecisionSchema>;
/** What the consent page shows: which app, and where it will send the person back to. */
export const oauthClientInfoSchema = z.object({ clientName: z.string(), redirectHost: z.string(), scope: mcpStaffScopeSchema });
export const oauthRedirectSchema = z.object({ redirect: z.url() });
/** Lifetimes of what OAuth hands out. */
export const oauthCodeMinutes = 10;
export const oauthAccessHours = 1;
export const oauthRefreshDays = 30;
