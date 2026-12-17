import { type CanActivate, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@campaign/shared';
import { parse } from 'cookie';
import { CONFIG, type Config } from '../../core/config';
import { isCreatorMarketRoute } from '../../core/features';
import { ApiError, type ApiRequest } from '../../core/http';
import { AuthService } from './auth.service';

export const SESSION_COOKIE = 'campaign_session';
const PUBLIC = Symbol('campaign.public');
const ROLES = Symbol('campaign.roles');
export const Public = () => SetMetadata(PUBLIC, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
const BEARER = Symbol('campaign.bearer');
/**
 * A route that checks its own bearer token instead of the session cookie (the MCP endpoint, plan 9.9). With no cookie
 * there is no cross-site request to guard against, so the Origin check is skipped too.
 */
export const BearerAuth = () => SetMetadata(BEARER, true);
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    if (!this.config.FEATURE_CREATOR_MARKET && isCreatorMarketRoute(request.path.replace(/^\/api\/v1/, ''))) {
      throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
    }
    if (this.reflector.getAllAndOverride<boolean>(BEARER, [context.getHandler(), context.getClass()])) return true;
    if (!READ_METHODS.has(request.method) && request.headers.origin !== this.config.WEB_ORIGIN) {
      throw new ApiError(403, 'INVALID_ORIGIN', 'Nguồn gửi yêu cầu không hợp lệ.');
    }

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const cookies = parse(request.headers.cookie ?? '');
    const session = await this.auth.findSession(cookies[SESSION_COOKIE]);
    if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Bạn cần đăng nhập.');

    if (!READ_METHODS.has(request.method) && session.user.status === 'restricted' &&
      !request.path.endsWith('/appeals') && !request.path.endsWith('/auth/logout')) {
      throw new ApiError(403, 'ACCOUNT_RESTRICTED', 'Tài khoản đang bị hạn chế thao tác.');
    }

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (roles && !roles.includes(session.user.role)) {
      throw new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    request.session = session;
    return true;
  }
}
