import {
  canTransition, type JobAttemptOutcome, type JobRunState, type KnowledgeRef, type PipelineActor, type PipelineEventKind, type PipelineStep, type ScriptJudge, type Writer,
} from '@campaign/shared';
import type { GenerationJobKind, JobRun, Prisma } from '@prisma/client';
import type { ModelUsage } from '../knowledge/model-client';

type RunRef = Pick<JobRun, 'id' | 'brandId' | 'ideaId' | 'kind'>;
export type Actor = { actor: PipelineActor; actorId?: string };
const system: Actor = { actor: 'system' };

/** Writes one event of a post. Called inside the transaction that made the change, so the log and the data never disagree. */
export function recordEvent(tx: Prisma.TransactionClient, input: {
  brandId: string; ideaId: string; step: PipelineStep; event: PipelineEventKind; run?: RunRef; from?: JobRunState | null;
  to?: JobRunState | null; by?: Actor; detail?: Prisma.InputJsonObject;
}) {
  const by = input.by ?? system;
  return tx.pipelineEvent.create({
    data: {
      brandId: input.brandId, ideaId: input.ideaId, jobRunId: input.run?.id ?? null, kind: input.run?.kind ?? null,
      step: input.step, event: input.event, fromState: input.from ?? null, toState: input.to ?? null,
      actor: by.actor, actorId: by.actorId ?? null, detail: input.detail ?? {},
    },
  });
}

/** A job is born queued; this is the first line of its history. */
export function recordCreated(tx: Prisma.TransactionClient, run: RunRef, by?: Actor) {
  return recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: run.kind, event: 'state_changed', run, from: null, to: 'queued', by });
}

/**
 * The only way a job changes state. It refuses a move the pipeline does not allow, applies it only if the job is still
 * in the state the caller read (and matches `when`), stamps the time it entered the new state and logs the move.
 * Returns false when the job had moved on meanwhile, so callers that race (an expiring card) can tell.
 */
export async function transition(tx: Prisma.TransactionClient, run: RunRef & Pick<JobRun, 'state'>, to: JobRunState, options: {
  by?: Actor; reason?: string; detail?: Prisma.InputJsonObject; data?: Prisma.JobRunUpdateManyMutationInput; when?: Prisma.JobRunWhereInput;
  /** Where the move shows on the map when it is not the job's own step, e.g. the script job waiting at the bundle gate. */
  step?: PipelineStep;
} = {}) {
  if (!canTransition(run.state, to)) throw new Error(`Không được chuyển việc ${run.kind} từ ${run.state} sang ${to}.`);
  const moved = await tx.jobRun.updateMany({
    where: { ...options.when, id: run.id, state: run.state },
    data: { ...options.data, state: to, stateEnteredAt: new Date() },
  });
  if (!moved.count) return false;
  await recordEvent(tx, {
    brandId: run.brandId, ideaId: run.ideaId, step: options.step ?? run.kind, event: 'state_changed', run, from: run.state, to, by: options.by,
    detail: { ...(options.reason ? { reason: options.reason } : {}), ...options.detail },
  });
  return true;
}

/** One execution of a step, kept after pg-boss forgets the job. */
export async function recordAttempt(tx: Prisma.TransactionClient, run: RunRef & Pick<JobRun, 'promptVersion'>, input: {
  startedAt: Date; outcome: JobAttemptOutcome; rule?: string; detail?: string; contextHash?: string; knowledgeRefs?: KnowledgeRef[];
  contextSnapshot?: Prisma.InputJsonValue; output?: Prisma.InputJsonValue;
  /** Who wrote it, and for the model what the call cost (also when its answer could not be used). */
  writer?: Writer; usage?: ModelUsage;
  /** For `mcp`: the outside app and the model it said it ran (plan 9.9). */
  app?: { name: string; model: string | null };
  /** The judge's marks of a passed script (plan 8.4, 5c). */
  judge?: ScriptJudge | null;
}) {
  const { attemptCount } = await tx.jobRun.update({ where: { id: run.id }, data: { attemptCount: { increment: 1 } }, select: { attemptCount: true } });
  return tx.jobAttempt.create({
    data: {
      jobRunId: run.id, brandId: run.brandId, ideaId: run.ideaId, kind: run.kind as GenerationJobKind, attempt: attemptCount,
      startedAt: input.startedAt, outcome: input.outcome, rule: input.rule ?? null, detail: input.detail?.slice(0, 2000) ?? null,
      contextHash: input.contextHash ?? null, promptVersion: run.promptVersion,
      knowledgeRefs: (input.knowledgeRefs ?? []) as Prisma.InputJsonArray,
      contextSnapshot: input.contextSnapshot, output: input.output,
      writer: input.writer ?? (input.usage ? 'model' : 'template'),
      ...(input.usage ? {
        model: input.usage.model, inputTokens: input.usage.inputTokens, outputTokens: input.usage.outputTokens,
        cacheReadTokens: input.usage.cacheReadTokens, cacheWriteTokens: input.usage.cacheWriteTokens,
        costMicroUsd: input.usage.costMicroUsd, latencyMs: input.usage.latencyMs,
      } : {}),
      ...(input.app ? { executorApp: input.app.name, model: input.app.model } : {}),
      ...(input.judge ? { judgeScore: input.judge.score, judge: input.judge as Prisma.InputJsonObject } : {}),
    },
  });
}

/**
 * The pause that holds a step of a brand right now, if any: all of the pipeline, that step, or that brand. Steps are
 * named as on the map, so the script job gathering its bundle is held by a pause of `bundle`.
 */
export function activePause(db: Prisma.TransactionClient, brandId: string, step: PipelineStep) {
  return db.pipelinePause.findFirst({
    where: { resumedAt: null, OR: [{ scope: 'all' }, { scope: 'step', value: step }, { scope: 'brand', value: brandId }] },
    orderBy: { pausedAt: 'asc' },
  });
}
