import { Body, Controller, Get, Inject, Injectable, Post, Query, Req, Res } from '@nestjs/common';
import {
  mcpStaffScopeSchema, oauthAccessHours, oauthClientInfoSchema, oauthCodeMinutes, oauthDecisionSchema, oauthRedirectSchema, oauthRefreshDays, oauthRequestSchema,
  type McpStaffScope, type OauthDecision, type OauthRequest, type SessionUser,
} from '@campaign/shared';
import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { BearerAuth, Roles } from '../auth/access.guard';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = (prefix: string) => `${prefix}${randomBytes(24).toString('base64url')}`;
const minutes = (count: number) => new Date(Date.now() + count * 60_000);
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** Where outside apps reach this server, the MCP address in it, and the OAuth metadata both publish (plan 9.9b). */
export function mcpAddress(config: Config) {
  const base = config.MCP_PUBLIC_URL ?? config.WEB_ORIGIN;
  return { base, resource: `${base}/api/v1/mcp`, metadata: `${base}/.well-known/oauth-protected-resource/api/v1/mcp` };
}

/** OAuth answers errors in its own shape (RFC 6749 §5.2), not the API's. */
class OauthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

const registration = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.array(z.url().refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash
      && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
  }, 'Chỉ nhận https hoặc localhost.')).min(1).max(10),
}).loose();

/**
 * A minimal authorization server for the MCP endpoint: apps register themselves (RFC 7591), a staff member approves on
 * a page of the web app, and the app swaps the code for a token with PKCE S256. The token is an `mcp_tokens` row like
 * a hand-made one, so it shows on the Models tab, can be revoked, and holds jobs the same way.
 */
@Injectable()
export class OauthService {
  constructor(private readonly database: Database, private readonly audit: AuditService, @Inject(CONFIG) private readonly config: Config) {}

  resourceMetadata() {
    const { base, resource } = mcpAddress(this.config);
    return { resource, authorization_servers: [base], bearer_methods_supported: ['header'], resource_name: 'Bộ não nội dung', scopes_supported: ['admin'] };
  }

  serverMetadata() {
    const { base } = mcpAddress(this.config);
    return {
      issuer: base,
      // Staff approve where they are already signed in.
      authorization_endpoint: `${this.config.WEB_ORIGIN}/mcp-authorize`,
      token_endpoint: `${base}/api/v1/oauth/token`,
      registration_endpoint: `${base}/api/v1/oauth/register`,
      response_types_supported: ['code'],
      scopes_supported: ['admin', 'writer'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    };
  }

  async register(body: unknown) {
    const parsed = registration.safeParse(body);
    if (!parsed.success) throw new OauthError('invalid_client_metadata', parsed.error.issues[0]?.message ?? 'Thông tin app không hợp lệ.');
    const client = await this.database.oauthClient.create({
      data: { id: secret('app_'), name: parsed.data.client_name ?? 'App ngoài', redirectUris: parsed.data.redirect_uris },
    });
    return {
      client_id: client.id, client_name: client.name, redirect_uris: client.redirectUris, client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    };
  }

  /** The request names a registered app, one of its return addresses, and this server's MCP address if any. */
  private async check(request: OauthRequest) {
    const client = await this.database.oauthClient.findUnique({ where: { id: request.client_id } });
    if (!client) throw new ApiError(400, 'OAUTH_CLIENT', 'App này chưa đăng ký với bộ não.');
    if (!client.redirectUris.includes(request.redirect_uri)) throw new ApiError(400, 'OAUTH_REDIRECT', 'Địa chỉ trả về không khớp với app đã đăng ký.');
    if (request.resource && !sameUrl(request.resource, mcpAddress(this.config).resource)) throw new ApiError(400, 'OAUTH_RESOURCE', 'App xin quyền cho một địa chỉ khác.');
    const scope = mcpStaffScopeSchema.safeParse(request.scope?.trim() || 'admin').data;
    if (!scope) throw new ApiError(400, 'OAUTH_SCOPE', 'Phạm vi truy cập không hợp lệ.');
    return { client, scope };
  }

  async describe(request: OauthRequest) {
    const { client, scope } = await this.check(request);
    return oauthClientInfoSchema.parse({ clientName: client.name, redirectHost: new URL(request.redirect_uri).host, scope });
  }

  /** The staff member's answer; either way the app gets them back with `state` and `iss` (RFC 9207). */
  async decide(decision: OauthDecision, user: Pick<SessionUser, 'id'>) {
    const { client, scope } = await this.check(decision);
    const back = new URL(decision.redirect_uri);
    if (decision.state !== undefined) back.searchParams.set('state', decision.state);
    back.searchParams.set('iss', mcpAddress(this.config).base);
    if (!decision.approve) {
      back.searchParams.set('error', 'access_denied');
      return oauthRedirectSchema.parse({ redirect: back.toString() });
    }
    const code = secret('code_');
    await this.database.$transaction(async (tx) => {
      await tx.oauthCode.create({ data: {
        codeHash: hash(code), clientId: client.id, userId: user.id, redirectUri: decision.redirect_uri, codeChallenge: decision.code_challenge,
        scope, resource: decision.resource ?? mcpAddress(this.config).resource, expiresAt: minutes(oauthCodeMinutes),
      } });
      await this.audit.record(tx, { entity: 'mcp_oauth', entityId: user.id, to: 'approved', actorId: user.id, reason: `Cho «${client.name}» kết nối MCP phạm vi ${scope}` });
    });
    back.searchParams.set('code', code);
    return oauthRedirectSchema.parse({ redirect: back.toString() });
  }

  private async issue(tx: Parameters<Parameters<Database['$transaction']>[0]>[0], userId: string, clientId: string, scope: McpStaffScope, replace?: { id: string; refreshHash: string }) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
    if (user?.role !== 'admin' || user.status !== 'active') throw new OauthError('invalid_grant', 'Tài khoản không còn quyền quản trị.');
    const access = secret('mcp_');
    const refresh = secret('mcpr_');
    const client = await tx.oauthClient.findUnique({ where: { id: clientId } });
    const values = {
      tokenHash: hash(access), prefix: access.slice(0, 10), expiresAt: minutes(oauthAccessHours * 60),
      refreshHash: hash(refresh), refreshExpiresAt: minutes(oauthRefreshDays * 24 * 60),
    };
    if (replace) {
      const changed = await tx.mcpToken.updateMany({ where: { id: replace.id, refreshHash: replace.refreshHash, revokedAt: null }, data: values });
      if (!changed.count) throw new OauthError('invalid_grant', 'Refresh token đã được sử dụng hoặc thu hồi.');
    } else await tx.mcpToken.create({ data: { ...values, userId, clientId, scope, name: `${client?.name ?? 'App ngoài'} (OAuth)` } });
    return { access_token: access, token_type: 'Bearer', expires_in: oauthAccessHours * 3600, refresh_token: refresh, scope };
  }

  async token(body: Record<string, unknown>) {
    const field = (key: string) => (typeof body[key] === 'string' ? body[key] : undefined);
    const clientId = field('client_id');
    if (field('grant_type') === 'authorization_code') {
      const code = field('code');
      const verifier = field('code_verifier');
      if (!code || !verifier) throw new OauthError('invalid_request', 'Thiếu code hoặc code_verifier.');
      return this.database.$transaction(async (tx) => {
        const row = await tx.oauthCode.findUnique({ where: { codeHash: hash(code) } });
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!row || row.usedAt || row.expiresAt < new Date() || (clientId && clientId !== row.clientId)
          || (field('redirect_uri') && field('redirect_uri') !== row.redirectUri) || challenge !== row.codeChallenge) {
          throw new OauthError('invalid_grant', 'Mã không hợp lệ, đã dùng hoặc đã hết hạn.');
        }
        const resource = field('resource');
        if (resource && !sameUrl(resource, row.resource)) throw new OauthError('invalid_target', 'Địa chỉ xin quyền không khớp.');
        const scope = mcpStaffScopeSchema.parse(row.scope);
        const consumed = await tx.oauthCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
        if (!consumed.count) throw new OauthError('invalid_grant', 'Mã đã được sử dụng.');
        return this.issue(tx, row.userId, row.clientId, scope);
      });
    }
    if (field('grant_type') === 'refresh_token') {
      const refresh = field('refresh_token');
      if (!refresh) throw new OauthError('invalid_request', 'Thiếu refresh_token.');
      return this.database.$transaction(async (tx) => {
        const row = await tx.mcpToken.findUnique({ where: { refreshHash: hash(refresh) } });
        if (!row || row.revokedAt || !row.refreshExpiresAt || row.refreshExpiresAt < new Date() || (clientId && clientId !== row.clientId)) {
          throw new OauthError('invalid_grant', 'Refresh token không hợp lệ hoặc đã bị thu hồi.');
        }
        // Rotated: the old pair stops working the moment a new one is issued.
        const scope = mcpStaffScopeSchema.safeParse(row.scope).data;
        if (!scope || !row.clientId || !row.refreshHash) throw new OauthError('invalid_grant', 'Kết nối OAuth không hợp lệ.');
        if (field('scope') && field('scope') !== scope) throw new OauthError('invalid_scope', 'Phạm vi không khớp với kết nối.');
        return this.issue(tx, row.userId, row.clientId, scope, { id: row.id, refreshHash: row.refreshHash });
      });
    }
    throw new OauthError('unsupported_grant_type', 'Chỉ nhận authorization_code và refresh_token.');
  }
}

const decision = new ZodBody(oauthDecisionSchema);

/** Discovery documents; the web app forwards `/.well-known/*` here. */
@Controller('well-known')
export class OauthDiscoveryController {
  constructor(private readonly oauth: OauthService, @Inject(CONFIG) private readonly config: Config) {}

  private on() {
    if (!this.config.FEATURE_MCP) throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
  }

  @BearerAuth()
  @Get(['oauth-protected-resource', 'oauth-protected-resource/*path'])
  resource() { this.on(); return this.oauth.resourceMetadata(); }

  @BearerAuth()
  @Get(['oauth-authorization-server', 'oauth-authorization-server/*path', 'openid-configuration'])
  server() { this.on(); return this.oauth.serverMetadata(); }
}

@Controller('oauth')
export class OauthController {
  constructor(private readonly oauth: OauthService, @Inject(CONFIG) private readonly config: Config) {}

  private async answer(response: Response, work: () => Promise<unknown>, status = 200) {
    if (!this.config.FEATURE_MCP) return response.status(404).json({ error: 'not_found' });
    try {
      return response.status(status).json(await work());
    } catch (error) {
      if (error instanceof OauthError) return response.status(error.status).json({ error: error.code, error_description: error.message });
      throw error;
    }
  }

  @BearerAuth()
  @Post('register')
  register(@Req() request: Request, @Res() response: Response) {
    return this.answer(response, () => this.oauth.register(request.body), 201);
  }

  @BearerAuth()
  @Post('token')
  token(@Req() request: Request, @Res() response: Response) {
    return this.answer(response, () => this.oauth.token((request.body ?? {}) as Record<string, unknown>));
  }

  /** For the consent page: which app is asking. Only staff who could use the tools may approve. */
  @Roles('admin')
  @Get('authorize')
  describe(@Query() query: Record<string, unknown>) {
    if (!this.config.FEATURE_MCP) throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
    const parsed = oauthRequestSchema.safeParse(query);
    if (!parsed.success) throw new ApiError(400, 'OAUTH_REQUEST', 'Yêu cầu cấp quyền không hợp lệ.');
    return this.oauth.describe(parsed.data);
  }

  @Roles('admin')
  @Post('authorize')
  decide(@Body(decision) body: OauthDecision, @Req() request: AuthenticatedRequest) {
    if (!this.config.FEATURE_MCP) throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
    return this.oauth.decide(body, request.session.user);
  }
}
