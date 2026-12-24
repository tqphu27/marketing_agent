import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

/** An address or CIDR range Express accepts in `trust proxy`, or one of its named local ranges. */
function isProxyAddress(value: string) {
  if (['loopback', 'linklocal', 'uniquelocal'].includes(value)) return true;
  const [address, prefix, extra] = value.split('/');
  const version = isIP(address);
  if (!version || extra !== undefined) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) > 0 && Number(prefix) <= (version === 4 ? 32 : 128));
}

const privateNetworks = new BlockList();
for (const [address, prefix] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) privateNetworks.addSubnet(address, prefix);

/** This machine or the local network, where a fixed sign-in code is harmless. */
function isLocalOrigin(value: string) {
  const host = new URL(value).hostname;
  return host === 'localhost' || host === '[::1]' || /\.(localhost|test|local)$/.test(host) || (isIP(host) === 4 && privateNetworks.check(host));
}

const origin = z.url().refine((value) => {
  const parsed = new URL(value);
  return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === value;
}, 'Chỉ nhập origin, không có đường dẫn hoặc dấu gạch chéo cuối.');

const databaseUrl = z.url().refine((value) => /^postgres(?:ql)?:\/\//.test(value));
const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
/** A flag whose default depends on the environment, so an empty value is told apart from `false`. */
const optionalFlag = z.preprocess((value) => (value === '' ? undefined : value), z.enum(['true', 'false']).transform((value) => value === 'true').optional());
const optionalText = z.string().trim().transform((value) => value || undefined).optional();
const envSchema = z.object({
  NODE_ENV: z.preprocess((value) => (value === '' ? undefined : value), z.enum(['development', 'test', 'production']).default('development')),
  DATABASE_URL: databaseUrl,
  TEST_DATABASE_URL: databaseUrl.optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535),
  WEB_ORIGIN: origin,
  API_ORIGIN: origin,
  SESSION_SECRET: z.string().min(32),
  /** The fixed sign-in code of a local machine. Never read in production or once SMTP is set up. */
  DEV_OTP_CODE: z.preprocess((value) => (value === '' ? undefined : value), z.string().regex(/^\d{6}$/).optional()),
  CHAT_ARCHIVE_ENABLED: flag,
  CHAT_ARCHIVE_R2_ENDPOINT: z.preprocess((value) => value === '' ? undefined : value, origin.refine((value) => value.startsWith('https://')).optional()),
  CHAT_ARCHIVE_R2_BUCKET: z.string().trim().transform((value) => value || undefined).optional(),
  CHAT_ARCHIVE_R2_ACCESS_KEY_ID: z.string().trim().transform((value) => value || undefined).optional(),
  CHAT_ARCHIVE_R2_SECRET_ACCESS_KEY: z.string().trim().transform((value) => value || undefined).optional(),
  STORAGE_DRIVER: z.enum(['local', 's3']),
  /** S3-compatible storage (Cloudflare R2). All required when STORAGE_DRIVER=s3; the bucket stays private. */
  STORAGE_S3_ENDPOINT: z.preprocess((value) => value === '' ? undefined : value, origin.optional()),
  STORAGE_S3_REGION: z.string().trim().transform((value) => value || 'auto').default('auto'),
  STORAGE_S3_BUCKET: z.string().trim().transform((value) => value || undefined).optional(),
  STORAGE_S3_ACCESS_KEY_ID: z.string().trim().transform((value) => value || undefined).optional(),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().trim().transform((value) => value || undefined).optional(),
  /** Errors go to this Sentry-compatible service; empty: they are only logged. */
  SENTRY_DSN: z.preprocess((value) => value === '' ? undefined : value, z.url().optional()),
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
  /** Given once to an account with the first brand it creates: model allowance in micro-USD, and credit. 0 turns either off. */
  TRIAL_MODEL_MICRO_USD: z.preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(0).max(1_000_000_000).default(3_000_000)),
  TRIAL_CREDITS: z.preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(0).max(1_000_000).default(100)),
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
   * turns the task off, always wins. Web research never takes it.
   */
  AI_DEFAULT_ROUTE: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.string().trim()
    .regex(/^(anthropic|openai|google)\/[a-z0-9][a-z0-9.-]{1,79}\/(low|medium|high)$/, 'AI_DEFAULT_ROUTE viết dạng nhà-cung-cấp/mô-hình/mức, ví dụ openai/gpt-6.1-terra/low.').optional()),
  /** Mail server for sign-in codes. Any provider: only the standard SMTP settings are used. */
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1).max(65535).default(587)),
  /** starttls (port 587), tls (port 465), or none for a mail catcher on this machine. */
  SMTP_SECURITY: z.preprocess((value) => (value === '' ? undefined : value), z.enum(['starttls', 'tls', 'none']).default('starttls')),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: z.string().transform((value) => value || undefined).optional(),
  /** The address codes are sent from, for example `no-reply@example.com`. */
  MAIL_FROM: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.email().optional()),
  /**
   * Which proxies may state the visitor's address in X-Forwarded-For: how many of them stand in front of the web app, or
   * their addresses. The Next.js server is not counted, it passes the header on unchanged. 0: the header is ignored.
   */
  TRUST_PROXY: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.string().trim().transform((value, ctx) => {
    if (/^\d{1,2}$/.test(value)) return Number(value);
    const parts = value.split(',').map((part) => part.trim());
    if (parts.every(isProxyAddress)) return parts;
    ctx.addIssue({ code: 'custom', message: 'TRUST_PROXY là số proxy đứng trước web, hoặc danh sách địa chỉ IP, dải CIDR cách nhau bằng dấu phẩy.' });
    return z.NEVER;
  }).optional()),
  /** On unless this is a test run. Production cannot turn it off. */
  RATE_LIMIT_ENABLED: optionalFlag,
  RATE_LIMIT_USER_PER_MINUTE: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /** Per address, in one OTP_REQUEST_WINDOW_MINUTES. Many phones share one address, so these stay well above one person's need. */
  OTP_IP_MAX_REQUESTS: z.coerce.number().int().positive().default(20),
  OTP_IP_MAX_VERIFIES: z.coerce.number().int().positive().default(60),
  /** Codes one email may ask for in 24 hours, so nobody can keep guessing at one account all day. */
  OTP_MAX_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(20),
  /** Staff must use an authenticator app. On in production unless set to false, off elsewhere. */
  STAFF_TOTP_REQUIRED: optionalFlag,
}).superRefine((config, ctx) => {
  const need = (key: string, message: string) => ctx.addIssue({ code: 'custom', path: [key], message });
  const production = config.NODE_ENV === 'production';
  const local = isLocalOrigin(config.WEB_ORIGIN);
  const mail = Boolean(config.SMTP_HOST);
  if (production || mail) {
    if (!mail) need('SMTP_HOST', 'Thiếu máy chủ gửi email mã đăng nhập.');
    if (!config.MAIL_FROM) need('MAIL_FROM', 'Thiếu địa chỉ email gửi đi.');
    if (!config.SMTP_USER && (production || config.SMTP_PASSWORD)) need('SMTP_USER', 'Thiếu tên đăng nhập SMTP.');
    if (!config.SMTP_PASSWORD && (production || config.SMTP_USER)) need('SMTP_PASSWORD', 'Thiếu mật khẩu SMTP.');
  } else if (!config.DEV_OTP_CODE) need('DEV_OTP_CODE', 'Cần mã cố định cho máy phát triển, hoặc cấu hình SMTP.');
  else if (!local) need('NODE_ENV', 'WEB_ORIGIN là địa chỉ công khai nên không dùng được mã đăng nhập cố định. Đặt NODE_ENV=production hoặc cấu hình SMTP.');
  if (!production) return;
  if (config.SMTP_SECURITY === 'none') need('SMTP_SECURITY', 'Production phải gửi email qua kết nối mã hoá: starttls hoặc tls.');
  if (!local && !config.WEB_ORIGIN.startsWith('https://')) need('WEB_ORIGIN', 'Production phải dùng địa chỉ https.');
  if (config.SESSION_SECRET.startsWith('replace-with')) need('SESSION_SECRET', 'Đang là giá trị mẫu. Tạo giá trị mới bằng `openssl rand -base64 48`.');
  if (config.TRUST_PROXY === undefined || (config.TRUST_PROXY === 0 && !local)) {
    need('TRUST_PROXY', 'Đặt số proxy đứng trước web (thường là 1), nếu không mọi khách bị tính chung một địa chỉ IP.');
  }
  if (config.RATE_LIMIT_ENABLED === false) need('RATE_LIMIT_ENABLED', 'Không tắt giới hạn tần suất ở production.');
  if (config.STAFF_TOTP_REQUIRED !== false && !config.KEY_ENCRYPTION_SECRET) {
    need('KEY_ENCRYPTION_SECRET', 'Cần khoá mã hoá để lưu mã xác thực của tài khoản nội bộ.');
  }
}).superRefine((config, ctx) => {
  if (config.STORAGE_DRIVER === 's3') {
    for (const key of ['STORAGE_S3_ENDPOINT', 'STORAGE_S3_BUCKET', 'STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_SECRET_ACCESS_KEY'] as const) {
      if (!config[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'STORAGE_DRIVER=s3 cần biến này.' });
    }
  }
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
}).transform((config) => ({
  ...config,
  TRUST_PROXY: config.TRUST_PROXY ?? 0,
  RATE_LIMIT_ENABLED: config.RATE_LIMIT_ENABLED ?? config.NODE_ENV !== 'test',
  STAFF_TOTP_REQUIRED: config.STAFF_TOTP_REQUIRED ?? config.NODE_ENV === 'production',
}));

export const CONFIG = Symbol('campaign.config');
export type Config = z.infer<typeof envSchema>;

/** For `npm run doctor`, which reports on every variable instead of stopping at the first failure. */
export function checkConfig(env: NodeJS.ProcessEnv) {
  return envSchema.safeParse(env);
}

export function loadConfig(): Config {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Names and reasons only, never the values: this text ends up in the server's log.
    const fields = result.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Cấu hình môi trường thiếu hoặc không hợp lệ:\n${fields}`);
  }
  return result.data;
}
