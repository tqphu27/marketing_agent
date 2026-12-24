import { Controller, Get, Injectable, Param, Query } from '@nestjs/common';
import {
  jobCheckSchema, jobQueueFilterSchema, knowledgeRefSchema, jobQueueSchema, jobRunDetailSchema, pipelineTimelineSchema, videoPipelinesSchema,
  type JobQueueFilter, type JobRunState, type PipelineTimelineEntry,
} from '@campaign/shared';
import type { JobRun, Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ZodBody } from '../../core/http';
import { Roles } from '../auth/access.guard';

const uuid = new ZodBody(z.uuid());
const queueQuery = new ZodBody(z.object({ filter: jobQueueFilterSchema.default('attention') }));

/** Posts the team could not finish: the owner has a card, and staff may restart them too. The others wait for their time. */
const attentionStates: JobRunState[] = ['needs_review'];
const waitingStates: JobRunState[] = ['waiting_user', 'waiting_credit', 'waiting_allowance'];
const order = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write'];

function checksOf(run: Pick<JobRun, 'checkResults'>) {
  const rows = Array.isArray(run.checkResults) ? run.checkResults : [];
  return rows.flatMap((row) => {
    const parsed = jobCheckSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

function summary(run: JobRun) {
  const checks = checksOf(run);
  return {
    id: run.id, kind: run.kind, state: run.state, parentRunId: run.parentRunId, attempts: checks.length,
    lastCheck: checks.at(-1) ?? null, waitUntil: run.waitUntil?.toISOString() ?? null, updatedAt: run.updatedAt.toISOString(), stateEnteredAt: run.stateEnteredAt.toISOString(),
  };
}

const chargeOf = (row: { credits: number; createdAt: Date } | null | undefined) =>
  row ? { credits: Math.abs(row.credits), createdAt: row.createdAt.toISOString() } : null;

/** Read-only view of the video pipeline for ops and admins. Restarting a run lives in the assistant module. */
@Injectable()
export class JobInspectorService {
  constructor(private readonly database: Database) {}

  private async charges(runIds: string[]) {
    if (!runIds.length) return new Map<string, { credits: number; createdAt: Date }>();
    const rows = await this.database.creditLedger.findMany({ where: { type: 'charge', jobId: { in: runIds } }, select: { jobId: true, credits: true, createdAt: true } });
    return new Map(rows.map((row) => [row.jobId ?? '', row]));
  }

  async pipelines(brandId: string) {
    if (!await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
    const ideas = await this.database.contentIdea.findMany({
      where: { brandId }, orderBy: { scheduledAt: 'desc' }, take: 50,
      include: { jobs: true, planItem: { select: { status: true, content: { select: { id: true } } } } },
    });
    const charges = await this.charges(ideas.flatMap((idea) => idea.jobs.filter((run) => run.kind === 'script_write').map((run) => run.id)));
    return videoPipelinesSchema.parse({
      data: ideas.map((idea) => {
        const script = idea.jobs.find((run) => run.kind === 'script_write');
        return {
          ideaId: idea.id, topic: idea.topic, keyMessage: idea.keyMessage, personaName: idea.personaName,
          scheduledAt: idea.scheduledAt.toISOString(), credits: idea.credits,
          planItemStatus: idea.planItem?.status ?? null, contentId: idea.planItem?.content?.id ?? null,
          charge: chargeOf(script ? charges.get(script.id) : null),
          runs: [...idea.jobs].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(summary),
        };
      }),
    });
  }

  async queue(filter: JobQueueFilter) {
    const where = (states?: JobRunState[]): Prisma.JobRunWhereInput => (states ? { state: { in: states } } : {});
    const scope = filter === 'attention' ? attentionStates : filter === 'waiting' ? waitingStates : undefined;
    const [rows, attention, waiting, all] = await Promise.all([
      this.database.jobRun.findMany({
        where: where(scope), orderBy: { updatedAt: filter === 'all' ? 'desc' : 'asc' }, take: 100,
        include: { brand: { select: { name: true } }, idea: { select: { topic: true } } },
      }),
      this.database.jobRun.count({ where: where(attentionStates) }),
      this.database.jobRun.count({ where: where(waitingStates) }),
      this.database.jobRun.count(),
    ]);
    return jobQueueSchema.parse({
      data: rows.map((run) => ({ ...summary(run), brandId: run.brandId, brandName: run.brand.name, topic: run.idea.topic })),
      counts: { attention, waiting, all },
    });
  }

  timeline(ideaId: string) {
    return ideaTimeline(this.database, ideaId);
  }

  async detail(id: string) {
    const run = await this.database.jobRun.findUnique({
      where: { id },
      include: { brand: { select: { name: true } }, idea: { select: { topic: true } }, artifact: true, parent: true, children: true },
    });
    if (!run) throw notFound();
    const [charge, events] = await Promise.all([
      run.kind === 'script_write'
        ? this.database.creditLedger.findFirst({ where: { type: 'charge', jobId: run.id }, select: { credits: true, createdAt: true } })
        : null,
      this.database.auditEvent.findMany({ where: { entity: 'job_run', entityId: run.id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
    ]);
    const actors = await this.database.user.findMany({
      where: { id: { in: events.flatMap((event) => (event.actorId ? [event.actorId] : [])) } }, select: { id: true, name: true },
    });
    const names = new Map(actors.map((actor) => [actor.id, actor.name]));
    return jobRunDetailSchema.parse({
      ...summary(run), brandId: run.brandId, brandName: run.brand.name, ideaId: run.ideaId, topic: run.idea.topic,
      promptVersion: run.promptVersion, playbookVersion: run.playbookVersion, inputTokens: run.inputTokens, outputTokens: run.outputTokens,
      createdAt: run.createdAt.toISOString(), checks: checksOf(run),
      artifact: run.artifact ? {
        schemaVersion: run.artifact.schemaVersion, contextHash: run.artifact.contextHash, contextSnapshot: run.artifact.contextSnapshot,
        output: run.artifact.output, createdAt: run.artifact.createdAt.toISOString(),
      } : null,
      parent: run.parent ? summary(run.parent) : null,
      children: [...run.children].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(summary),
      charge: chargeOf(charge),
      events: events.map((event) => ({
        id: event.id, from: event.from, to: event.to, reason: event.reason, at: event.at.toISOString(),
        actorName: event.actorId ? names.get(event.actorId) ?? null : null,
      })),
      canRetry: run.state === 'needs_review',
      knowledge: (Array.isArray(run.knowledgeRefs) ? run.knowledgeRefs : []).flatMap((ref) => {
        const parsed = knowledgeRefSchema.safeParse(ref);
        return parsed.success ? [parsed.data] : [];
      }),
    });
  }
}

/** Keeps the reason, rule or amount of an event as one readable line. */
function describe(detail: Prisma.JsonValue): string | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  const value = detail as Record<string, unknown>;
  const parts = [
    typeof value.reason === 'string' ? value.reason : null,
    typeof value.rule === 'string' ? `luật ${value.rule}` : null,
    typeof value.credits === 'number' ? `${value.credits} credit` : null,
    typeof value.need === 'number' && typeof value.have === 'number' ? `cần ${value.need}, có ${value.have} credit` : null,
    value.backfilled === true ? 'ghi bù từ dữ liệu cũ' : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export async function ideaTimeline(database: Database, ideaId: string) {
  const idea = await database.contentIdea.findUnique({ where: { id: ideaId }, select: { id: true, topic: true, brandId: true, brand: { select: { name: true } } } });
  if (!idea) throw notFound();
  const [events, attempts] = await Promise.all([
    database.pipelineEvent.findMany({ where: { ideaId }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] }),
    database.jobAttempt.findMany({ where: { ideaId }, orderBy: [{ finishedAt: 'asc' }, { attempt: 'asc' }] }),
  ]);
  const people = await database.user.findMany({
    where: { id: { in: events.flatMap((event) => (event.actorId ? [event.actorId] : [])) } }, select: { id: true, name: true },
  });
  const names = new Map(people.map((person) => [person.id, person.name]));
  // Time spent in a state runs until the same job's next state change; the current state has no end yet.
  const left = new Map<bigint, Date>();
  const lastByRun = new Map<string, (typeof events)[number]>();
  for (const event of events) {
    if (event.event !== 'state_changed' || !event.jobRunId) continue;
    const previous = lastByRun.get(event.jobRunId);
    if (previous) left.set(previous.id, event.occurredAt);
    lastByRun.set(event.jobRunId, event);
  }
  const entries: PipelineTimelineEntry[] = [
    ...events.map((event) => {
      const end = left.get(event.id);
      return {
        id: `e${event.id}`, at: event.occurredAt.toISOString(), type: 'event' as const, step: event.step, jobRunId: event.jobRunId, kind: event.kind,
        event: event.event, fromState: event.fromState, toState: event.toState, actor: event.actor,
        actorName: event.actorId ? names.get(event.actorId) ?? null : null, attempt: null, outcome: null, rule: null,
        detail: describe(event.detail), durationMs: end ? end.getTime() - event.occurredAt.getTime() : null,
      };
    }),
    ...attempts.map((attempt) => ({
      id: `a${attempt.id}`, at: attempt.finishedAt.toISOString(), type: 'attempt' as const, step: attempt.kind, jobRunId: attempt.jobRunId,
      kind: attempt.kind, event: null, fromState: null, toState: null, actor: 'system' as const, actorName: null, attempt: attempt.attempt,
      outcome: attempt.outcome, rule: attempt.rule, detail: attempt.detail, // Attempts written back from old data have no start time of their own (started = finished): no duration to show.
      durationMs: attempt.finishedAt > attempt.startedAt ? attempt.finishedAt.getTime() - attempt.startedAt.getTime() : null,
    })),
  ] as PipelineTimelineEntry[];
  // An attempt finishes just before the state change it causes; at equal times it is listed first.
  entries.sort((a, b) => a.at.localeCompare(b.at) || (a.type === b.type ? 0 : a.type === 'attempt' ? -1 : 1));
  return pipelineTimelineSchema.parse({ ideaId: idea.id, topic: idea.topic, brandId: idea.brandId, brandName: idea.brand.name, entries });
}

@Controller('admin')
export class JobInspectorController {
  constructor(private readonly inspector: JobInspectorService) {}

  @Roles('ops', 'admin')
  @Get('brands/:id/video-runs')
  pipelines(@Param('id', uuid) id: string) {
    return this.inspector.pipelines(id);
  }

  @Roles('ops', 'admin')
  @Get('job-runs')
  queue(@Query(queueQuery) query: { filter: JobQueueFilter }) {
    return this.inspector.queue(query.filter);
  }

  @Roles('ops', 'admin')
  @Get('ideas/:id/timeline')
  timeline(@Param('id', uuid) id: string) {
    return this.inspector.timeline(id);
  }

  @Roles('ops', 'admin')
  @Get('job-runs/:id')
  detail(@Param('id', uuid) id: string) {
    return this.inspector.detail(id);
  }
}
