import { Inject, Injectable } from '@nestjs/common';
import {
  aiTaskOf, judgeEvidence, scriptQualitySchema,
  aiEffortSchema, aiExecutorSchema, aiProviderSchema, aiRoutesSchema, aiTasks,
  type AiRouteInput, type AiRouteValue, type AiTaskKey,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { MODEL_CLIENT, modelProviders, type ModelClient } from './model-client';

/** A route trial older than this no longer stands for what the models do now. */
const trialMaxAgeMs = 7 * 24 * 60 * 60_000;

const describe = (route: AiRouteValue | null) => route
  ? !route.enabled ? 'fallback' : route.executor === 'mcp' ? 'mcp' : `${route.provider}/${route.model}/${route.effort}`
  : 'inherit';

type Db = Prisma.TransactionClient | Database;

/**
 * Whether owners take what the team delivers (plan 5e), over 30 days: delivered posts by who wrote the passed script,
 * how many were approved with no revision, and the mean judge score of those approved at once and of those sent back.
 */
export async function scriptQuality(db: Db, brandId: string | null = null) {
  const rows = await db.$queryRaw<{ writer: string; judge_score: number | null; revision_count: number }[]>`
    WITH scripts AS (
      -- The script as first delivered: a later rewrite has its own score, which says nothing about why it was asked for.
      SELECT DISTINCT ON (r.brand_id, r.idea_id) r.brand_id, r.idea_id, a.writer, a.judge_score FROM job_runs r
      JOIN plan_items i ON i.idea_id = r.idea_id JOIN contents d ON d.plan_item_id = i.id
      JOIN job_attempts a ON a.job_run_id = r.id AND a.outcome = 'passed' AND a.finished_at <= d.created_at
      WHERE r.kind = 'script_write' AND r.state = 'committed' AND (${brandId}::uuid IS NULL OR r.brand_id = ${brandId}::uuid)
      ORDER BY r.brand_id, r.idea_id, a.finished_at DESC
    )
    SELECT s.writer, s.judge_score, c.revision_count FROM contents c
    JOIN plan_items p ON p.id = c.plan_item_id
    JOIN scripts s ON s.idea_id = p.idea_id AND s.brand_id = c.brand_id
    WHERE c.status IN ('approved', 'posted') AND c.created_at > now() - interval '30 days'`;
  const mean = (list: number[]) => (list.length ? Math.round(list.reduce((sum, value) => sum + value, 0) / list.length) : null);
  const scored = rows.filter((row) => row.judge_score !== null);
  const clean = scored.filter((row) => row.revision_count === 0).map((row) => row.judge_score!);
  const revised = scored.filter((row) => row.revision_count > 0).map((row) => row.judge_score!);
  return scriptQualitySchema.parse({
    byWriter: (['template', 'model'] as const).map((writer) => {
      const own = rows.filter((row) => row.writer === writer);
      return { writer, delivered: own.length, clean: own.filter((row) => row.revision_count === 0).length };
    }),
    judged: { clean: { count: clean.length, average: mean(clean) }, revised: { count: revised.length, average: mean(revised) } },
  });
}

/** Which provider and model run each task (plan section 9.4). Changing a route needs no deploy. */
@Injectable()
export class AiRouteService {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * The route a task runs on for a brand (`null`: the row for all brands). The brand's row wins over the row for all;
   * a disabled row, or no row, means the task uses its fallback.
   */
  async routeOf(task: AiTaskKey, brandId: string | null): Promise<AiRouteValue | null> {
    const rows = await this.database.aiRoute.findMany({ where: { task, scopeKey: { in: brandId ? ['all', brandId] : ['all'] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    if (!row) return this.defaultRoute(task);
    if (!row.enabled) return null;
    return {
      executor: aiExecutorSchema.parse(row.executor), provider: aiProviderSchema.parse(row.provider), model: row.model, effort: aiEffortSchema.parse(row.effort), enabled: true,
    };
  }

  /** What a task runs on when no admin row covers it: the server's default, for the tasks that call a model and are worth the cost. */
  defaultRoute(task: AiTaskKey): AiRouteValue | null {
    if (!this.config.AI_DEFAULT_ROUTE || !aiTaskOf(task).wired || task === 'script_judge' || task === 'research') return null;
    const [provider, model, effort] = this.config.AI_DEFAULT_ROUTE.split('/');
    return { executor: 'api', provider: aiProviderSchema.parse(provider), model, effort: aiEffortSchema.parse(effort), enabled: true };
  }

  /** The score below which the judge holds a model-written script for review, or null: it only records (plan 5e). */
  async blockBelow(brandId: string | null): Promise<number | null> {
    const rows = await this.database.aiRoute.findMany({ where: { task: 'script_judge', scopeKey: { in: brandId ? ['all', brandId] : ['all'] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    return row?.enabled ? row.blockBelow : null;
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
    // An outside app cannot be tried on the sample posts; what it hands in still goes through every check (plan 9.9).
    if (input.route.executor === 'mcp') throw new ApiError(409, 'NEEDS_REASON', 'App ngoài qua MCP không thử trên bộ bài mẫu được. Ghi lý do để lưu.');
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

  /**
   * Letting the judge hold scripts (plan 8.4, 5e) needs evidence from every shop that low scores go with owners'
   * revisions. Lowering or removing the threshold needs none; `force` saves anyway, with the reason.
   */
  private async evidenceGate(tx: Prisma.TransactionClient, input: AiRouteInput, before: number | null) {
    if (input.blockBelow === null || input.force || (before !== null && input.blockBelow <= before)) return;
    const evidence = judgeEvidence(await scriptQuality(tx));
    if (!evidence.ok) throw new ApiError(409, 'NEEDS_EVIDENCE', `${evidence.reason} Ghi lý do nếu vẫn đặt ngưỡng.`);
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
      webSearch: this.config.FEATURE_WEB_SEARCH,
      tasks: aiTasks.map((task) => ({ ...task, reads: [...task.reads], defaultRoute: (() => { const route = this.defaultRoute(task.key); return route && { provider: route.provider, model: route.model, effort: route.effort }; })() })),
      data: rows.map((row) => ({
        task: row.task, brandId: row.brandId, brandName: brands.find((brand) => brand.id === row.brandId)?.name ?? null,
        executor: row.executor, provider: row.provider, model: row.model, effort: row.effort, enabled: row.enabled,
        priced: prices.some((price) => price.provider === row.provider && price.model === row.model),
        blockBelow: row.blockBelow,
        updatedAt: row.updatedAt.toISOString(), updatedByName: users.find((user) => user.id === row.updatedById)?.name ?? null,
      })),
      stats: await this.stats(),
      models: prices,
      quality: await scriptQuality(this.database),
    });
  }

  async set(input: AiRouteInput, actorId: string) {
    if (input.task === 'research' && input.route?.enabled && input.route.executor === 'api' && !this.config.FEATURE_WEB_SEARCH) {
      throw new ApiError(400, 'WEB_SEARCH_OFF', 'Việc này hiện chỉ chạy qua app ngoài. Muốn gọi API thì bật FEATURE_WEB_SEARCH trên máy chủ.');
    }
    await this.database.$transaction(async (tx: Prisma.TransactionClient) => {
      if (input.brandId && !await tx.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) throw notFound();
      await this.gate(tx, input);
      const scopeKey = input.brandId ?? 'all';
      const where = { task_scopeKey: { task: input.task, scopeKey } };
      const before = await tx.aiRoute.findUnique({ where });
      await this.evidenceGate(tx, input, before?.blockBelow ?? null);
      const from = before ? describe({ ...before, executor: aiExecutorSchema.parse(before.executor), provider: aiProviderSchema.parse(before.provider), effort: aiEffortSchema.parse(before.effort) }) : null;
      const forced = !input.force ? '' : aiTaskOf(input.task).trial ? 'lưu khi chưa thử hoặc thử kém hơn · '
        : input.blockBelow !== null && input.blockBelow > (before?.blockBelow ?? 0) ? 'đặt ngưỡng chặn khi chưa đủ số liệu · ' : '';
      const threshold = input.blockBelow === (before?.blockBelow ?? null) ? '' : `ngưỡng chặn ${before?.blockBelow ?? 'không'} → ${input.blockBelow ?? 'không'} · `;
      const reason = `${input.task} · ${input.brandId ? 'một thương hiệu' : 'mọi thương hiệu'} · ${forced}${threshold}${input.reason}`;
      if (input.route === null) {
        if (!before) return;
        await tx.aiRoute.delete({ where });
        await this.audit.record(tx, { entity: 'ai_route', entityId: before.id, from, to: 'inherit', actorId, reason });
        return;
      }
      const row = await tx.aiRoute.upsert({
        where, update: { ...input.route, blockBelow: input.blockBelow, updatedById: actorId },
        create: { task: input.task, scopeKey, brandId: input.brandId, ...input.route, blockBelow: input.blockBelow, updatedById: actorId },
      });
      await this.audit.record(tx, { entity: 'ai_route', entityId: row.id, from, to: describe(input.route), actorId, reason });
    });
    return this.list();
  }
}
