import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

/**
 * One place for errors that someone must hear about. Always logs; with SENTRY_DSN it also sends to that
 * Sentry-compatible service. What leaves the server is built from a short allow-list (type, code, stack positions,
 * a few technical tags), never from the request, and never from free-text messages, which can quote customer data.
 */
export type ErrorSource = 'api' | 'job' | 'web' | 'queue' | 'backup' | 'process';

export interface ErrorTags {
  source: ErrorSource;
  requestId?: string;
  status?: number;
  method?: string;
  /** The route pattern, such as /files/:id, never the address that was asked for. */
  route?: string;
  queue?: string;
}

interface Frame { function?: string; filename: string; lineno: number; colno: number }
export interface ErrorDescription { type: string; code?: string; message?: string; safeMessage?: string; frames: Frame[] }

const SENSITIVE_PAIR = /\b(cookie|set-cookie|authorization|token|otp|code|password|secret|signature|api[_-]?key)\b(["']?\s*[:=]\s*)[^\s,;&]+/gi;

/** For the server's own log: one line, with what looks like a secret or personal data taken out. */
export function scrubText(text: string) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  // Prisma opens with where the call was and ends with what went wrong.
  const line = lines.length > 1 && lines[0]!.startsWith('Invalid `') ? `${lines[0]} ${lines[lines.length - 1]}` : lines[0] ?? '';
  return line
    // From the first brace on is data (a query's arguments, a parsed document): drop it before marking anything.
    .replace(/[{[].*$/, '[…]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s"'<>]+/gi, '$1[địa chỉ]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [ẩn]')
    .replace(SENSITIVE_PAIR, '$1$2[ẩn]')
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/"[^"]*"|'[^']*'|“[^”]*”/g, '[…]')
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, '[chuỗi]')
    .replace(/\d[\d .-]{2,}\d/g, '[số]')
    .slice(0, 200);
}

// Messages the JavaScript engine writes itself: they name code, not data.
const ENGINE_MESSAGES = [
  /^Cannot (read|set) properties of (undefined|null) \((reading|setting) '[A-Za-z_$][\w$]{0,40}'\)$/,
  /^[A-Za-z_$][\w$.]{0,60} is not (a function|defined|iterable)$/,
  /^Maximum call stack size exceeded$/,
];

const identifier = (value: unknown, fallback: string) =>
  typeof value === 'string' && /^[A-Za-z_$][\w$]{0,60}$/.test(value) ? value : fallback;

/** `at fn (file:1:2)` from Node and Chrome, `fn@file:1:2` from Firefox and Safari. */
function parseFrame(line: string): Frame | null {
  const match = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ?? /^([^@\s]*)@(.+?):(\d+):(\d+)\s*$/.exec(line);
  if (!match) return null;
  const [, name, location, lineno, colno] = match;
  // Keep the part inside the project; drop the machine's folders, hosts and query strings.
  const path = location!.replace(/[?#].*$/, '').replace(/^[a-z-]+:\/\/[^/]*/i, '');
  const inside = /(?:^|\/)((?:apps|packages|node_modules|_next)\/.*)$/.exec(path)?.[1] ?? path.split('/').pop() ?? '';
  return {
    function: name && /^[\w$.<>[\] ]{1,80}$/.test(name) ? name : undefined,
    filename: /^(node:)?[\w@$.\-/()[\]% ]{1,200}$/.test(inside) ? inside : '[tệp]',
    lineno: Number(lineno), colno: Number(colno),
  };
}

export function describeError(error: unknown): ErrorDescription {
  if (!(error instanceof Error)) return { type: `Thrown ${typeof error}`, frames: [] };
  const code = (error as { code?: unknown; errorCode?: unknown }).code ?? (error as { errorCode?: unknown }).errorCode;
  // The stack repeats the message; only what comes after it is made of positions.
  const stack = error.stack ?? '';
  const at = error.message ? stack.indexOf(error.message) : -1;
  const positions = at >= 0 ? stack.slice(at + error.message.length) : stack;
  return {
    type: identifier(error.name !== 'Error' ? error.name : error.constructor?.name, 'Error'),
    code: typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? code : undefined,
    message: scrubText(error.message),
    safeMessage: ENGINE_MESSAGES.some((pattern) => pattern.test(error.message)) ? error.message : undefined,
    frames: positions.split('\n').map(parseFrame).filter((frame): frame is Frame => !!frame).slice(0, 40),
  };
}

export function parseDsn(dsn: string) {
  const url = new URL(dsn);
  const parts = url.pathname.split('/').filter(Boolean);
  const project = parts.pop();
  if (!url.username || !project) throw new Error('SENTRY_DSN phải có dạng https://khoá@máy-chủ/mã-dự-án.');
  const base = [url.origin, ...parts].join('/');
  return { key: url.username, endpoint: `${base}/api/${project}/envelope/` };
}

const PER_MINUTE = 30;

export class ErrorReporter {
  private readonly logger = new Logger('ErrorReporter');
  private readonly target?: ReturnType<typeof parseDsn>;
  private readonly pending = new Set<Promise<void>>();
  private readonly recent = new Map<string, number>();
  private window = { start: 0, sent: 0 };

  constructor(dsn?: string) {
    if (!dsn) return;
    try {
      this.target = parseDsn(dsn);
    } catch {
      this.logger.warn('SENTRY_DSN không hợp lệ: lỗi chỉ được ghi log.');
    }
  }

  capture(error: unknown, tags: ErrorTags) {
    this.report(describeError(error), tags);
  }

  /** For errors that arrive already described, such as the browser's. */
  report(description: ErrorDescription, tags: ErrorTags) {
    const { type, code, message, frames } = description;
    const labels = Object.entries(tags).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${value}`).join(' ');
    const stack = frames.slice(0, 15).map((frame) => `    at ${frame.function ?? '?'} (${frame.filename}:${frame.lineno}:${frame.colno})`);
    this.logger.error([`${labels} type=${type}${code ? ` code=${code}` : ''}${message ? ` message=${message}` : ''}`, ...stack].join('\n'));
    if (this.target && this.admit(`${tags.source}|${type}|${code}|${frames[0]?.filename}:${frames[0]?.lineno}|${tags.queue ?? tags.route}`)) {
      const sending = this.send(description, tags).finally(() => this.pending.delete(sending));
      this.pending.add(sending);
    }
  }

  async flush() {
    await Promise.all(this.pending);
  }

  /** A repeating or looping failure must not flood the service: once a minute per place, and a ceiling in all. */
  private admit(fingerprint: string) {
    const now = Date.now();
    if (now - this.window.start >= 60_000) {
      this.window = { start: now, sent: 0 };
      this.recent.clear();
    }
    if (this.recent.has(fingerprint) || this.window.sent >= PER_MINUTE) return false;
    this.recent.set(fingerprint, now);
    this.window.sent += 1;
    return true;
  }

  private async send({ type, code, safeMessage, frames }: ErrorDescription, tags: ErrorTags) {
    const eventId = randomUUID().replaceAll('-', '');
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: tags.source === 'web' ? 'javascript' : 'node',
      level: 'error',
      environment: process.env.NODE_ENV ?? 'development',
      release: process.env.APP_RELEASE || undefined,
      tags: Object.fromEntries(Object.entries({ ...tags, code }).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])),
      // Sentry lists the frames oldest first.
      exception: { values: [{ type, value: safeMessage ?? code ?? '', stacktrace: { frames: [...frames].reverse() } }] },
    };
    try {
      const response = await fetch(this.target!.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${this.target!.key}, sentry_client=campaign/1.0`,
        },
        body: [{ event_id: eventId }, { type: 'event' }, event].map((part) => JSON.stringify(part)).join('\n'),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) this.logger.warn(`Dịch vụ báo lỗi trả về ${response.status}.`);
    } catch {
      this.logger.warn('Không gửi được lỗi tới dịch vụ báo lỗi.');
    }
  }
}

let shared: ErrorReporter | undefined;

export function errorReporter() {
  return shared ??= new ErrorReporter(process.env.SENTRY_DSN);
}

/** Tests point the shared reporter at a fake service, or reset it. */
export function setErrorReporter(reporter?: ErrorReporter) {
  shared = reporter;
}
