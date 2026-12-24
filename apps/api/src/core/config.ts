import { z } from 'zod';

const origin = z.url().refine((value) => {
  const parsed = new URL(value);
  return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === value;
}, 'Chỉ nhập origin, không có đường dẫn hoặc dấu gạch chéo cuối.');

const databaseUrl = z.url().refine((value) => /^postgres(?:ql)?:\/\//.test(value));
const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: databaseUrl,
  TEST_DATABASE_URL: databaseUrl.optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535),
  WEB_ORIGIN: origin,
  API_ORIGIN: origin,
  SESSION_SECRET: z.string().min(32),
  DEV_OTP_CODE: z.string().regex(/^\d{6}$/),
  CHAT_ARCHIVE_ENABLED: flag,
  CHAT_ARCHIVE_R2_ENDPOINT: z.preprocess((value) => value === '' ? undefined : value, origin.refine((value) => value.startsWith('https://')).optional()),
  CHAT_ARCHIVE_R2_BUCKET: z.string().trim().transform((value) => value || undefined).optional(),
  CHAT_ARCHIVE_R2_ACCESS_KEY_ID: z.string().trim().transform((value) => value || undefined).optional(),
  CHAT_ARCHIVE_R2_SECRET_ACCESS_KEY: z.string().trim().transform((value) => value || undefined).optional(),
  STORAGE_DRIVER: z.literal('local'),
  STORAGE_LOCAL_DIR: z.string().min(1),
  STORAGE_URL_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  STORAGE_IMAGE_MAX_MB: z.coerce.number().int().positive().default(10),
  STORAGE_PENDING_TTL_HOURS: z.coerce.number().int().positive().default(24),
  STORAGE_VIDEO_MAX_MB: z.coerce.number().int().positive().default(200),
  STORAGE_DOCUMENT_MAX_MB: z.coerce.number().int().positive().default(10),
  WORKERS_ENABLED: z.enum(['true', 'false']).transform((value) => value === 'true'),
  PAYOUT_CONFIRM_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  LEAD_RATE_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  LEAD_RATE_MAX: z.coerce.number().int().positive().default(5),
  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(5),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_REQUEST_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  OTP_MAX_REQUESTS: z.coerce.number().int().positive().default(5),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
  CARD_TTL_HOURS: z.coerce.number().int().positive().default(24),
  /** Spec 6.5: tokens one brand may spend in chat per Vietnam day, and tool steps per message. */
  CHAT_DAILY_TOKEN_CAP: z.coerce.number().int().positive().default(200_000),
  /** Messages one brand may send in a minute. */
  CHAT_MESSAGES_PER_MINUTE: z.coerce.number().int().min(1).max(120).default(10),
  CHAT_MAX_TOOL_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  VIDEO_MATERIAL_TTL_HOURS: z.coerce.number().int().positive().default(168),
  FEATURE_CREATOR_MARKET: flag,
  FEATURE_MCP: flag,
  /** The https origin outside apps reach this server at, for OAuth and the MCP address (plan 9.9b). Defaults to WEB_ORIGIN, which proxies /api. */
  MCP_PUBLIC_URL: z.preprocess((value) => (value === '' ? undefined : value), origin.optional()),
  FEATURE_AUTO_PUBLISH: flag,
  FEATURE_VIDEO_GEN: flag,
  /** The server's own web search (design 6.2): research routed to the API, and quick look-ups in the chat. Costs money per search. */
  FEATURE_WEB_SEARCH: flag,
  /** Key for the model writer (plan GĐ5). Optional: without it, steps set to the model are written from the template. */
  ANTHROPIC_API_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  OPENAI_API_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  /** Paid public data (design 6.3). Optional: without it no source runs. */
  APIFY_TOKEN: z.string().optional().transform((value) => value?.trim() || undefined),
  /**
   * Encrypts the keys brands bring (design 6.4): `id:base64 of 32 bytes`, several separated by commas. The first one
   * encrypts; the others only read what was encrypted before a change. Kept in the environment, never in the database.
   */
  KEY_ENCRYPTION_SECRET: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.string().trim()
    .refine((value) => {
      const parts = value.split(',').map((part) => /^([a-z0-9_-]{1,20}):([A-Za-z0-9+/]{43}=)$/.exec(part.trim()));
      return parts.every(Boolean) && new Set(parts.map((part) => part![1])).size === parts.length;
    }, 'KEY_ENCRYPTION_SECRET viết dạng mã:base64 của 32 byte, nhiều khoá cách nhau bằng dấu phẩy.').optional()),
  /**
   * The model every task runs on until an admin sets one in Bộ não › Mô hình, written `provider/model/effort`, for example
   * `openai/gpt-6.1-terra/low`. Empty: a task with no route of its own uses its fallback. An admin's row, including one that
   * turns the task off, always wins. The judge never takes it: it only records a score and costs a call for each script.
   */
  AI_DEFAULT_ROUTE: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.string().trim()
    .regex(/^(anthropic|openai|google)\/[a-z0-9][a-z0-9.-]{1,79}\/(low|medium|high)$/, 'AI_DEFAULT_ROUTE viết dạng nhà-cung-cấp/mô-hình/mức, ví dụ openai/gpt-6.1-terra/low.').optional()),
  /** Bank transfers through SePay. Any of the first three missing hides the method. */
  SEPAY_WEBHOOK_SECRET: z.string().optional().transform((value) => value?.trim() || undefined),
  /** The bank's short name in vietqr.app/banks.json, the account money goes to, and its holder. */
  SEPAY_BANK: z.string().optional().transform((value) => value?.trim() || undefined),
  SEPAY_ACCOUNT_NUMBER: z.string().optional().transform((value) => value?.trim() || undefined),
  SEPAY_ACCOUNT_NAME: z.string().optional().transform((value) => value?.trim() || undefined),
  /** Optional: lets the server look for transfers whose webhook never arrived. */
  SEPAY_API_TOKEN: z.string().optional().transform((value) => value?.trim() || undefined),
  SEPAY_SANDBOX: flag,
  /** Cards through Dodo Payments. Without both keys the method is hidden. */
  DODO_PAYMENTS_API_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  DODO_PAYMENTS_WEBHOOK_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  DODO_PAYMENTS_ENVIRONMENT: z.enum(['test_mode', 'live_mode']).default('test_mode'),
  BILLING_ORDER_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(24),
  /** The pretend top-up in the chat card, for trying things locally. Ignored in production. */
  FEATURE_SIMULATED_TOPUP: flag,
}).superRefine((config, ctx) => {
  const required = ['CHAT_ARCHIVE_R2_ENDPOINT', 'CHAT_ARCHIVE_R2_BUCKET', 'CHAT_ARCHIVE_R2_ACCESS_KEY_ID', 'CHAT_ARCHIVE_R2_SECRET_ACCESS_KEY'] as const;
  if (!config.CHAT_ARCHIVE_ENABLED && required.every((key) => !config[key])) return;
  for (const key of required) {
    if (!config[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Thiếu cấu hình kho lưu trữ lịch sử chat.'});
  }
});

export const CONFIG = Symbol('campaign.config');
export type Config = z.infer<typeof envSchema>;

export function loadConfig(): Config {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Cần thay adapter OTP giả lập trước khi chạy production.');
  }
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Cấu hình môi trường thiếu hoặc không hợp lệ: ${fields}`);
  }
  return result.data;
}
