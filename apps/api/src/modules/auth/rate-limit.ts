import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { hashNetwork } from '../../core/client-ip';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError, type ApiRequest } from '../../core/http';

type Policy = { by: 'ip' | 'user'; limit: number; seconds: number };

const MINUTE = 60;
const HOUR = 3600;

/** Tighter limits for the routes worth abusing, on top of the general one. Written as `METHOD /route` without the API prefix. */
const policies = (config: Config): Record<string, Policy> => ({
  'POST /auth/otp/request': { by: 'ip', limit: config.OTP_IP_MAX_REQUESTS, seconds: config.OTP_REQUEST_WINDOW_MINUTES * MINUTE },
  'POST /auth/otp/verify': { by: 'ip', limit: config.OTP_IP_MAX_VERIFIES, seconds: config.OTP_REQUEST_WINDOW_MINUTES * MINUTE },
  'POST /auth/signup': { by: 'ip', limit: 20, seconds: HOUR },
  'POST /oauth/register': { by: 'ip', limit: 20, seconds: HOUR },
  'POST /oauth/token': { by: 'ip', limit: 120, seconds: MINUTE },
  'POST /files/upload-url': { by: 'user', limit: 60, seconds: 10 * MINUTE },
  'PUT /files/:id/upload': { by: 'ip', limit: 120, seconds: 10 * MINUTE },
  'POST /leads': { by: 'ip', limit: config.LEAD_RATE_MAX, seconds: config.LEAD_RATE_WINDOW_MINUTES * MINUTE },
});

/** Signed file links are opened by `<img>` and `<video>`: one screen of posts asks for dozens at once. */
const IMAGES_PER_MINUTE = 1200;

/**
 * Routes with their own guard against floods: the health check, the MCP endpoint (a limit per token; many people's apps call
 * from the same few addresses) and payment webhooks (all of a provider's calls come from its own servers, and losing one loses
 * a payment; each checks a signature).
 */
const exempt = (route: string) => route === 'GET /health' || route === 'POST /mcp' || /^POST \/(?:.*\/)?webhooks?(?:\/|$)/.test(route);

/** `METHOD /route` as the controller declares it, so a different letter case or slash in the URL cannot dodge a limit. */
export function routeOf(request: ApiRequest) {
  const declared = (request.route as { path?: unknown } | undefined)?.path;
  const path = typeof declared === 'string' ? declared : request.path;
  return `${request.method === 'HEAD' ? 'GET' : request.method} ${path.replace(/^\/api\/v1(?=\/|$)/, '').toLowerCase().replace(/(?<=.)\/$/, '')}`;
}

/** Counters in PostgreSQL, so every API instance sees the same number. A window opens at the first request and lasts `seconds`. */
@Injectable()
export class RateLimiter {
  /** Keys known to be over their limit, so a flood is refused without asking the database again. */
  private readonly blocked = new Map<string, number>();
  private readonly routes: Map<string, Policy>;

  constructor(private readonly database: Database, @Inject(CONFIG) private readonly config: Config) {
    this.routes = new Map(Object.entries(policies(config)));
  }

  /** Counts one use of `key`. Returns the seconds to wait when it is over the limit, otherwise 0. */
  async take(key: string, limit: number, seconds: number) {
    const until = this.blocked.get(key);
    if (until !== undefined) {
      if (until > Date.now()) return Math.ceil((until - Date.now()) / 1000);
      this.blocked.delete(key);
    }
    const [row] = await this.database.$queryRaw<{ count: number; wait: number }[]>`
      INSERT INTO rate_limits AS seen (key, count, reset_at) VALUES (${key}, 1, statement_timestamp() + ${seconds}::int * interval '1 second')
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN seen.reset_at <= statement_timestamp() THEN 1 ELSE seen.count + 1 END,
        reset_at = CASE WHEN seen.reset_at <= statement_timestamp() THEN EXCLUDED.reset_at ELSE seen.reset_at END
      RETURNING count, greatest(1, ceil(extract(epoch FROM reset_at - statement_timestamp())))::int AS wait`;
    if (row.count <= limit) return 0;
    if (this.blocked.size >= 10_000) this.blocked.clear();
    this.blocked.set(key, Date.now() + row.wait * 1000);
    return row.wait;
  }

  async clear(key: string) {
    this.blocked.delete(key);
    await this.database.rateLimit.deleteMany({ where: { key } });
  }

  /** For the access guard. `userId` is null until, or unless, the visitor is known to be signed in. */
  async check(request: ApiRequest, response: Response, userId: string | null) {
    if (!this.config.RATE_LIMIT_ENABLED) return;
    const route = routeOf(request);
    if (exempt(route)) return;
    const ip = `ip:${hashNetwork(request.ip, this.config.SESSION_SECRET)}`;
    const policy = this.routes.get(route);
    if (policy && (policy.by === 'ip' || userId)) {
      await this.require(response, `${route}|${policy.by === 'user' ? `user:${userId}` : ip}`, policy.limit, policy.seconds);
    }
    if (route === 'GET /files/:id/download') return this.require(response, `files|${ip}`, IMAGES_PER_MINUTE, MINUTE);
    if (userId) return this.require(response, `all|user:${userId}`, this.config.RATE_LIMIT_USER_PER_MINUTE, MINUTE);
    return this.require(response, `all|${ip}`, this.config.RATE_LIMIT_IP_PER_MINUTE, MINUTE);
  }

  private async require(response: Response, key: string, limit: number, seconds: number) {
    const wait = await this.take(key, limit, seconds);
    if (!wait) return;
    response.setHeader('Retry-After', String(wait));
    throw tooMany(wait);
  }
}

export function tooMany(wait: number) {
  const when = wait < 60 ? `${wait} giây` : `${Math.ceil(wait / 60)} phút`;
  return new ApiError(429, 'RATE_LIMITED', `Bạn thao tác quá nhiều lần. Hãy thử lại sau ${when}.`, { retryAfter: wait });
}
