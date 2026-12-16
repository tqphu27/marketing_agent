import { Inject, Injectable } from '@nestjs/common';
import {
  aiTaskOf,
  aiEffortSchema, aiProviderSchema, aiRoutesSchema, aiTasks,
  type AiRouteInput, type AiRouteValue, type AiTaskKey,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { MODEL_CLIENT, modelProviders, type ModelClient } from './model-client';

/** A route trial older than this no longer stands for what the models do now. */
const trialMaxAgeMs = 7 * 24 * 60 * 60_000;

const describe = (route: AiRouteValue | null) => route
  ? route.enabled ? `${route.provider}/${route.model}/${route.effort}` : 'fallback'
  : 'inherit';

/** Which provider and model run each task (plan section 9.4). Changing a route needs no deploy. */
@Injectable()
export class AiRouteService {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /**
   * The route a task runs on for a brand (`null`: the row for all brands). The brand's row wins over the row for all;
   * a disabled row, or no row, means the task uses its fallback.
   */
  async routeOf(task: AiTaskKey, brandId: string | null): Promise<AiRouteValue | null> {
    const rows = await this.database.aiRoute.findMany({ where: { task, scopeKey: { in: brandId ? ['all', brandId] : ['all'] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    if (!row?.enabled) return null;
    return {
      provider: aiProviderSchema.parse(row.provider), model: row.model, effort: aiEffortSchema.parse(row.effort), enabled: true,
    };
  }

  /** The last change to the routes a scope runs on: its own row and, for a brand, the row for all brands. */
  async changedAt(task: string, brandId: string | null, db: Prisma.TransactionClient | Database = this.database) {
    const latest = await db.aiRoute.aggregate({ where: { task, scopeKey: { in: brandId ? ['all', brandId] : ['all'] } }, _max: { updatedAt: true } });
    const removed = await db.auditEvent.aggregate({ where: { entity: 'ai_route', to: 'inherit', reason: { startsWith: `${task} · ` } }, _max: { createdAt: true } });
    const times = [latest._max.updatedAt, removed._max.createdAt].filter((at): at is Date => Boolean(at));
    return times.length ? new Date(Math.max(...times.map((at) => at.getTime()))) : null;
  }

  /**
   * The brake (plan 9.4): turning a model on needs a trial of that exact route on this scope, newer than any change to
   * the scope's routes and within a week, that is not worse than what is in use. `force` saves anyway, with the reason.
   */
  private async gate(tx: Prisma.TransactionClient, input: AiRouteInput) {
    if (!input.route?.enabled || input.force || !aiTaskOf(input.task).trial) return;
    const { provider, model, effort } = input.route;
    const trials = await tx.evalRun.findMany({
      where: { routeTask: input.task, routeScopeKey: input.brandId ?? 'all', createdAt: { gte: new Date(Date.now() - trialMaxAgeMs) } },
      orderBy: { createdAt: 'desc' }, take: 20,
    });
    const trial = trials.find((row) => {
      const route = row.route as Record<string, unknown> | null;
      return route?.provider === provider && route.model === model && route.effort === effort && route.enabled === true;
    });
    const changedAt = await this.changedAt(input.task, input.brandId, tx);
    if (!trial || (changedAt && trial.createdAt <= changedAt)) {
      throw new ApiError(409, 'NEEDS_TRIAL', `Thử ${provider}/${model} trên bộ bài mẫu trước khi lưu, hoặc ghi lý do vẫn lưu.`);
    }
    if (trial.passed < trial.baselinePassed) {
      throw new ApiError(409, 'WORSE_THAN_LIVE', `${model} đạt ${trial.passed}/${trial.total} bài mẫu, cách đang dùng đạt ${trial.baselinePassed}/${trial.total}. Ghi lý do nếu vẫn lưu.`);
    }
  }

  /** Seven days per task: model calls and their cost, and how many model-written attempts passed the checks. */
  private async stats() {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const [calls, attempts] = await Promise.all([
      this.database.aiCall.groupBy({ by: ['task', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true }, _sum: { costMicroUsd: true } }),
      this.database.jobAttempt.groupBy({ by: ['kind', 'outcome'], where: { writer: 'model', startedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    return aiTasks.map(({ key }) => {
      const own = calls.filter((row) => row.task === key);
      const written = attempts.filter((row) => row.kind === key);
      return {
        task: key,
        calls: own.reduce((sum, row) => sum + row._count._all, 0),
        failedCalls: own.filter((row) => row.status !== 'ok').reduce((sum, row) => sum + row._count._all, 0),
        costMicroUsd: own.reduce((sum, row) => sum + (row._sum.costMicroUsd ?? 0), 0),
        attempts: written.reduce((sum, row) => sum + row._count._all, 0),
        passed: written.filter((row) => row.outcome === 'passed').reduce((sum, row) => sum + row._count._all, 0),
      };
    });
  }

  async list() {
    const rows = await this.database.aiRoute.findMany({ orderBy: [{ task: 'asc' }, { scopeKey: 'asc' }] });
    const brandIds = rows.flatMap((row) => row.brandId ? [row.brandId] : []);
    const [brands, users, prices] = await Promise.all([
      this.database.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, name: true } }),
      this.database.user.findMany({ where: { id: { in: rows.map((row) => row.updatedById) } }, select: { id: true, name: true } }),
      this.database.aiModelPrice.findMany({ select: { provider: true, model: true }, orderBy: [{ provider: 'asc' }, { model: 'asc' }] }),
    ]);
    return aiRoutesSchema.parse({
      providers: modelProviders.map((provider) => ({ provider, ready: this.client.readyFor(provider) })),
      tasks: aiTasks.map((task) => ({ ...task, reads: [...task.reads] })),
      data: rows.map((row) => ({
        task: row.task, brandId: row.brandId, brandName: brands.find((brand) => brand.id === row.brandId)?.name ?? null,
        provider: row.provider, model: row.model, effort: row.effort, enabled: row.enabled,
        priced: prices.some((price) => price.provider === row.provider && price.model === row.model),
        updatedAt: row.updatedAt.toISOString(), updatedByName: users.find((user) => user.id === row.updatedById)?.name ?? null,
      })),
      stats: await this.stats(),
      models: prices,
    });
  }

  async set(input: AiRouteInput, actorId: string) {
    await this.database.$transaction(async (tx: Prisma.TransactionClient) => {
      if (input.brandId && !await tx.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) throw notFound();
      await this.gate(tx, input);
      const scopeKey = input.brandId ?? 'all';
      const where = { task_scopeKey: { task: input.task, scopeKey } };
      const before = await tx.aiRoute.findUnique({ where });
      const from = before ? describe({ ...before, provider: aiProviderSchema.parse(before.provider), effort: aiEffortSchema.parse(before.effort) }) : null;
      const reason = `${input.task} · ${input.brandId ? 'một quán' : 'mọi quán'} · ${input.force && aiTaskOf(input.task).trial ? 'lưu khi chưa thử hoặc thử kém hơn · ' : ''}${input.reason}`;
      if (input.route === null) {
        if (!before) return;
        await tx.aiRoute.delete({ where });
        await this.audit.record(tx, { entity: 'ai_route', entityId: before.id, from, to: 'inherit', actorId, reason });
        return;
      }
      const row = await tx.aiRoute.upsert({
        where, update: { ...input.route, updatedById: actorId },
        create: { task: input.task, scopeKey, brandId: input.brandId, ...input.route, updatedById: actorId },
      });
      await this.audit.record(tx, { entity: 'ai_route', entityId: row.id, from, to: describe(input.route), actorId, reason });
    });
    return this.list();
  }
}
