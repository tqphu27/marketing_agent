import { Body, Controller, Get, HttpCode, Inject, Injectable, Param, Post, Query, Req } from '@nestjs/common';
import {
  scriptJudgeSchema, brainDesignSchema, brainLiveSchema, brainSampleSchema, brainTrendSchema, jobRunKindSchema, jobRunStateLabels, knowledgeRefSchema, pipelinePauseInputSchema,
  pipelinePauseSchema, pipelineStepLabels, type PipelinePauseInput, pipelineBlueprint, pipelineAlertRules, pipelineAlertSchema, pipelineStepSchema,
  type BrainLiveItem, type PipelineAlertRule, type PipelineAlertSeverity, type PipelineStep, type PipelineWait,
} from '@campaign/shared';
import type { JobRun, PipelinePause } from '@prisma/client';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/access.guard';
import { JobsService, queues } from '../jobs/jobs.service';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { scriptQuality } from '../knowledge/ai-routes';
import { activePause } from './pipeline-events';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
/** How long a condition may last before it counts: long enough to skip a transaction in flight or a worker restart. */
const grace = 15 * minute;
const moneyRules: PipelineAlertRule[] = ['double_charge', 'charge_without_bundle', 'bundle_without_charge', 'balance_mismatch'];
const uuid = new ZodBody(z.uuid());
const liveQuery = new ZodBody(z.object({ brand: z.uuid().optional() }));
const sampleQuery = new ZodBody(z.object({ brand: z.uuid().optional(), step: jobRunKindSchema, offset: z.coerce.number().int().min(0).max(10_000).default(0) }));

type Finding = { rule: PipelineAlertRule; subject: string; brandId?: string; ideaId?: string; jobRunId?: string; step?: PipelineStep; detail?: string };
type QueueStats = { ready: number; active: number; oldest_ready: Date | null; last_completed: Date | null };

/** What the item is waiting for, more precise than the state's own label; who it waits on is shown beside it. */
const liveLabels: Partial<Record<JobRun['state'], string>> = {
  queued: 'Đang chạy', waiting_user: 'Chờ câu chuyện thật', waiting_credit: 'Chờ nạp credit', needs_review: 'Trượt kiểm tra',
};

const waitOf = (state: JobRun['state']): PipelineWait =>
  state === 'needs_review' ? 'staff' : state === 'waiting_user' || state === 'waiting_credit' ? 'owner' : 'system';

/**
 * Where a job sits on the map. The script job does double duty: once its own draft is saved, gathering the bundle,
 * waiting for credit and the re-check at that point belong to the bundle step.
 */
const stepOf = (run: Pick<JobRun, 'kind' | 'state'>, hasArtifact: boolean): PipelineStep =>
  run.kind === 'script_write' && (hasArtifact || run.state === 'waiting_credit') ? 'bundle' : run.kind;

/**
 * Watches the pipeline: a sweeper turns rules into alerts every minute, and the live view counts the open work at each
 * step of the map. Reads only the app's own tables and pg-boss's job table, never pg-boss's archive.
 */
@Injectable()
export class PipelineMonitorService {
  constructor(
    private readonly database: Database, private readonly audit: AuditService, private readonly knowledge: KnowledgeService,
    private readonly jobs: JobsService, @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Active pauses, labelled the way staff named them. */
  async pauses() {
    const rows = await this.database.pipelinePause.findMany({ where: { resumedAt: null }, orderBy: { pausedAt: 'asc' } });
    const ids = rows.flatMap((row) => [row.pausedById, ...(row.scope === 'brand' && row.value ? [row.value] : [])]);
    const [users, brands] = await Promise.all([
      this.database.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.database.brand.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    ]);
    const name = new Map([...users, ...brands].map((row) => [row.id, row.name]));
    return rows.map((row) => pipelinePauseSchema.parse({
      id: row.id, scope: row.scope, value: row.value, reason: row.reason, pausedAt: row.pausedAt.toISOString(),
      pausedByName: name.get(row.pausedById) ?? null, label: this.pauseLabel(row, name),
    }));
  }

  private pauseLabel(row: Pick<PipelinePause, 'scope' | 'value'>, names: Map<string, string>) {
    if (row.scope === 'all') return 'Cả hệ thống';
    if (row.scope === 'step') return pipelineStepLabels[pipelineStepSchema.parse(row.value)];
    return names.get(row.value ?? '') ?? 'Một thương hiệu';
  }

  async pause(input: PipelinePauseInput, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const value = input.scope === 'all' ? null : input.value;
      if (input.scope === 'brand' && !await tx.brand.findUnique({ where: { id: input.value }, select: { id: true } })) throw notFound();
      if (await tx.pipelinePause.findFirst({ where: { resumedAt: null, scope: input.scope, value } })) {
        throw new ApiError(409, 'ALREADY_PAUSED', 'Phạm vi này đang tạm dừng rồi.');
      }
      const pause = await tx.pipelinePause.create({ data: { scope: input.scope, value, reason: input.reason, pausedById: actorId } });
      await this.audit.record(tx, { entity: 'pipeline_pause', entityId: pause.id, to: 'paused', actorId, reason: input.reason });
      return { id: pause.id };
    });
  }

  /** Lifting a pause queues at once every step it was holding that no other pause still holds. */
  async resume(id: string, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const lifted = await tx.pipelinePause.updateMany({ where: { id, resumedAt: null }, data: { resumedAt: new Date(), resumedById: actorId } });
      if (!lifted.count) throw notFound();
      await this.audit.record(tx, { entity: 'pipeline_pause', entityId: id, from: 'paused', to: 'resumed', actorId, reason: 'Chạy lại' });
      const waiting = await tx.jobRun.findMany({ where: { state: 'queued' }, select: { id: true, brandId: true, kind: true, state: true, artifact: { select: { id: true } } } });
      let queued = 0;
      for (const run of waiting) {
        if (await activePause(tx, run.brandId, stepOf(run, Boolean(run.artifact)))) continue;
        await this.jobs.send(tx, queues.videoWorkflow, { jobRunId: run.id });
        queued += 1;
      }
      return { id, queued };
    });
  }

  /**
   * The blueprint with what it points at today: the knowledge versions each step reads (for one brand, the ones its
   * jobs would resolve; otherwise every published version), and 30 days of check outcomes and branch counts.
   */
  async design(brandId?: string) {
    const db = this.database;
    const since = new Date(Date.now() - 30 * day);
    const brand = brandId ? await db.brand.findUnique({ where: { id: brandId }, select: { name: true } }) : null;
    if (brandId && !brand) throw notFound();
    const week = new Date(Date.now() - 7 * day);
    const [published, resolved, attempts, moves, events, judged, quality] = await Promise.all([
      db.knowledgeItem.findMany({ where: { status: 'published' }, select: { id: true, title: true, level: true, version: true, key: true, kind: true }, orderBy: [{ key: 'asc' }] }),
      brandId ? this.knowledge.resolveFor(db, brandId, videoStream) : null,
      db.jobAttempt.groupBy({ by: ['kind', 'outcome', 'rule'], where: { finishedAt: { gte: since }, ...(brandId ? { brandId } : {}) }, _count: { _all: true } }),
      db.pipelineEvent.groupBy({ by: ['step', 'fromState', 'toState'], where: { event: 'state_changed', occurredAt: { gte: since }, ...(brandId ? { brandId } : {}) }, _count: { _all: true } }),
      db.pipelineEvent.groupBy({ by: ['step', 'event'], where: { event: { not: 'state_changed' }, occurredAt: { gte: since }, ...(brandId ? { brandId } : {}) }, _count: { _all: true } }),
      // Judge scores are read over seven days (plan 8.4): the rubric and the writer change faster than the 30-day window.
      db.jobAttempt.groupBy({ by: ['kind'], where: { judgeScore: { not: null }, finishedAt: { gte: week }, ...(brandId ? { brandId } : {}) }, _count: { judgeScore: true }, _avg: { judgeScore: true } }),
      scriptQuality(db, brandId ?? null),
    ]);
    const inUse = resolved ? new Set(resolved.refs.map((ref) => ref.id)) : null;
    const items = published.filter((item) => !inUse || inUse.has(item.id));
    // Which principles a step is given depends on the brand; for all brands together there is no one list to show.
    const suggested = (step: string) => {
      const writing = resolved?.writing;
      const ids = new Set((!writing ? [] : step === 'script_write' ? [...writing.principles, ...writing.formulas] : step === 'caption_write' ? writing.caption : writing.shoot).map((row) => row.ref.id));
      return published.filter((item) => ids.has(item.id));
    };
    return brainDesignSchema.parse({
      since: since.toISOString(), brandName: brand?.name ?? null, quality,
      deadlines: { storyHours: this.config.VIDEO_MATERIAL_TTL_HOURS, cardHours: this.config.CARD_TTL_HOURS },
      steps: pipelineBlueprint.map((blueprint) => {
        const own = attempts.filter((row) => row.kind === blueprint.step);
        return {
          step: blueprint.step,
          knowledge: blueprint.reads.filter((read) => read.source === 'knowledge').map((read) => ({
            key: read.knowledgeKey ?? null, kind: read.knowledgeKind ?? null,
            items: (read.knowledgeKind === 'principle' ? suggested(blueprint.step)
              : items.filter((item) => (read.knowledgeKey ? item.key === read.knowledgeKey : item.kind === read.knowledgeKind)))
              .map(({ id, title, level, version, key }) => ({ id, title, level, version, key })),
          })),
          runs: own.reduce((sum, row) => sum + row._count._all, 0),
          passed: own.filter((row) => row.outcome === 'passed').reduce((sum, row) => sum + row._count._all, 0),
          judge: (() => {
            const row = judged.find((item) => item.kind === blueprint.step);
            return { scored: row?._count.judgeScore ?? 0, average: row?._avg.judgeScore == null ? null : Math.round(row._avg.judgeScore) };
          })(),
          checks: own.filter((row) => row.outcome !== 'passed').map((row) => ({ rule: row.rule ?? 'error', outcome: row.outcome, count: row._count._all })),
          moves: moves.filter((row) => row.step === blueprint.step && row.toState).map((row) => ({ from: row.fromState ?? 'new', to: row.toState, count: row._count._all })),
          events: events.filter((row) => row.step === blueprint.step).map((row) => ({ event: row.event, count: row._count._all })),
        };
      }),
    });
  }

  /** The attempt at `offset` among a step's attempts, newest first, with what it read and wrote. */
  async sample(step: JobRun['kind'], offset: number, brandId?: string) {
    const where = { kind: step, ...(brandId ? { brandId } : {}) };
    const [total, row] = await Promise.all([
      this.database.jobAttempt.count({ where }),
      this.database.jobAttempt.findFirst({
        where, orderBy: [{ finishedAt: 'desc' }, { attempt: 'desc' }], skip: offset,
        include: { idea: { select: { topic: true } }, brand: { select: { name: true } } },
      }),
    ]);
    let input = row?.contextSnapshot ?? null;
    let output = row?.output ?? null;
    if (row && input === null && row.outcome === 'passed') {
      // Older attempts kept nothing; a passed one's artifact holds the same context and output.
      const artifact = await this.database.generationArtifact.findUnique({ where: { jobRunId: row.jobRunId } });
      if (artifact && artifact.contextHash === row.contextHash) ({ contextSnapshot: input, output } = artifact);
    }
    const shown = input && typeof input === 'object' && !Array.isArray(input) ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'knowledge')) : input;
    return brainSampleSchema.parse({
      total, offset,
      attempt: row && {
        id: row.id, jobRunId: row.jobRunId, attempt: row.attempt, finishedAt: row.finishedAt.toISOString(), outcome: row.outcome, rule: row.rule,
        detail: row.detail, topic: row.idea.topic, brandName: row.brand.name, input: shown, output,
        refs: z.array(knowledgeRefSchema).catch([]).parse(row.knowledgeRefs),
        judge: scriptJudgeSchema.nullable().catch(null).parse(row.judge ?? null),
      },
    });
  }

  private async queueStats(): Promise<QueueStats> {
    const [row] = await this.database.$queryRaw<QueueStats[]>`
      SELECT count(*) FILTER (WHERE state IN ('created','retry') AND start_after <= now())::int AS ready,
             count(*) FILTER (WHERE state = 'active')::int AS active,
             min(start_after) FILTER (WHERE state IN ('created','retry') AND start_after <= now()) AS oldest_ready,
             max(completed_on) FILTER (WHERE state = 'completed') AS last_completed
      FROM pgboss.job WHERE name = ${queues.videoWorkflow}`;
    return row ?? { ready: 0, active: 0, oldest_ready: null, last_completed: null };
  }

  private async maintainedAt() {
    const [row] = await this.database.$queryRaw<{ maintained_on: Date | null }[]>`SELECT maintained_on FROM pgboss.version LIMIT 1`;
    return row?.maintained_on ?? null;
  }

  /** Every rule as one query; each returns the subjects that break it right now. */
  async findings(now = new Date()): Promise<Finding[]> {
    const db = this.database;
    const before = (ms: number) => new Date(now.getTime() - ms);
    const found: Finding[] = [];

    // Money first: each of these should always return nothing.
    const doubles = await db.$queryRaw<{ brand_id: string; idea_id: string; n: number }[]>`
      SELECT r.brand_id, r.idea_id, count(*)::int AS n FROM credit_ledger l JOIN job_runs r ON r.id = l.job_id
      WHERE l.type = 'charge' GROUP BY r.brand_id, r.idea_id HAVING count(*) > 1`;
    for (const row of doubles) found.push({ rule: 'double_charge', subject: row.idea_id, brandId: row.brand_id, ideaId: row.idea_id, step: 'bundle', detail: `${row.n} lần trừ` });

    const unbundled = await db.$queryRaw<{ brand_id: string; idea_id: string; job_run_id: string; credits: number }[]>`
      SELECT r.brand_id, r.idea_id, r.id AS job_run_id, -l.credits AS credits FROM credit_ledger l JOIN job_runs r ON r.id = l.job_id
      LEFT JOIN plan_items p ON p.idea_id = r.idea_id LEFT JOIN contents c ON c.plan_item_id = p.id
      WHERE l.type = 'charge' AND c.id IS NULL AND l.created_at < ${before(5 * minute)}`;
    for (const row of unbundled) found.push({ rule: 'charge_without_bundle', subject: row.job_run_id, brandId: row.brand_id, ideaId: row.idea_id, jobRunId: row.job_run_id, step: 'bundle', detail: `${row.credits} credit` });

    const uncharged = await db.$queryRaw<{ brand_id: string; idea_id: string; job_run_id: string }[]>`
      SELECT r.brand_id, r.idea_id, r.id AS job_run_id FROM contents c JOIN plan_items p ON p.id = c.plan_item_id
      JOIN job_runs r ON r.idea_id = p.idea_id AND r.kind = 'script_write'
      LEFT JOIN credit_ledger l ON l.job_id = r.id AND l.type = 'charge'
      WHERE l.id IS NULL AND NOT c.is_demo AND c.created_at < ${before(5 * minute)}`;
    for (const row of uncharged) found.push({ rule: 'bundle_without_charge', subject: row.job_run_id, brandId: row.brand_id, ideaId: row.idea_id, jobRunId: row.job_run_id, step: 'bundle' });

    // The ledger is ordered the way new entries read it (credit-balance.ts): the latest balance must equal the sum.
    const drift = await db.$queryRaw<{ brand_id: string; balance: number; total: number }[]>`
      WITH last AS (SELECT DISTINCT ON (account_id) account_id, balance_after FROM credit_ledger ORDER BY account_id, created_at DESC),
           sums AS (SELECT account_id, sum(credits)::int AS total FROM credit_ledger GROUP BY account_id)
      SELECT last.account_id AS brand_id, last.balance_after AS balance, sums.total FROM last JOIN sums USING (account_id)
      WHERE last.balance_after <> sums.total OR last.balance_after < 0`;
    for (const row of drift) found.push({ rule: 'balance_mismatch', subject: row.brand_id, brandId: row.brand_id, detail: `sổ ghi ${row.balance}, tổng các dòng ${row.total}` });

    // The line itself.
    const queue = await this.queueStats();
    if (queue.oldest_ready && queue.oldest_ready < before(grace) && (!queue.last_completed || queue.last_completed < before(grace))) {
      found.push({ rule: 'queue_stalled', subject: 'video_workflow', detail: `${queue.ready} việc chờ, không việc nào xong trong 15 phút` });
    }
    const maintained = await this.maintainedAt();
    if (maintained && maintained < before(grace)) found.push({ rule: 'queue_maintenance_stale', subject: 'pgboss' });

    const lost = await db.$queryRaw<Pick<JobRun, 'id' | 'brandId' | 'ideaId' | 'kind' | 'state'>[]>`
      SELECT r.id, r.brand_id AS "brandId", r.idea_id AS "ideaId", r.kind, r.state FROM job_runs r
      WHERE r.state = 'queued' AND r.state_entered_at < ${before(grace)}
        AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = ${queues.videoWorkflow} AND j.data->>'jobRunId' = r.id::text
                        AND j.state IN ('created','retry','active'))`;
    for (const run of lost) found.push({ rule: 'job_lost', subject: run.id, brandId: run.brandId, ideaId: run.ideaId, jobRunId: run.id, step: run.kind });

    const open = await db.jobRun.findMany({
      where: { state: { in: ['queued', 'waiting_user', 'waiting_credit', 'needs_review'] } },
      select: { id: true, brandId: true, ideaId: true, kind: true, state: true, stateEnteredAt: true, waitUntil: true, artifact: { select: { id: true } } },
    });
    const errors = await db.jobAttempt.groupBy({
      by: ['jobRunId'], where: { outcome: 'error', jobRunId: { in: open.filter((run) => run.state === 'queued').map((run) => run.id) } }, _count: { _all: true },
    });
    const errorCount = new Map(errors.map((row) => [row.jobRunId, row._count._all]));
    for (const run of open) {
      const subject = { subject: run.id, brandId: run.brandId, ideaId: run.ideaId, jobRunId: run.id, step: stepOf(run, Boolean(run.artifact)) };
      const waiting = run.state === 'waiting_user' || run.state === 'waiting_credit';
      if (waiting && run.waitUntil && run.waitUntil < before(grace)) found.push({ ...subject, rule: 'overdue_wait' });
      else if (run.state === 'waiting_user' && run.waitUntil && run.waitUntil > now && run.waitUntil.getTime() - now.getTime() < day) found.push({ ...subject, rule: 'story_expiring' });
      if (run.state === 'waiting_credit' && run.stateEnteredAt < before(day) && !(run.waitUntil && run.waitUntil < before(grace))) found.push({ ...subject, rule: 'credit_waiting' });
      if (run.state === 'needs_review' && run.stateEnteredAt < before(day)) found.push({ ...subject, rule: 'review_backlog' });
      if ((errorCount.get(run.id) ?? 0) >= 3) found.push({ ...subject, rule: 'repeated_errors', detail: `${errorCount.get(run.id)} lần lỗi` });
    }

    const plans = await db.planItem.findMany({
      where: { status: 'review', idea: { jobs: { some: { kind: 'plan_draft', state: 'committed', stateEnteredAt: { lt: before(2 * day) } } } } },
      select: { brandId: true, ideaId: true, idea: { select: { jobs: { where: { kind: 'plan_draft' }, select: { id: true } } } } },
    });
    for (const plan of plans) {
      if (!plan.ideaId) continue;
      found.push({ rule: 'plan_waiting', subject: plan.ideaId, brandId: plan.brandId, ideaId: plan.ideaId, jobRunId: plan.idea?.jobs[0]?.id, step: 'plan_approval' });
    }

    // Brakes: a pause nobody lifted, and knowledge whose release made the steps that read it fail more often.
    const longPauses = await db.pipelinePause.findMany({ where: { resumedAt: null, pausedAt: { lt: before(day) } } });
    if (longPauses.length) {
      const brands = new Map((await db.brand.findMany({ where: { id: { in: longPauses.flatMap((row) => (row.scope === 'brand' && row.value ? [row.value] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]));
      for (const row of longPauses) {
        found.push({ rule: 'pause_long', subject: row.id, ...(row.scope === 'brand' && row.value ? { brandId: row.value } : {}),
          ...(row.scope === 'step' ? { step: pipelineStepSchema.parse(row.value) } : {}), detail: this.pauseLabel(row, brands) });
      }
    }
    const releases = await db.knowledgeItem.findMany({ where: { status: 'published', version: { gt: 1 }, publishedAt: { gte: before(7 * day) } } });
    const older = await db.knowledgeItem.findMany({
      where: { OR: releases.map(({ scope, key, version }) => ({ scope, key, version: { lt: version } })) }, orderBy: { version: 'desc' }, select: { id: true, scope: true, key: true },
    });
    const previousOf = (item: { scope: string; key: string }) => older.find((row) => row.scope === item.scope && row.key === item.key)?.id ?? null;
    const releaseStats = await this.knowledge.releasesStats(releases.flatMap((item) => (item.publishedAt ? [{ id: item.id, previousId: previousOf(item), publishedAt: item.publishedAt }] : [])));
    for (const item of releases) {
      const stats = releaseStats.get(item.id);
      if (!stats) continue;
      const rate = (part: { runs: number; failed: number }) => (part.runs ? part.failed / part.runs : 0);
      if (stats.after.runs >= 10 && rate(stats.after) - rate(stats.before) >= 0.1) {
        found.push({ rule: 'release_regression', subject: item.id, detail: `${item.title} v${item.version}: trượt ${Math.round(rate(stats.after) * 100)}% (trước ${Math.round(rate(stats.before) * 100)}%)` });
      }
    }
    return found;
  }

  /** One pass: open what is new, refresh what is still true, resolve what cleared. Runs every minute from the worker. */
  async sweep(now = new Date()) {
    const started = Date.now();
    const found = await this.findings(now);
    const keyOf = (finding: Finding) => `${finding.rule}:${finding.subject}`;
    await this.database.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pipeline_sweep'))`;
      const live = await tx.pipelineAlert.findMany({ where: { state: { not: 'resolved' } }, select: { id: true, dedupKey: true } });
      const byKey = new Map(live.map((alert) => [alert.dedupKey, alert.id]));
      const seen = new Set<string>();
      for (const finding of found) {
        const key = keyOf(finding);
        if (seen.has(key)) continue;
        seen.add(key);
        const existing = byKey.get(key);
        if (existing) {
          await tx.pipelineAlert.update({ where: { id: existing }, data: { lastSeenAt: now, detail: finding.detail ?? null } });
        } else {
          await tx.pipelineAlert.create({
            data: {
              rule: finding.rule, severity: pipelineAlertRules[finding.rule].severity, dedupKey: key, brandId: finding.brandId ?? null,
              ideaId: finding.ideaId ?? null, jobRunId: finding.jobRunId ?? null, step: finding.step ?? null, detail: finding.detail ?? null,
              firstSeenAt: now, lastSeenAt: now,
            },
          });
        }
      }
      const cleared = live.filter((alert) => !seen.has(alert.dedupKey)).map((alert) => alert.id);
      if (cleared.length) await tx.pipelineAlert.updateMany({ where: { id: { in: cleared } }, data: { state: 'resolved', resolvedAt: now } });
      await tx.pipelineSweep.create({ data: { ranAt: now, durationMs: Date.now() - started, findings: seen.size } });
      await tx.pipelineSweep.deleteMany({ where: { ranAt: { lt: new Date(now.getTime() - 7 * day) } } });
    });
    return { findings: found.length };
  }

  async acknowledge(id: string, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const alert = await tx.pipelineAlert.findUnique({ where: { id } });
      if (!alert) throw notFound();
      if (alert.state !== 'open') throw new ApiError(409, 'INVALID_STATE', 'Cảnh báo này đã được nhận hoặc đã hết.');
      await tx.pipelineAlert.update({ where: { id }, data: { state: 'acknowledged', acknowledgedAt: new Date(), acknowledgedById: actorId } });
      await this.audit.record(tx, { entity: 'pipeline_alert', entityId: id, from: 'open', to: 'acknowledged', actorId, reason: pipelineAlertRules[alert.rule as PipelineAlertRule]?.title ?? alert.rule });
      return { id, state: 'acknowledged' as const };
    });
  }

  private async alerts(brandId?: string) {
    const rows = await this.database.pipelineAlert.findMany({
      where: { state: { not: 'resolved' }, ...(brandId ? { brandId } : {}) }, orderBy: [{ firstSeenAt: 'asc' }], take: 200,
    });
    const [brands, ideas, people] = await Promise.all([
      this.database.brand.findMany({ where: { id: { in: rows.flatMap((row) => (row.brandId ? [row.brandId] : [])) } }, select: { id: true, name: true } }),
      this.database.contentIdea.findMany({ where: { id: { in: rows.flatMap((row) => (row.ideaId ? [row.ideaId] : [])) } }, select: { id: true, topic: true } }),
      this.database.user.findMany({ where: { id: { in: rows.flatMap((row) => (row.acknowledgedById ? [row.acknowledgedById] : [])) } }, select: { id: true, name: true } }),
    ]);
    const brandName = new Map(brands.map((row) => [row.id, row.name]));
    const topic = new Map(ideas.map((row) => [row.id, row.topic]));
    const person = new Map(people.map((row) => [row.id, row.name]));
    const rank = (row: (typeof rows)[number]) => (row.severity === 'critical' ? 0 : 2) + (row.state === 'open' ? 0 : 1);
    return rows.sort((a, b) => rank(a) - rank(b)).map((row) => {
      const rule = pipelineAlertRules[row.rule as PipelineAlertRule];
      return pipelineAlertSchema.parse({
        id: row.id, rule: row.rule, severity: row.severity, state: row.state, title: rule.title, action: rule.action, detail: row.detail,
        step: pipelineStepSchema.safeParse(row.step).data ?? null, brandId: row.brandId, brandName: row.brandId ? brandName.get(row.brandId) ?? null : null,
        ideaId: row.ideaId, topic: row.ideaId ? topic.get(row.ideaId) ?? null : null, jobRunId: row.jobRunId,
        firstSeenAt: row.firstSeenAt.toISOString(), lastSeenAt: row.lastSeenAt.toISOString(), acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
        acknowledgedByName: row.acknowledgedById ? person.get(row.acknowledgedById) ?? null : null,
      });
    });
  }

  /** The map in "running" mode: open work per step, who it waits on, the oldest item, and the alerts on it. */
  /** Two weeks day by day for the trend lines, and the share of bundles approved without changes in 7 days. */
  async trend(brandId?: string) {
    const db = this.database;
    if (brandId && !await db.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
    const brand = brandId ?? null;
    const rows = await db.$queryRaw<{ day: string; started: number; runs: number; passed: number; delivered: number }[]>`
      WITH days AS (
        SELECT to_char(d, 'YYYY-MM-DD') AS day FROM generate_series(
          (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 13, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') d
      ),
      started AS (
        SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, count(*)::int AS n FROM job_runs
        WHERE kind = 'plan_draft' AND created_at > now() - interval '15 days' AND (${brand}::uuid IS NULL OR brand_id = ${brand}::uuid) GROUP BY 1
      ),
      attempts AS (
        SELECT to_char(finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, count(*)::int AS runs,
          count(*) FILTER (WHERE outcome = 'passed')::int AS passed FROM job_attempts
        WHERE finished_at > now() - interval '15 days' AND (${brand}::uuid IS NULL OR brand_id = ${brand}::uuid) GROUP BY 1
      ),
      delivered AS (
        SELECT to_char(c.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, count(*)::int AS n FROM contents c
        JOIN plan_items p ON p.id = c.plan_item_id
        WHERE p.idea_id IS NOT NULL AND c.created_at > now() - interval '15 days' AND (${brand}::uuid IS NULL OR c.brand_id = ${brand}::uuid) GROUP BY 1
      )
      SELECT days.day, coalesce(started.n, 0) AS started, coalesce(attempts.runs, 0) AS runs, coalesce(attempts.passed, 0) AS passed,
        coalesce(delivered.n, 0) AS delivered
      FROM days LEFT JOIN started USING (day) LEFT JOIN attempts USING (day) LEFT JOIN delivered USING (day) ORDER BY days.day`;
    const recent = { createdAt: { gte: new Date(Date.now() - 7 * day) }, status: { in: ['approved', 'posted'] }, planItem: { ideaId: { not: null } }, ...(brandId ? { brandId } : {}) };
    const [approved, clean] = await Promise.all([
      db.content.count({ where: recent }),
      db.content.count({ where: { ...recent, revisionCount: 0 } }),
    ]);
    return brainTrendSchema.parse({ days: rows, approvals: { approved, clean } });
  }

  async live(brandId?: string) {
    const db = this.database;
    const now = new Date();
    const since = new Date(now.getTime() - 30 * day);
    if (brandId && !await db.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
    const brandScope = brandId ? { brandId } : {};
    const [runs, plans, bundles, alerts, brands, queue, maintainedAt, lastSweep, delivered, approved, cancelled, staleDrafts] = await Promise.all([
      db.jobRun.findMany({
        where: { ...brandScope, state: { in: ['queued', 'waiting_user', 'waiting_credit', 'needs_review'] } },
        select: {
          id: true, kind: true, state: true, stateEnteredAt: true, waitUntil: true, ideaId: true, brandId: true,
          artifact: { select: { id: true } }, idea: { select: { topic: true } }, brand: { select: { name: true } },
        },
      }),
      db.planItem.findMany({
        where: { ...brandScope, status: 'review', idea: { jobs: { some: { kind: 'plan_draft', state: 'committed' } } } },
        select: { ideaId: true, brandId: true, brand: { select: { name: true } }, idea: { select: { topic: true, jobs: { where: { kind: 'plan_draft' }, select: { id: true, stateEnteredAt: true } } } } },
      }),
      db.content.findMany({
        where: { ...brandScope, status: 'review', planItem: { ideaId: { not: null } } },
        select: { createdAt: true, brandId: true, brand: { select: { name: true } }, planItem: { select: { idea: { select: { id: true, topic: true, jobs: { where: { kind: 'script_write' }, select: { id: true } } } } } } },
      }),
      this.alerts(brandId),
      db.brand.findMany({ where: { contentIdeas: { some: {} } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.queueStats(),
      this.maintainedAt(),
      db.pipelineSweep.findFirst({ orderBy: { ranAt: 'desc' }, select: { ranAt: true } }),
      db.content.count({ where: { ...brandScope, createdAt: { gte: since }, planItem: { ideaId: { not: null } } } }),
      db.content.count({ where: { ...brandScope, status: { in: ['approved', 'posted'] }, createdAt: { gte: since }, planItem: { ideaId: { not: null } } } }),
      db.jobRun.count({ where: { ...brandScope, state: 'cancelled_no_charge', stateEnteredAt: { gte: since } } }),
      db.knowledgeItem.count({ where: { status: 'draft', updatedAt: { lt: new Date(now.getTime() - 7 * day) } } }),
    ]);

    const severityFor = new Map<string, PipelineAlertSeverity>();
    for (const alert of alerts) {
      if (alert.state === 'resolved') continue;
      for (const key of [alert.jobRunId, alert.ideaId]) {
        if (key && severityFor.get(key) !== 'critical') severityFor.set(key, alert.severity);
      }
    }
    const items: (BrainLiveItem & { step: PipelineStep })[] = [];
    for (const run of runs) {
      const step = stepOf(run, Boolean(run.artifact));
      items.push({
        step, ideaId: run.ideaId, jobRunId: run.id, topic: run.idea.topic, brandId: run.brandId, brandName: run.brand.name, wait: waitOf(run.state),
        label: step === 'bundle' && run.state === 'queued' ? 'Đang gom bộ' : liveLabels[run.state] ?? jobRunStateLabels[run.state],
        enteredAt: run.stateEnteredAt.toISOString(), dueAt: run.waitUntil?.toISOString() ?? null,
        alert: severityFor.get(run.id) ?? null,
      });
    }
    for (const plan of plans) {
      const job = plan.idea?.jobs[0];
      if (!plan.ideaId || !job || !plan.idea) continue;
      items.push({
        step: 'plan_approval', ideaId: plan.ideaId, jobRunId: job.id, topic: plan.idea.topic, brandId: plan.brandId, brandName: plan.brand.name,
        wait: 'owner', label: 'Chờ duyệt kế hoạch', enteredAt: job.stateEnteredAt.toISOString(), dueAt: null, alert: severityFor.get(plan.ideaId) ?? null,
      });
    }
    for (const bundle of bundles) {
      const idea = bundle.planItem.idea;
      if (!idea) continue;
      items.push({
        step: 'bundle_approval', ideaId: idea.id, jobRunId: idea.jobs[0]?.id ?? null, topic: idea.topic, brandId: bundle.brandId, brandName: bundle.brand.name,
        wait: 'owner', label: 'Chờ duyệt bộ nội dung', enteredAt: bundle.createdAt.toISOString(), dueAt: null, alert: severityFor.get(idea.id) ?? null,
      });
    }

    const nodes = pipelineStepSchema.options.map((step) => {
      const here = items.filter((item) => item.step === step).sort((a, b) => a.enteredAt.localeCompare(b.enteredAt));
      const stepAlerts = alerts.filter((alert) => alert.step === step && alert.state === 'open');
      return {
        step, open: here.length,
        byWait: { system: here.filter((item) => item.wait === 'system').length, owner: here.filter((item) => item.wait === 'owner').length, staff: here.filter((item) => item.wait === 'staff').length },
        oldestAt: here[0]?.enteredAt ?? null,
        alerts: { critical: stepAlerts.filter((alert) => alert.severity === 'critical').length, warning: stepAlerts.filter((alert) => alert.severity === 'warning').length },
        // The schema drops the step each item carried for grouping.
        items: here.slice(0, 50),
      };
    });

    return brainLiveSchema.parse({
      at: now.toISOString(), brands,
      health: {
        queue: { ready: queue.ready, active: queue.active, oldestReadyAt: queue.oldest_ready?.toISOString() ?? null, lastCompletedAt: queue.last_completed?.toISOString() ?? null },
        maintainedAt: maintainedAt?.toISOString() ?? null,
        sweep: { lastRunAt: lastSweep?.ranAt.toISOString() ?? null, stale: !lastSweep || lastSweep.ranAt.getTime() < now.getTime() - 5 * minute },
        money: { violations: (await this.alerts()).filter((alert) => moneyRules.includes(alert.rule)).length },
      },
      nodes, done: { delivered, approved, cancelled }, alerts, knowledge: { staleDrafts }, pauses: await this.pauses(),
    });
  }
}

@Controller('admin')
export class PipelineMonitorController {
  constructor(private readonly monitor: PipelineMonitorService) {}

  @Roles('ops', 'admin')
  @Get('brain/live')
  live(@Query(liveQuery) query: { brand?: string }) {
    return this.monitor.live(query.brand);
  }

  @Roles('ops', 'admin')
  @Get('brain/trend')
  trend(@Query(liveQuery) query: { brand?: string }) {
    return this.monitor.trend(query.brand);
  }

  @Roles('ops', 'admin')
  @Get('brain/design')
  design(@Query(liveQuery) query: { brand?: string }) {
    return this.monitor.design(query.brand);
  }

  @Roles('ops', 'admin')
  @Post('pauses')
  pause(@Body(new ZodBody(pipelinePauseInputSchema)) body: PipelinePauseInput, @Req() request: AuthenticatedRequest) {
    return this.monitor.pause(body, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('pauses/:id/resume')
  @HttpCode(200)
  resume(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.monitor.resume(id, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Get('brain/sample')
  sample(@Query(sampleQuery) query: { brand?: string; step: JobRun['kind']; offset: number }) {
    return this.monitor.sample(query.step, query.offset, query.brand);
  }

  @Roles('ops', 'admin')
  @Post('alerts/:id/acknowledge')
  @HttpCode(200)
  acknowledge(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.monitor.acknowledge(id, request.session.user.id);
  }
}

