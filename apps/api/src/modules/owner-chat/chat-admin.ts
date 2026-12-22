import { Body, Controller, Get, Injectable, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  aiUsageSchema, brandAiUsageSchema, chatObservationsSchema, chatLimitInputSchema, chatTokensCounted, type ChatLimitInput, type ChatLimitValue,
} from '@campaign/shared';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/access.guard';
import { vnDate } from '../assistant/week';

const dayMs = 86_400_000;
const daysQuery = new ZodBody(z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }));
const uuid = new ZodBody(z.uuid());
const describe = (limit: ChatLimitValue | null) => (limit ? `${limit.maxToolSteps} bước` : 'inherit');

/** What the models cost and what the owner's chat did, for admins (docs/ra-soat.md mục 5). */
@Injectable()
export class ChatAdminService {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private defaults(): ChatLimitValue {
    return { dailyTokenCap: this.config.CHAT_DAILY_TOKEN_CAP, maxToolSteps: this.config.CHAT_MAX_TOOL_STEPS };
  }

  async usage(days: number) {
    const since = new Date(Date.now() - days * dayMs);
    const today = new Date(`${vnDate(new Date())}T00:00:00Z`);
    const [modelCalls, sourceCalls, chatToday, blocked, limits] = await Promise.all([
      this.database.aiCall.groupBy({ by: ['brandId', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true }, _sum: { costMicroUsd: true } }),
      this.database.externalCall.groupBy({ by: ['brandId', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true }, _sum: { costMicroUsd: true } }),
      this.database.chatUsageDaily.findMany({ where: { day: today } }),
      this.database.chatReplyBlock.groupBy({ by: ['brandId'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.database.chatLimit.findMany({ orderBy: { scopeKey: 'asc' } }),
    ]);
    // Paid data sources beside the model calls; one still running has not failed.
    const calls = [...modelCalls, ...sourceCalls.map((row) => ({ ...row, status: row.status === 'error' ? 'error' : 'ok' }))];
    const brandIds = [...new Set([...calls.flatMap((row) => (row.brandId ? [row.brandId] : [])), ...chatToday.map((row) => row.brandId), ...limits.flatMap((row) => (row.brandId ? [row.brandId] : []))])];
    const [brands, users] = await Promise.all([
      this.database.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, name: true } }),
      this.database.user.findMany({ where: { id: { in: limits.map((row) => row.updatedById) } }, select: { id: true, name: true } }),
    ]);
    const name = (id: string | null) => brands.find((brand) => brand.id === id)?.name ?? null;
    const all = limits.find((row) => row.scopeKey === 'all');
    const capOf = (brandId: string) => (limits.find((row) => row.scopeKey === brandId) ?? all)?.dailyTokenCap ?? this.config.CHAT_DAILY_TOKEN_CAP;
    const sum = (rows: typeof calls) => ({
      calls: rows.reduce((total, row) => total + row._count._all, 0),
      failedCalls: rows.filter((row) => row.status !== 'ok').reduce((total, row) => total + row._count._all, 0),
      costMicroUsd: rows.reduce((total, row) => total + (row._sum.costMicroUsd ?? 0), 0),
    });
    const unbranded = sum(calls.filter((row) => !row.brandId));
    return aiUsageSchema.parse({
      days,
      total: sum(calls),
      unbranded: { calls: unbranded.calls, costMicroUsd: unbranded.costMicroUsd },
      brands: brands.map((brand) => {
        const chat = chatToday.find((row) => row.brandId === brand.id);
        return {
          brandId: brand.id, brandName: brand.name, ...sum(calls.filter((row) => row.brandId === brand.id)),
          chatTokensToday: chat ? chatTokensCounted(chat) : 0, chatTurnsToday: chat?.turns ?? 0,
          dailyTokenCap: capOf(brand.id), blockedReplies: blocked.find((row) => row.brandId === brand.id)?._count._all ?? 0,
        };
      }).sort((a, b) => b.costMicroUsd - a.costMicroUsd || b.chatTokensToday - a.chatTokensToday),
      defaults: this.defaults(),
      limits: limits.map((row) => ({
        brandId: row.brandId, brandName: name(row.brandId), dailyTokenCap: row.dailyTokenCap, maxToolSteps: row.maxToolSteps,
        updatedAt: row.updatedAt.toISOString(), updatedByName: users.find((user) => user.id === row.updatedById)?.name ?? null,
      })),
    });
  }

  /** Holds what the owner wrote, so reading it is logged, at most once an hour per person and brand. */
  async brandUsage(brandId: string, days: number, actorId: string) {
    const brand = await this.database.brand.findUnique({ where: { id: brandId }, select: { name: true } });
    if (!brand) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy thương hiệu.');
    await this.recordView(brandId, actorId);
    const since = new Date(Date.now() - days * dayMs);
    const where = { brandId, createdAt: { gte: since } };
    const [byJob, byChat, tools, blocked] = await Promise.all([
      this.database.aiCall.groupBy({ by: ['jobRunId'], where: { ...where, jobRunId: { not: null } }, _count: { _all: true }, _sum: { costMicroUsd: true }, _max: { createdAt: true }, orderBy: { _max: { createdAt: 'desc' } }, take: 50 }),
      this.database.aiCall.groupBy({ by: ['chatMessageId'], where: { ...where, chatMessageId: { not: null } }, _count: { _all: true }, _sum: { costMicroUsd: true }, _max: { createdAt: true }, orderBy: { _max: { createdAt: 'desc' } }, take: 50 }),
      this.database.chatToolCall.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 }),
      // Both tries of a turn can land on the same millisecond; the final one came last.
      this.database.chatReplyBlock.findMany({ where, orderBy: [{ createdAt: 'desc' }, { final: 'desc' }], take: 50 }),
    ]);
    const [runs, messages] = await Promise.all([
      this.database.jobRun.findMany({ where: { id: { in: byJob.map((row) => row.jobRunId as string) } }, select: { id: true, kind: true, idea: { select: { topic: true } } } }),
      this.database.chatMessage.findMany({ where: { id: { in: byChat.map((row) => row.chatMessageId as string) } }, select: { id: true, text: true } }),
    ]);
    return brandAiUsageSchema.parse({
      brandId, brandName: brand.name, days,
      jobs: byJob.map((row) => {
        const run = runs.find((item) => item.id === row.jobRunId);
        return { jobRunId: row.jobRunId, kind: run?.kind ?? null, topic: run?.idea.topic ?? null, calls: row._count._all, costMicroUsd: row._sum.costMicroUsd ?? 0, lastAt: row._max.createdAt?.toISOString() };
      }),
      chats: byChat.map((row) => ({
        messageId: row.chatMessageId, text: messages.find((item) => item.id === row.chatMessageId)?.text ?? null,
        calls: row._count._all, costMicroUsd: row._sum.costMicroUsd ?? 0, lastAt: row._max.createdAt?.toISOString(),
      })),
      tools: tools.map((row) => ({ at: row.createdAt.toISOString(), tool: row.tool, status: row.status, input: row.input, latencyMs: row.latencyMs })),
      blocked: blocked.map((row) => ({ at: row.createdAt.toISOString(), reason: row.reason, text: row.text, final: row.final })),
    });
  }

  async observe(brandId: string, actorId: string) {
    if (!await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } })) {
      throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy thương hiệu.');
    }
    await this.recordView(brandId, actorId);
    const questions = await this.database.chatMessage.findMany({
      where: { brandId, role: 'user' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
      select: { id: true, clientId: true, text: true, createdAt: true },
    });
    const ids = questions.map((row) => row.id);
    const replyKeys = questions.flatMap((row) => row.clientId ? [`${row.clientId}:reply`] : []);
    const where = { brandId, messageId: { in: ids } };
    const [answers, usage, tools, blocks, context] = await Promise.all([
      this.database.chatMessage.findMany({
        where: { brandId, role: 'assistant', cardId: null, OR: [{ replyToId: { in: ids } }, { clientId: { in: replyKeys } }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { replyToId: true, clientId: true, text: true },
      }),
      this.database.aiCall.groupBy({
        by: ['chatMessageId'], where: { brandId, chatMessageId: { in: ids } },
        _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWriteTokens: true, costMicroUsd: true },
      }),
      this.database.chatToolCall.findMany({
        where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, messageId: true, tool: true, status: true, input: true, result: true },
      }),
      this.database.chatReplyBlock.findMany({
        where, orderBy: [{ createdAt: 'asc' }, { final: 'asc' }],
        select: { id: true, messageId: true, reason: true, text: true, final: true },
      }),
      this.database.chatModelContext.findMany({
        where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { messageId: true, memorySummary: true, firstTextMs: true },
      }),
    ]);
    const turns = questions.map((row) => {
      const replyKey = row.clientId && `${row.clientId}:reply`;
      const answer = answers.find((answer) => answer.replyToId === row.id || (replyKey && answer.clientId === replyKey));
      const sum = usage.find((usage) => usage.chatMessageId === row.id)?._sum;
      const cacheReadTokens = sum?.cacheReadTokens ?? 0;
      const inputTokens = (sum?.inputTokens ?? 0) + (sum?.cacheWriteTokens ?? 0) + cacheReadTokens;
      const attempts = context.filter((attempt) => attempt.messageId === row.id);
      return {
        id: row.id, at: row.createdAt.toISOString(), question: row.text, answer: answer?.text ?? null,
        memorySummary: attempts[0]?.memorySummary ?? null, firstTextMs: attempts[0]?.firstTextMs ?? null,
        tokens: inputTokens + (sum?.outputTokens ?? 0), cacheReadShare: inputTokens ? cacheReadTokens / inputTokens : null,
        costMicroUsd: sum?.costMicroUsd ?? 0, tools: tools.filter((tool) => tool.messageId === row.id),
        blocks: blocks.filter((block) => block.messageId === row.id),
      };
    });
    const timings = turns.flatMap((turn) => turn.firstTextMs === null ? [] : [turn.firstTextMs]).sort((a, b) => a - b);
    return chatObservationsSchema.parse({
      firstTextP95Ms: timings[Math.ceil(timings.length * 0.95) - 1] ?? null, turns,
    });
  }

  private async recordView(brandId: string, actorId: string) {
    await this.database.$transaction(async (tx) => {
      const recent = await tx.auditEvent.findFirst({ where: { entity: 'brand', entityId: brandId, actorId, to: 'chat_usage_viewed', at: { gt: new Date(Date.now() - 3_600_000) } }, select: { id: true } });
      if (!recent) await this.audit.record(tx, { entity: 'brand', entityId: brandId, to: 'chat_usage_viewed', actorId, reason: 'Xem chi phí và lịch sử chat của thương hiệu' });
    });
  }

  /** Same shape as model routes: a brand's row wins over the row for all; removing a row falls back. Audited. */
  async setLimit(input: ChatLimitInput, actorId: string) {
    const scopeKey = input.brandId ?? 'all';
    if (input.brandId && !await this.database.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) {
      throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy thương hiệu.');
    }
    await this.database.$transaction(async (tx) => {
      const before = await tx.chatLimit.findUnique({ where: { scopeKey } });
      const from = before ? describe(before) : 'inherit';
      if (!input.limit) {
        if (!before) return;
        await tx.chatLimit.delete({ where: { scopeKey } });
        await this.audit.record(tx, { entity: 'chat_limit', entityId: before.id, from, to: 'inherit', actorId, reason: `${scopeKey} · ${input.reason}` });
        return;
      }
      const row = await tx.chatLimit.upsert({
        where: { scopeKey },
        create: { scopeKey, brandId: input.brandId, ...input.limit, updatedById: actorId },
        update: { ...input.limit, updatedById: actorId },
      });
      await this.audit.record(tx, { entity: 'chat_limit', entityId: row.id, from, to: describe(input.limit), actorId, reason: `${scopeKey} · ${input.reason}` });
    });
    return this.usage(7);
  }
}

@Controller('admin')
export class ChatAdminController {
  constructor(private readonly service: ChatAdminService) {}

  @Roles('ops', 'admin')
  @Get('ai-usage')
  usage(@Query(daysQuery) query: { days: number }) {
    return this.service.usage(query.days);
  }

  @Roles('ops', 'admin')
  @Get('ai-usage/brands/:brandId')
  brandUsage(@Param('brandId', uuid) brandId: string, @Query(daysQuery) query: { days: number }, @Req() request: AuthenticatedRequest) {
    return this.service.brandUsage(brandId, query.days, request.session.user.id);
  }

  @Roles('admin')
  @Get('chat-observations/:brandId')
  observe(@Param('brandId', uuid) brandId: string, @Req() request: AuthenticatedRequest) {
    return this.service.observe(brandId, request.session.user.id);
  }

  @Roles('admin')
  @Post('chat-limits')
  setLimit(@Body(new ZodBody(chatLimitInputSchema)) body: ChatLimitInput, @Req() request: AuthenticatedRequest) {
    return this.service.setLimit(body, request.session.user.id);
  }
}
