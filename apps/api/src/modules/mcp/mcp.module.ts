import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, Param, Post, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpHoldMinutes, mcpOverviewSchema, mcpTokenCreatedSchema, mcpTokenInputSchema, type McpTokenInput, type SessionUser } from '@campaign/shared';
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
import { mcpAddress, OauthController, OauthDiscoveryController, OauthService } from './oauth';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const uuid = new ZodBody(z.uuid());

/**
 * Personal tokens for outside apps (plan 9.9): only admin and ops users have them, each can be revoked, and only the
 * hash is kept. An app sends it as `Authorization: Bearer …`.
 */
@Injectable()
export class McpTokenService {
  constructor(private readonly database: Database, private readonly audit: AuditService, @Inject(CONFIG) private readonly config: Config) {}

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

  /** The staff member behind a bearer token, or null: unknown, revoked, or no longer admin or ops. */
  async verify(header: string | undefined): Promise<AppHolder | null> {
    const token = header?.match(/^Bearer\s+(mcp_[\w-]+)$/)?.[1];
    if (!token) return null;
    const row = await this.database.mcpToken.findUnique({ where: { tokenHash: hash(token) } });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt < new Date())) return null;
    const user = await this.database.user.findUnique({ where: { id: row.userId }, select: { role: true, status: true } });
    if (!user || user.status !== 'active' || !['admin', 'ops'].includes(user.role)) return null;
    await this.database.mcpToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    return { userId: row.userId, tokenId: row.id };
  }

  async overview(user: Pick<SessionUser, 'id' | 'role'>) {
    const tokens = await this.database.mcpToken.findMany({ where: user.role === 'admin' ? {} : { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 50 });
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

/** The MCP endpoint, stateless: every request carries its token. Off unless `FEATURE_MCP`. */
@Controller()
export class McpController {
  constructor(
    private readonly tokens: McpTokenService,
    private readonly executor: AppExecutor,
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @BearerAuth()
  @Post('mcp')
  async handle(@Req() request: Request, @Res() response: Response) {
    if (!this.config.FEATURE_MCP) throw new ApiError(404, 'feature_disabled', 'Tính năng này đang tắt.');
    const holder = await this.tokens.verify(request.headers.authorization);
    if (!holder) {
      response.setHeader('WWW-Authenticate', `Bearer resource_metadata="${mcpAddress(this.config).metadata}"`);
      throw new ApiError(401, 'UNAUTHENTICATED', 'Token MCP không hợp lệ hoặc đã bị thu hồi.');
    }
    const log = (tool: string, detail: string) => this.database.$transaction(async (tx) => {
      await this.audit.record(tx, { entity: 'mcp_call', entityId: holder.tokenId, to: tool, actorId: holder.userId, reason: detail.slice(0, 500) });
    }).then(() => undefined);
    const server = serverFor(holder, this.executor, log);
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

@Module({
  imports: [AssistantModule, AuditModule],
  controllers: [McpController, McpAdminController, OauthDiscoveryController, OauthController],
  providers: [McpTokenService, OauthService],
})
export class McpModule {}
