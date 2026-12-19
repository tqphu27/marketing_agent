import { Body, Controller, Get, HttpCode, HttpException, Inject, Injectable, Module, Param, Post, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  brandMcpCallsPerMinute, brandMcpOverviewSchema, brandMcpTokenInputSchema, mcpHoldMinutes, mcpOverviewSchema, mcpTokenCreatedSchema, mcpTokenInputSchema,
  type BrandMcpTokenInput, type McpTokenInput, type SessionUser,
} from '@campaign/shared';
import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AssistantModule } from '../assistant/assistant.module';
import { AppExecutor, type AppHolder } from '../assistant/app-executor';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { BearerAuth, Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { BrandsService } from '../brands/brands.service';
import { BrandReader, postStates, type BrandHolder } from './brand-reader';
import { mcpAddress, OauthController, OauthDiscoveryController, OauthService } from './oauth';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const uuid = new ZodBody(z.uuid());

/**
 * Personal tokens for outside apps (plan 9.9): only admin and ops users have them, each can be revoked, and only the
 * hash is kept. An app sends it as `Authorization: Bearer …`.
 */
@Injectable()
export class McpTokenService {
  /** When each brand connection called lately; a minute's worth is kept. One server, so a map is enough. */
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly database: Database, private readonly audit: AuditService, @Inject(CONFIG) private readonly config: Config) {}

  /** True while the connection is within its calls per minute (plan 9.10b); counts this call. */
  allow(tokenId: string, now = Date.now()) {
    const calls = (this.recent.get(tokenId) ?? []).filter((at) => at > now - 60_000);
    if (calls.length >= brandMcpCallsPerMinute) { this.recent.set(tokenId, calls); return false; }
    this.recent.set(tokenId, [...calls, now]);
    return true;
  }

  /** A connection of one brand, made by its owner. Only the owner of that brand makes, lists or revokes them. */
  async createForBrand(brandId: string, user: Pick<SessionUser, 'id'>, input: BrandMcpTokenInput) {
    const token = `mcp_${randomBytes(24).toString('base64url')}`;
    return this.database.$transaction(async (tx) => {
      const row = await tx.mcpToken.create({ data: { userId: user.id, name: input.name, tokenHash: hash(token), prefix: token.slice(0, 10), brandId } });
      await this.audit.record(tx, { entity: 'mcp_token', entityId: row.id, to: 'active', actorId: user.id, reason: `Tạo kết nối ứng dụng «${input.name}» cho thương hiệu ${brandId}` });
      return mcpTokenCreatedSchema.parse({ id: row.id, token });
    });
  }

  async revokeForBrand(brandId: string, id: string, user: Pick<SessionUser, 'id'>) {
    return this.database.$transaction(async (tx) => {
      const row = await tx.mcpToken.findUnique({ where: { id } });
      if (!row || row.brandId !== brandId) throw notFound();
      if (!row.revokedAt) {
        await tx.mcpToken.update({ where: { id }, data: { revokedAt: new Date() } });
        await this.audit.record(tx, { entity: 'mcp_token', entityId: id, from: 'active', to: 'revoked', actorId: user.id, reason: `Thu hồi kết nối ứng dụng «${row.name}»` });
      }
      return { id };
    });
  }

  async overviewForBrand(brandId: string) {
    const rows = await this.database.mcpToken.findMany({ where: { brandId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return brandMcpOverviewSchema.parse({
      enabled: this.config.FEATURE_MCP, url: mcpAddress(this.config).resource,
      tokens: rows.map((row) => ({
        id: row.id, name: row.name, prefix: row.prefix, createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null, revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
    });
  }

  async create(user: Pick<SessionUser, 'id'>, input: McpTokenInput) {
    const token = `mcp_${randomBytes(24).toString('base64url')}`;
    return this.database.$transaction(async (tx) => {
      const row = await tx.mcpToken.create({ data: { userId: user.id, name: input.name, tokenHash: hash(token), prefix: token.slice(0, 10) } });
      await this.audit.record(tx, { entity: 'mcp_token', entityId: row.id, to: 'active', actorId: user.id, reason: `Tạo token MCP «${input.name}»` });
      return mcpTokenCreatedSchema.parse({ id: row.id, token });
    });
  }

  /** Ops revoke their own tokens; an admin revokes anyone's. */
  async revoke(id: string, user: Pick<SessionUser, 'id' | 'role'>) {
    return this.database.$transaction(async (tx) => {
      const row = await tx.mcpToken.findUnique({ where: { id } });
      if (!row || (row.userId !== user.id && user.role !== 'admin')) throw notFound();
      if (!row.revokedAt) {
        await tx.mcpToken.update({ where: { id }, data: { revokedAt: new Date() } });
        await tx.executorHold.deleteMany({ where: { tokenId: id, expiresAt: { gt: new Date() } } }).then(() => undefined);
        await this.audit.record(tx, { entity: 'mcp_token', entityId: id, from: 'active', to: 'revoked', actorId: user.id, reason: `Thu hồi token MCP «${row.name}»` });
      }
      return { id };
    });
  }

  /**
   * Who is behind a bearer token, or null: unknown, revoked, or the person no longer allowed. A staff token needs a staff
   * member who is still active; a brand token needs a user who is still active and still the owner of that brand, checked
   * on every call, so removing or locking them ends the connection at once.
   */
  async verify(header: string | undefined): Promise<{ kind: 'staff'; holder: AppHolder } | { kind: 'brand'; holder: BrandHolder } | null> {
    const token = header?.match(/^Bearer\s+(mcp_[\w-]+)$/)?.[1];
    if (!token) return null;
    const row = await this.database.mcpToken.findUnique({ where: { tokenHash: hash(token) } });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt < new Date())) return null;
    const user = await this.database.user.findUnique({ where: { id: row.userId }, select: { role: true, status: true } });
    if (!user || user.status !== 'active') return null;
    if (row.brandId) {
      const member = await this.database.brandMember.findUnique({ where: { brandId_userId: { brandId: row.brandId, userId: row.userId } }, select: { role: true } });
      if (member?.role !== 'brand_owner') return null;
      await this.database.mcpToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
      return { kind: 'brand', holder: { userId: row.userId, tokenId: row.id, brandId: row.brandId } };
    }
    if (!['admin', 'ops'].includes(user.role)) return null;
    await this.database.mcpToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    return { kind: 'staff', holder: { userId: row.userId, tokenId: row.id } };
  }

  async overview(user: Pick<SessionUser, 'id' | 'role'>) {
    const tokens = await this.database.mcpToken.findMany({ where: { brandId: null, ...(user.role === 'admin' ? {} : { userId: user.id }) }, orderBy: { createdAt: 'desc' }, take: 50 });
    const holds = await this.database.executorHold.findMany({ orderBy: { heldAt: 'asc' }, take: 50 });
    const calls = await this.database.auditEvent.findMany({ where: { entity: 'mcp_call' }, orderBy: { at: 'desc' }, take: 20 });
    const [users, brands, runs] = await Promise.all([
      this.database.user.findMany({ where: { id: { in: [...tokens.map((row) => row.userId), ...holds.map((row) => row.userId), ...calls.flatMap((row) => row.actorId ? [row.actorId] : [])] } }, select: { id: true, name: true } }),
      this.database.brand.findMany({ where: { id: { in: holds.map((row) => row.brandId) } }, select: { id: true, name: true } }),
      this.database.jobRun.findMany({ where: { id: { in: holds.map((row) => row.jobRunId) } }, select: { id: true, kind: true } }),
    ]);
    const nameOf = (id: string | null) => users.find((row) => row.id === id)?.name ?? null;
    return mcpOverviewSchema.parse({
      enabled: this.config.FEATURE_MCP, url: mcpAddress(this.config).resource,
      tokens: tokens.map((row) => ({
        id: row.id, name: row.name, prefix: row.prefix, userName: nameOf(row.userId), mine: row.userId === user.id,
        oauth: row.clientId !== null, createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null, revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
      holds: holds.map((row) => ({
        jobRunId: row.jobRunId, kind: runs.find((run) => run.id === row.jobRunId)?.kind ?? '', brandName: brands.find((brand) => brand.id === row.brandId)?.name ?? '',
        userName: nameOf(row.userId), app: row.app, model: row.model, heldAt: row.heldAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
      })),
      calls: calls.map((row) => ({ at: row.at.toISOString(), tool: row.to ?? '', userName: nameOf(row.actorId), detail: row.reason ?? '' })),
    });
  }
}

const reply = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const refuse = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });

/**
 * The four tools (plan 9.9) for one request of one token holder. The app names no brand anywhere: a job is found by
 * its route, and every other tool works only on a job this token holds.
 */
function serverFor(holder: AppHolder, executor: AppExecutor, log: (tool: string, detail: string) => Promise<void>) {
  const server = new McpServer({ name: 'bo-nao-noi-dung', version: '1.0.0' }, {
    instructions: [
      'Bạn làm một việc viết nội dung cho đội marketing của một quán F&B.',
      `Quy trình: lay_viec_tiep_theo → xem_brief → viết đúng theo brief → nop_ket_qua. Mỗi việc được giữ ${mcpHoldMinutes} phút.`,
      'Câu trả lời phải là JSON đúng answerSchema trong brief. Bộ não tự kiểm tra; không đạt thì việc chuyển sang người duyệt.',
      'Không làm được thì gọi bao_loi để trả việc về hàng đợi.',
    ].join('\n'),
  });
  const guard = async (tool: string, work: () => Promise<{ result: unknown; detail: string }>) => {
    try {
      const { result, detail } = await work();
      await log(tool, detail);
      return reply(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await log(tool, `lỗi: ${message}`);
      return refuse(message);
    }
  };
  const jobId = z.uuid().describe('Mã việc, lấy từ lay_viec_tiep_theo.');
  server.registerTool('lay_viec_tiep_theo', {
    title: 'Lấy việc tiếp theo',
    description: `Nhận việc cũ nhất đang chờ app ngoài làm (kịch bản, caption hoặc brief quay dựng) và giữ nó ${mcpHoldMinutes} phút. Trả về mã việc, hoặc báo không có việc.`,
    inputSchema: {
      ten_app: z.string().trim().min(2).max(80).describe('Tên app của bạn, ví dụ "Claude Code".'),
      mo_hinh: z.string().trim().max(120).optional().describe('Mô hình bạn đang chạy, nếu biết.'),
    },
  }, async ({ ten_app, mo_hinh }) => guard('lay_viec_tiep_theo', async () => {
    const taken = await executor.take({ ...holder, app: ten_app, model: mo_hinh ?? null });
    if (!taken) return { result: 'Không có việc nào đang chờ app ngoài.', detail: `${ten_app}: không có việc` };
    return { result: { ...taken, next: 'Gọi xem_brief với jobId này.' }, detail: `${ten_app} nhận ${taken.step} ${taken.jobId}` };
  }));
  server.registerTool('xem_brief', {
    title: 'Xem brief',
    description: 'Đọc brief của việc đang giữ: lời dặn của đội, dữ kiện của quán và bài, và answerSchema (JSON phải nộp).',
    inputSchema: { ma_viec: jobId },
  }, async ({ ma_viec }) => guard('xem_brief', async () => ({ result: await executor.brief(ma_viec, holder), detail: `xem ${ma_viec}` })));
  server.registerTool('nop_ket_qua', {
    title: 'Nộp kết quả',
    description: 'Nộp câu trả lời cho việc đang giữ, là một object JSON đúng answerSchema của brief. Trả về kết quả kiểm tra.',
    inputSchema: { ma_viec: jobId, ket_qua: z.record(z.string(), z.unknown()).describe('Object JSON theo answerSchema.') },
  }, async ({ ma_viec, ket_qua }) => guard('nop_ket_qua', async () => {
    const outcome = await executor.answer(ma_viec, holder, ket_qua);
    return { result: outcome, detail: `nộp ${ma_viec}: ${outcome.outcome}${'rule' in outcome && outcome.rule ? ` (${outcome.rule})` : ''}` };
  }));
  server.registerTool('bao_loi', {
    title: 'Báo lỗi',
    description: 'Không làm được việc đang giữ: trả việc về hàng đợi kèm lý do.',
    inputSchema: { ma_viec: jobId, ly_do: z.string().trim().min(3).max(500) },
  }, async ({ ma_viec, ly_do }) => guard('bao_loi', async () => ({ result: await executor.giveUp(ma_viec, holder, ly_do), detail: `trả ${ma_viec}: ${ly_do}` })));
  return server;
}

const brandAppInstructions = [
  'Bạn đọc các bài mà đội marketing đã giao cho một thương hiệu để chủ thương hiệu tự thêm thắt hoặc dựng video.',
  'Quy trình: danh_sach_bai → xem_bai với mã bài. Bài trả về là bản cuối: kịch bản theo từng phần, caption, hashtag và brief quay dựng.',
  'Chỉ đọc. Không có cách viết lại, sửa, duyệt hay đăng bài từ đây; muốn sửa bài, chủ thương hiệu nhắn đội trong ứng dụng của đội.',
  'Nếu dang_sua là true, bài đang được viết lại và bản này sắp đổi.',
].join('\n');

/** The two read tools (plan 9.10b) for one brand's connection. The brand is the token's; no argument can name another. */
function brandServerFor(holder: BrandHolder, reader: BrandReader, log: (tool: string, detail: string) => Promise<void>) {
  const server = new McpServer({ name: 'doi-marketing-bai-da-giao', version: '1.0.0' }, { instructions: brandAppInstructions });
  const guard = async (tool: string, detail: string, work: () => Promise<unknown>) => {
    try {
      const result = await work();
      await log(tool, detail);
      return reply(result);
    } catch (error) {
      // A message the team wrote is shown; anything else (a database error, say) is not passed to an outside app.
      const message = error instanceof HttpException ? error.message : 'Có lỗi, bạn thử lại sau.';
      await log(tool, `lỗi: ${message}`);
      return refuse(message);
    }
  };
  server.registerTool('danh_sach_bai', {
    title: 'Danh sách bài đã giao',
    description: 'Các bài đội đã giao cho thương hiệu này, mới nhất trước: mã bài, chủ đề, kênh, ngày đăng và trạng thái (cho_duyet, da_duyet, da_dang). Tối đa 60 bài.',
    inputSchema: { trang_thai: z.enum(postStates).optional().describe('Chỉ lấy bài ở trạng thái này.') },
  }, async ({ trang_thai }) => guard('danh_sach_bai', trang_thai ?? 'tất cả', () => reader.list(holder, trang_thai)));
  server.registerTool('xem_bai', {
    title: 'Xem một bài',
    description: 'Bản cuối của một bài đã giao: kịch bản theo từng phần (lời nói và số giây), caption, hashtag, brief quay dựng.',
    inputSchema: { ma_bai: z.uuid().describe('Mã bài, lấy từ danh_sach_bai.') },
  }, async ({ ma_bai }) => guard('xem_bai', ma_bai, () => reader.read(holder, ma_bai)));
  return server;
}

/** The MCP endpoint, stateless: every request carries its token. Off unless `FEATURE_MCP`. */
@Controller()
export class McpController {
  constructor(
    private readonly tokens: McpTokenService,
    private readonly executor: AppExecutor,
    private readonly reader: BrandReader,
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @BearerAuth()
  @Post('mcp')
  async handle(@Req() request: Request, @Res() response: Response) {
    if (!this.config.FEATURE_MCP) throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
    const found = await this.tokens.verify(request.headers.authorization);
    if (!found) {
      response.setHeader('WWW-Authenticate', `Bearer resource_metadata="${mcpAddress(this.config).metadata}"`);
      throw new ApiError(401, 'UNAUTHENTICATED', 'Token MCP không hợp lệ hoặc đã bị thu hồi.');
    }
    const { holder } = found;
    if (found.kind === 'brand' && !this.tokens.allow(holder.tokenId)) {
      throw new ApiError(429, 'RATE_LIMITED', 'Kết nối này gọi quá nhiều lần trong một phút, bạn thử lại sau.');
    }
    // A brand's calls are kept apart from the staff's, so they do not crowd the staff panel's latest calls.
    const entity = found.kind === 'brand' ? 'mcp_brand_call' : 'mcp_call';
    const log = (tool: string, detail: string) => this.database.$transaction(async (tx) => {
      await this.audit.record(tx, { entity, entityId: holder.tokenId, to: tool, actorId: holder.userId, reason: detail.slice(0, 500) });
    }).then(() => undefined);
    const server = found.kind === 'brand' ? brandServerFor(found.holder, this.reader, log) : serverFor(found.holder, this.executor, log);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  }

  /** No server-sent stream and no sessions: only POST is served. */
  @BearerAuth()
  @Get('mcp')
  @HttpCode(405)
  stream() {
    return { error: { code: 'METHOD_NOT_ALLOWED', message: 'Chỉ nhận POST.' } };
  }
}

@Controller('admin')
export class McpAdminController {
  constructor(private readonly tokens: McpTokenService) {}

  @Roles('ops', 'admin')
  @Get('mcp')
  overview(@Req() request: AuthenticatedRequest) {
    return this.tokens.overview(request.session.user);
  }

  @Roles('ops', 'admin')
  @Post('mcp-tokens')
  create(@Body(new ZodBody(mcpTokenInputSchema)) body: McpTokenInput, @Req() request: AuthenticatedRequest) {
    return this.tokens.create(request.session.user, body);
  }

  @Roles('ops', 'admin')
  @Post('mcp-tokens/:id/revoke')
  revoke(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.tokens.revoke(id, request.session.user);
  }
}

/** The owner's side: connections to read this brand's delivered posts. Only the brand's owner, on the brand chosen in the app. */
@Controller('brand')
export class BrandMcpController {
  constructor(private readonly tokens: McpTokenService, private readonly brands: BrandsService) {}

  private async owned(userId: string) {
    const { brandId, role } = await this.brands.requireMembership(userId);
    if (role !== 'brand_owner') throw new ApiError(403, 'FORBIDDEN', 'Chỉ chủ thương hiệu quản lý được kết nối ứng dụng.');
    return brandId;
  }

  @Roles('brand_owner', 'ops', 'admin')
  @Get('mcp-connections')
  async overview(@Req() request: AuthenticatedRequest) {
    return this.tokens.overviewForBrand(await this.owned(request.session.user.id));
  }

  @Roles('brand_owner', 'ops', 'admin')
  @Post('mcp-connections')
  async create(@Body(new ZodBody(brandMcpTokenInputSchema)) body: BrandMcpTokenInput, @Req() request: AuthenticatedRequest) {
    return this.tokens.createForBrand(await this.owned(request.session.user.id), request.session.user, body);
  }

  @Roles('brand_owner', 'ops', 'admin')
  @Post('mcp-connections/:id/revoke')
  async revoke(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.tokens.revokeForBrand(await this.owned(request.session.user.id), id, request.session.user);
  }
}

@Module({
  imports: [AssistantModule, AuditModule, BrandsModule],
  controllers: [McpController, McpAdminController, BrandMcpController, OauthDiscoveryController, OauthController],
  providers: [McpTokenService, OauthService, BrandReader],
})
export class McpModule {}
