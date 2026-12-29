import { withCallScope } from '../knowledge/call-scope';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  appTaskWaitDays, itemKindSchema, knowledgeSlots, maxAutoRewrites, maxModelCallsPerPost, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema, type CardKind, type PipelineStep, type VideoEditSpec, type VideoPlan, type VideoScript,
} from '@campaign/shared';
import type { Content, ContentVersion, GenerationJobKind, GenerationJobState, JobAttempt, JobRun, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { sendWeekCard } from './week-card';
import { createAssistantCard, planCardDays } from './assistant-cards';
import { lockBrand, nextCreditEntry } from './credit-balance';
import { activePause, recordAttempt, recordCreated, recordEvent, transition, type Actor } from './pipeline-events';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { revisionKindsOf } from '../knowledge/learning-signals';
import { underHealthRule } from '../knowledge/health-claims';
import { bannedPhraseIn, bannedReason } from '../knowledge/text-rules';
import { remainingModelAllowance } from '../knowledge/model-allowance';
import { AllowanceError, ModelWriteError } from '../knowledge/model-client';
import { judgeNotes, ScriptJudgeService } from '../knowledge/script-judge';
import { previousText, VideoWriter } from '../knowledge/video-writer';
import { SettingsService } from '../settings/settings.service';
import { checkVideoOutput, hasContactOrPrice, knowledgeRefsFor, questionFor, runVideoStep, VideoGenerator, type Revision, type StepWriter, type VideoContext, type VideoKnowledge } from './video-generation';
import { weekStartOf } from './week';

const hour = 3_600_000;
/** A queued step with no job in pg-boss for this long is stuck. */
const stuckAfter = 10 * 60_000;
/** How long a script that scored low waits for an outside app to write it better before it is delivered as it is. */
const appRewriteWait = 30 * 60_000;
/** States in which a post is still under way or waiting; `stopPost` ends them all. */
const openStates: GenerationJobState[] = ['queued', 'waiting_user', 'waiting_credit', 'waiting_allowance', 'needs_review'];
/** Open states that end at `waitUntil`. */
const waitingStates: GenerationJobState[] = openStates.filter((state) => state !== 'queued');
/** Where the move shows on the map: a script job waiting for credit stands at the bundle. */
const stepAt = (run: Pick<JobRun, 'state'>) => (run.state === 'waiting_credit' ? { step: 'bundle' as const } : {});

type Why = { rule: string; detail?: string };
/** Checks whose finding the owner can do something about; anything else is the team's own trouble and is not explained. */
const ownerRules = ['hard_rule', 'fact_match', 'story'];
/** Why a post stopped, for its owner. */
const stopText = ({ rule, detail }: Why) => ownerRules.includes(rule)
  ? `Đội đã viết nhưng bài chưa đạt kiểm tra trước khi gửi bạn. ${detail ?? ''} Bạn bổ sung hoặc sửa thông tin ở Hồ sơ rồi bấm "Thử lại", hay bỏ bài này để chọn ý khác. Chưa trừ credit.`.replace(/ {2,}/g, ' ')
  : 'Đội gặp trục trặc nên chưa làm xong bài này. Bạn bấm "Thử lại" để đội làm lại, hay bỏ bài này để chọn ý khác. Chưa trừ credit.';
const revisionStopText = ({ rule }: Why) => ownerRules.includes(rule)
  ? 'Đội đã thử sửa nhưng bản mới chưa khớp với hồ sơ hoặc quy định quảng cáo, nên vẫn giữ bản cũ. Nếu bạn muốn thêm giá, địa chỉ hay thông tin mới, bạn cập nhật ở Hồ sơ rồi gửi lại yêu cầu nhé.'
  : 'Đội gặp trục trặc nên chưa sửa được bài lần này và vẫn giữ bản cũ. Bạn gửi lại yêu cầu sau ít phút nhé.';
const dayMonth = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

/** An outside app's answer to a held step (plan 9.9): the context its brief came from, what it wrote, and who it says it is. */
export type AppAnswer = { context: VideoContext; data: unknown; app: { name: string; model: string | null } };

/** True when a rewrite came back word for word as the version the owner already has. */
const unchanged = (now: Content, script: VideoScript, caption: string, hashtags: string[], editSpec: VideoEditSpec) => {
  const lines = (value: VideoScript) => value.beats.map((beat) => beat.line);
  const shots = (value: VideoEditSpec) => value.shots.map((shot) => shot.description);
  const before = [lines(videoScriptSchema.parse(now.script)), now.caption, now.hashtags, shots(videoEditSpecSchema.parse(now.editSpec))];
  return JSON.stringify(before) === JSON.stringify([lines(script), caption, hashtags, shots(editSpec)]);
};

@Injectable()
export class VideoWorkflow {
  private readonly logger = new Logger(VideoWorkflow.name);

  constructor(
    private readonly database: Database,
    private readonly jobs: JobsService,
    private readonly generator: VideoGenerator,
    private readonly audit: AuditService,
    private readonly knowledge: KnowledgeService,
    private readonly writer: VideoWriter,
    private readonly judge: ScriptJudgeService,
    private readonly settings: SettingsService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private async dispatch(tx: Prisma.TransactionClient, jobRunId: string) {
    if (!await this.jobs.send(tx, queues.videoWorkflow, { jobRunId })) throw new Error('Không thể xếp lịch làm nội dung.');
  }

  async enqueue(tx: Prisma.TransactionClient, brandId: string, ideaId: string, kind: GenerationJobKind, parentRunId?: string, by?: Actor) {
    const existing = await tx.jobRun.findUnique({ where: { ideaId_kind: { ideaId, kind } } });
    if (existing) return existing;
    const run = await tx.jobRun.create({
      data: { brandId, ideaId, kind, parentRunId, promptVersion: `demo/${kind}@1`, playbookVersion: 'fnb-story@1' },
    });
    await recordCreated(tx, run, by);
    await this.dispatch(tx, run.id);
    return run;
  }

  async run(jobRunId: string) {
    const target = await this.database.jobRun.findUnique({
      where: { id: jobRunId }, select: { id: true, brandId: true, ideaId: true, kind: true, state: true, artifact: { select: { id: true } } },
    });
    if (!target) return;
    if (target.state === 'queued' && await this.held(target)) return;
    const startedAt = new Date();
    try {
      await this.execute(jobRunId, target.brandId, startedAt);
    } catch (error) {
      if (!await this.settleError(jobRunId, target.brandId, error, startedAt).catch(() => false)) throw error;
    }
  }

  /**
   * What an error leaves behind; false when pg-boss should try again. Out of allowance is known beforehand to fail every
   * time, so the step waits for more at once. A script that only failed its optional second try is delivered as it was.
   */
  private async settleError(jobRunId: string, brandId: string, error: unknown, startedAt: Date) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const run = await tx.jobRun.findUnique({ where: { id: jobRunId } });
      if (run?.state !== 'queued') return false;
      const outOfAllowance = error instanceof AllowanceError;
      if (!outOfAllowance) {
        const usage = error instanceof ModelWriteError ? error.usage : undefined;
        await recordAttempt(tx, run, { startedAt, outcome: 'error', detail: error instanceof Error ? error.message : String(error), ...(usage ? { usage } : {}) });
      }
      const kept = await this.lowScored(tx, run);
      if (kept) {
        await this.commitKept(tx, run, kept);
        return true;
      }
      if (!outOfAllowance) return false;
      const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
      // One message however many posts of the brand run out at once.
      const told = await tx.jobRun.count({ where: { brandId, state: 'waiting_allowance' } });
      await transition(tx, run, 'waiting_allowance', { data: { waitUntil }, reason: 'Thương hiệu hết hạn mức của gói' });
      if (!told) await this.message(tx, brandId, `Gói của bạn đã hết hạn mức làm bài nên bài «${await this.topicOf(tx, run)}» đang tạm chờ. Chưa trừ credit. Khi gói có thêm hạn mức, đội tự làm tiếp; đến ${dayMonth.format(waitUntil).replace('-', '/')} vẫn chưa có thì đội dừng bài.`);
      return true;
    });
  }

  private async topicOf(tx: Prisma.TransactionClient, run: Pick<JobRun, 'ideaId'>) {
    return (await tx.contentIdea.findUniqueOrThrow({ where: { id: run.ideaId }, select: { topic: true } })).topic;
  }

  /** The last time a person pushed this post forward; the ceilings on what the team does by itself count from here. */
  private async lastPush(tx: Prisma.TransactionClient, ideaId: string) {
    const push = await tx.pipelineEvent.findFirst({
      where: { ideaId, event: { in: ['plan_approved', 'revision_requested', 'owner_retried', 'staff_retried'] } }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true },
    });
    return push?.occurredAt ?? new Date(0);
  }

  /** Whether this post has used up its model calls since a person last pushed it. */
  private async outOfCalls(ideaId: string) {
    // From the log, because a rewrite deletes the caption and brief jobs whose calls still count.
    const runs = await this.database.pipelineEvent.findMany({ where: { ideaId, jobRunId: { not: null } }, distinct: ['jobRunId'], select: { jobRunId: true } });
    const used = await this.database.aiCall.count({ where: { jobRunId: { in: runs.map((run) => run.jobRunId!) }, createdAt: { gte: await this.lastPush(this.database, ideaId) } } });
    return used >= maxModelCallsPerPost;
  }

  /** The script of this round that passed every check but scored low, kept while it is written once more. */
  private lowScored(tx: Prisma.TransactionClient, run: JobRun) {
    return run.kind === 'script_write'
      ? tx.jobAttempt.findFirst({ where: { jobRunId: run.id, outcome: 'passed', rule: 'judge', finishedAt: { gte: run.stateEnteredAt } }, orderBy: { attempt: 'desc' } })
      : null;
  }

  private async commitKept(tx: Prisma.TransactionClient, run: JobRun, kept: JobAttempt) {
    await tx.jobRun.update({ where: { id: run.id }, data: { knowledgeRefs: kept.knowledgeRefs as Prisma.InputJsonArray } });
    await this.commit(tx, run, { output: videoScriptSchema.parse(kept.output), snapshot: kept.contextSnapshot as Prisma.InputJsonObject, contextHash: kept.contextHash! });
  }

  /**
   * The team is done trying by itself: the owner is told why and gets a card to try again or drop the post. A change to a
   * delivered post ends instead with the version the owner already has. Nothing is charged either way.
   */
  private async stop(tx: Prisma.TransactionClient, run: JobRun, why: Why, step?: PipelineStep) {
    if (await this.pendingVersion(tx, run)) {
      const script = run.kind === 'script_write' ? run : await tx.jobRun.findUniqueOrThrow({ where: { id: run.parentRunId! } });
      await this.stopRevision(tx, script, { rule: why.rule }, revisionStopText(why));
      return;
    }
    const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
    await transition(tx, run, 'needs_review', { data: { waitUntil }, detail: { rule: why.rule }, ...(step ? { step } : {}) });
    await this.stoppedCard(tx, run, why, waitUntil);
    if (run.kind === 'plan_draft') {
      const { weekDraftId } = await tx.contentIdea.findUniqueOrThrow({ where: { id: run.ideaId }, select: { weekDraftId: true } });
      if (weekDraftId) await this.offerAutoApproval(tx, await sendWeekCard(tx, weekDraftId, this.config.CARD_TTL_HOURS));
    }
  }

  private async stoppedCards(tx: Prisma.TransactionClient, run: Pick<JobRun, 'brandId' | 'ideaId'>) {
    const ids = (await tx.jobRun.findMany({ where: { brandId: run.brandId, ideaId: run.ideaId }, select: { id: true } })).map((row) => row.id);
    const cards = await tx.actionCard.findMany({ where: { brandId: run.brandId, kind: 'post_stopped', state: 'pending' }, select: { id: true, payload: true } });
    return cards.filter((card) => ids.includes((card.payload as { workflowRunId?: string }).workflowRunId ?? '')).map((card) => card.id);
  }

  /** One card for a post, also when its caption and its brief both stop. */
  private async stoppedCard(tx: Prisma.TransactionClient, run: JobRun, why: Why, waitUntil: Date) {
    if ((await this.stoppedCards(tx, run)).length) return;
    const topic = await this.topicOf(tx, run);
    await createAssistantCard(tx, run.brandId, 'post_stopped', {
      title: 'Bài đang dừng, chờ bạn chọn', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
      body: { topic: topic.slice(0, 300), text: stopText(why) },
    }, `Bài «${topic}» đang dừng, đội chưa trừ credit. Bạn xem lý do và chọn cách làm tiếp trong thẻ này nhé.`, waitUntil);
  }

  /** Writes a script again from the brand's data as it is now, with a new caption and brief. */
  private async rewriteScript(tx: Prisma.TransactionClient, script: JobRun, by: Actor | undefined, reason: string, step?: PipelineStep) {
    await this.discardDrafts(tx, script, by, reason);
    if (script.state !== 'queued') await transition(tx, script, 'queued', { data: { waitUntil: null }, by, reason, ...(step ? { step } : {}) });
    await this.dispatch(tx, script.id);
  }

  /**
   * A queued step whose pg-boss job is gone: it failed every retry, or was lost. One that has not failed lately is queued
   * once more, because whatever broke may be long over; otherwise the post stops and its owner is told.
   */
  async settleStuck(jobRunId: string) {
    const target = await this.database.jobRun.findUnique({ where: { id: jobRunId }, select: { brandId: true } });
    if (!target) return;
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, target.brandId);
      const run = await tx.jobRun.findUnique({ where: { id: jobRunId } });
      if (run?.state !== 'queued') return;
      const [job] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pgboss.job WHERE name = ${queues.videoWorkflow} AND data->>'jobRunId' = ${run.id} AND state IN ('created','retry','active')`;
      if (job.n) return;
      const [requeued, failed] = await Promise.all([
        tx.pipelineEvent.count({ where: { jobRunId: run.id, event: 'requeued', occurredAt: { gte: run.stateEnteredAt } } }),
        // An outside app giving up is no fault of ours: the step still waits for another one.
        tx.jobAttempt.findFirst({ where: { jobRunId: run.id, outcome: 'error', writer: { not: 'mcp' }, finishedAt: { gte: run.stateEnteredAt } }, orderBy: { attempt: 'desc' } }),
      ]);
      if (!requeued && (!failed || failed.finishedAt.getTime() < Date.now() - hour)) {
        await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: run.kind, event: 'requeued', run });
        await this.dispatch(tx, run.id);
        return;
      }
      const detail = failed?.detail ?? 'Việc bị mất khỏi hàng đợi hai lần.';
      await tx.jobRun.update({ where: { id: run.id }, data: { checkResults: [...this.checksOf(run), { status: 'failed', rule: 'error', detail }] as Prisma.InputJsonArray } });
      await this.stop(tx, run, { rule: 'error', detail });
    });
  }

  /** Every minute: no post may stand still without its owner knowing. */
  async rescueStuck() {
    const lost = await this.database.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM job_runs r WHERE r.state = 'queued' AND r.state_entered_at < ${new Date(Date.now() - stuckAfter)}
        AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = ${queues.videoWorkflow} AND j.data->>'jobRunId' = r.id::text AND j.state IN ('created','retry','active'))`;
    for (const { id } of lost) await this.settle(id, () => this.settleStuck(id));
    // Posts that stopped before stopping came with a card and a deadline.
    const silent = await this.database.jobRun.findMany({ where: { state: 'needs_review', waitUntil: null }, select: { id: true, brandId: true } });
    for (const { id, brandId } of silent) {
      await this.settle(id, () => this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const run = await tx.jobRun.findUnique({ where: { id } });
        if (run?.state !== 'needs_review' || run.waitUntil) return;
        const last = this.checksOf(run).at(-1) as { status?: string; rule?: string; detail?: string } | undefined;
        const why = last?.status === 'failed' && last.rule ? { rule: last.rule, detail: last.detail } : { rule: 'fact_match', detail: 'Thông tin trong hồ sơ đã đổi trong lúc làm bài.' };
        if (await this.pendingVersion(tx, run)) { await this.stop(tx, run, why); return; }
        const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
        await tx.jobRun.update({ where: { id }, data: { waitUntil } });
        await this.stoppedCard(tx, run, why, waitUntil);
      }));
    }
  }

  /** One post that cannot be settled must not keep the others waiting; the next minute tries it again. */
  private async settle(jobRunId: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      this.logger.error(`Không xử lý được việc ${jobRunId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Steps out of allowance go on once the brand can pay for them again, whoever granted it more and however. */
  async resumeAllowance() {
    const waiting = await this.database.jobRun.findMany({ where: { state: 'waiting_allowance' }, select: { id: true, brandId: true, ideaId: true, kind: true } });
    const told = new Set<string>();
    for (const { id, brandId, ideaId, kind } of waiting) {
      await this.settle(id, async () => await this.canPay(brandId, ideaId, kind) && this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const run = await tx.jobRun.findUnique({ where: { id } });
        if (run?.state !== 'waiting_allowance' || !await transition(tx, run, 'queued', { data: { waitUntil: null }, reason: 'Đã có thêm hạn mức' })) return;
        await this.dispatch(tx, id);
        if (!told.has(brandId)) await this.message(tx, brandId, 'Gói của bạn đã có thêm hạn mức, đội làm tiếp bài đang chờ nhé.');
        told.add(brandId);
      }));
    }
  }

  /** False only while the step would still be refused: its model is paid from an allowance that is used up. */
  private async canPay(brandId: string, ideaId: string, kind: GenerationJobKind) {
    const revising = await this.pendingVersion(this.database, { brandId, ideaId });
    const route = await this.writer.routeFor(kind, revising ? { revision: {} as Revision } : {}, brandId);
    if (route?.executor !== 'api') return true;
    if (await this.database.brandProviderKey.count({ where: { brandId, provider: route.provider, revokedAt: null } })) return true;
    return await remainingModelAllowance(this.database, brandId) > 0;
  }

  private checksOf(run: JobRun) {
    return Array.isArray(run.checkResults) ? run.checkResults : [];
  }

  /**
   * A paused step is not run: it stays queued, nothing is charged, and it is tried again in 5 minutes. The first time a
   * pause holds a job it is written to the job's timeline; resuming queues it at once.
   */
  private async held(run: Pick<JobRun, 'id' | 'brandId' | 'ideaId' | 'kind'> & { artifact: { id: string } | null }) {
    const step: PipelineStep = run.kind === 'script_write' && run.artifact ? 'bundle' : run.kind;
    return this.database.$transaction(async (tx) => {
      const pause = await activePause(tx, run.brandId, step);
      if (!pause) return false;
      const last = await tx.pipelineEvent.findFirst({ where: { jobRunId: run.id }, orderBy: { occurredAt: 'desc' }, select: { event: true, detail: true } });
      const sameHold = last?.event === 'paused' && (last.detail as { pauseId?: string } | null)?.pauseId === pause.id;
      if (!sameHold) await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step, event: 'paused', run, detail: { pauseId: pause.id, scope: pause.scope } });
      if (!await this.jobs.send(tx, queues.videoWorkflow, { jobRunId: run.id }, new Date(Date.now() + 5 * 60_000))) throw new Error('Không thể xếp lịch làm nội dung.');
      return true;
    });
  }

  /**
   * Runs one queued step in three parts, so no transaction stays open while the writer works: read the job and its
   * context, write (a model call takes seconds), then save, but only if nobody else ran or retried the job meanwhile.
   */
  /** Runs one step; every model call inside it is logged against the job run (`ai_calls.job_run_id`). */
  execute(jobRunId: string, brandId: string, startedAt: Date, answer?: AppAnswer): Promise<'saved' | 'dropped' | 'waiting'> {
    return withCallScope({ jobRunId }, () => this.executeStep(jobRunId, brandId, startedAt, answer));
  }

  private async executeStep(jobRunId: string, brandId: string, startedAt: Date, answer?: AppAnswer): Promise<'saved' | 'dropped' | 'waiting'> {
    const prepared = await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const run = await tx.jobRun.findUniqueOrThrow({ where: { id: jobRunId }, include: { artifact: true } });
      if (run.state !== 'queued') return null;
      if (run.kind === 'script_write' && run.artifact) {
        await this.publishBundle(tx, run);
        return null;
      }
      // An outside app answers on the context its brief was built from (plan 9.9).
      return { kind: run.kind, ideaId: run.ideaId, attemptCount: run.attemptCount, context: answer?.context ?? await this.context(tx, run) };
    });
    if (!prepared) return 'dropped';

    const { context } = prepared;
    // A step routed to an outside app waits for it (plan 9.9): look again in 5 minutes, in case the route changed back.
    if (!answer && await this.writer.waitsForApp(prepared.kind, context, brandId)) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const run = await tx.jobRun.findUnique({ where: { id: jobRunId } });
        if (run?.state !== 'queued') return;
        const free = !await tx.executorHold.count({ where: { jobRunId } });
        const kept = free ? await this.lowScored(tx, run) : null;
        if (kept && kept.finishedAt.getTime() < Date.now() - appRewriteWait) {
          await this.commitKept(tx, run, kept);
          return;
        }
        if (free && run.stateEnteredAt.getTime() < Date.now() - appTaskWaitDays * 24 * hour) {
          await this.stop(tx, run, { rule: 'error', detail: `Không app ngoài nào làm việc này sau ${appTaskWaitDays} ngày.` });
          return;
        }
        if (!await this.jobs.send(tx, queues.videoWorkflow, { jobRunId }, new Date(Date.now() + 5 * 60_000))) throw new Error('Không thể xếp lịch làm nội dung.');
      });
      return 'waiting';
    }
    const write: StepWriter = answer ? () => this.writer.fromApp(this.generator, prepared.kind, context, answer.data) : this.writer.forBrand(this.generator, brandId);
    const byModel = !answer && (await this.writer.routeFor(prepared.kind, context, brandId))?.executor === 'api';
    if (byModel && await this.outOfCalls(prepared.ideaId)) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const run = await tx.jobRun.findUniqueOrThrow({ where: { id: jobRunId } });
        if (run.state !== 'queued') return;
        const kept = await this.lowScored(tx, run);
        if (kept) { await this.commitKept(tx, run, kept); return; }
        const detail = `Bài đã dùng hết ${maxModelCallsPerPost} lượt gọi mô hình.`;
        await tx.jobRun.update({ where: { id: run.id }, data: { checkResults: [...this.checksOf(run), { status: 'failed', rule: 'call_limit', detail }] as Prisma.InputJsonArray } });
        await this.stop(tx, run, { rule: 'call_limit', detail });
      });
      return 'saved';
    }
    // An answer the model gave but nobody can read is a failed try like any other: the next one is told what was wrong.
    const step: Awaited<ReturnType<typeof runVideoStep>> = await runVideoStep(write, prepared.kind, context).catch((error: unknown) => {
      if (answer || !(error instanceof ModelWriteError) || !error.usage) throw error;
      return { result: { status: 'failed', rule: 'schema', detail: error.message }, written: { generated: undefined, writer: 'model', usage: error.usage } };
    });
    const { generated, written, result } = step;
    // A passed script is marked by the judge (plan 8.4, 5c), also outside any transaction. One scored below the threshold is
    // written once more with the judge's comments and the better of the two is delivered; a score never stops a post. The
    // template has nothing to improve, and a change the owner asked for is theirs to judge.
    const judged = prepared.kind === 'script_write' && result.status === 'passed' && !await this.outOfCalls(prepared.ideaId)
      ? await this.judge.score(context, result.output as VideoScript, brandId)
      : null;
    const threshold = judged && written && written.writer !== 'template' && !context.revision ? await this.judge.blockBelow(brandId) : null;

    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const run = await tx.jobRun.findUniqueOrThrow({ where: { id: jobRunId } });
      // Another worker saved or retried this step while the writer worked; that result stands and this one is dropped.
      if (run.state !== 'queued' || run.attemptCount !== prepared.attemptCount) return 'dropped';
      if (answer) await tx.executorHold.deleteMany({ where: { jobRunId } });
      const snapshot = context satisfies Prisma.InputJsonObject;
      const contextHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      // A model writer also read its instructions (plan 9c); the run records them with the rest.
      const refs = [...new Map([...knowledgeRefsFor(context, written?.writer), ...(written?.refs ?? [])].map((ref) => [ref.id, ref])).values()];
      const templateRef = written?.writer === 'template' ? refs.find((ref) => ref.key === knowledgeSlots.storyScript || ref.key === knowledgeSlots.openScript) : undefined;
      await tx.jobRun.update({
        where: { id: run.id },
        data: { knowledgeRefs: refs as Prisma.InputJsonArray, ...(templateRef ? { playbookVersion: `${templateRef.key}@v${templateRef.version}` } : written && written.writer !== 'template' ? { playbookVersion: 'free@1' } : {}) },
      });
      const kept = await this.lowScored(tx, run);
      const tryAgain = !kept && judged !== null && threshold !== null && judged.score < threshold;
      const worse = kept && judged && kept.judgeScore !== null && judged.score < kept.judgeScore;
      const outcome = worse ? { status: 'failed' as const, rule: 'judge', detail: `Bản viết lại được ${judged.score}/100, thấp hơn bản trước (${kept.judgeScore}/100), nên giữ bản trước.` }
        : result.status === 'passed' ? { status: 'passed' as const, ...(tryAgain ? { rule: 'judge', detail: judgeNotes(judged) } : {}) }
          : { status: result.status, rule: result.rule, detail: result.detail };
      const { status, ...finding } = outcome;
      const checkResults = [...this.checksOf(run), {
        contextHash, status, ...finding,
        ...(judged ? { judge: judged.score } : {}),
      }] as Prisma.InputJsonArray;
      await recordAttempt(tx, run, {
        startedAt, outcome: status, contextHash, knowledgeRefs: refs, contextSnapshot: snapshot,
        ...(written ? { writer: written.writer, ...(written.usage ? { usage: written.usage } : {}) } : {}),
        ...(answer ? { app: answer.app } : {}),
        judge: judged,
        ...(generated === undefined ? {} : { output: generated as Prisma.InputJsonValue }),
        ...finding,
      });
      await tx.jobRun.update({ where: { id: run.id }, data: { checkResults } });
      if (tryAgain) {
        await this.writeAgain(tx, run, 'judge');
        return 'saved';
      }
      if (kept && (worse || result.status !== 'passed')) {
        await this.commitKept(tx, run, kept);
        return 'saved';
      }

      if (result.status === 'needs_input') {
        await this.askForStory(tx, run, context, result.question);
        return 'saved';
      }
      if (result.status === 'failed') {
        // A writer that reads what was wrong gets more tries; the template would only say the same again.
        const tries = await tx.jobAttempt.count({ where: { jobRunId: run.id, outcome: 'failed', finishedAt: { gte: run.stateEnteredAt } } });
        if (written && written.writer !== 'template' && tries <= maxAutoRewrites) await this.writeAgain(tx, run, result.rule);
        else await this.stop(tx, run, result);
        return 'saved';
      }
      await this.commit(tx, run, { output: result.output, snapshot, contextHash });
      return 'saved';
    });
  }

  /** The step stays queued and runs once more, reading why its last answer was not good enough. */
  private async writeAgain(tx: Prisma.TransactionClient, run: JobRun, rule: string) {
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: run.kind, event: 'auto_rewrite', run, detail: { rule } });
    await this.dispatch(tx, run.id);
  }

  /** Saves what a step wrote and starts what comes after it. */
  private async commit(tx: Prisma.TransactionClient, run: JobRun, { output, snapshot, contextHash }: { output: Prisma.InputJsonObject; snapshot: Prisma.InputJsonObject; contextHash: string }) {
    const artifact = await tx.generationArtifact.create({ data: { jobRunId: run.id, schemaVersion: 1, contextSnapshot: snapshot, contextHash, output } });
    await transition(tx, run, 'committed');
    if (run.kind === 'plan_draft') await this.savePlan(tx, run, videoPlanSchema.parse(artifact.output));
    else if (run.kind === 'script_write') {
      await this.enqueue(tx, run.brandId, run.ideaId, 'caption_write', run.id);
      await this.enqueue(tx, run.brandId, run.ideaId, 'edit_spec_write', run.id);
    } else if (run.parentRunId) {
      const parent = await tx.jobRun.findFirstOrThrow({ where: { id: run.parentRunId, brandId: run.brandId } });
      await this.publishBundle(tx, parent);
    }
  }

  /** The context a step is written from, for an outside app's brief (plan 9.9). */
  contextFor(tx: Prisma.TransactionClient, run: JobRun) {
    return this.context(tx, run);
  }

  private async resolveKnowledge(tx: Prisma.TransactionClient, brandId: string): Promise<VideoKnowledge> {
    return this.knowledge.resolveFor(tx, brandId, videoStream);
  }

  /** Caption and edit spec read the script's snapshot, knowledge included, so all three follow the same versions. */
  private async context(tx: Prisma.TransactionClient, run: JobRun, pinned?: VideoKnowledge): Promise<VideoContext> {
    const { name: brandName, industry } = await tx.brand.findUniqueOrThrow({ where: { id: run.brandId }, select: { name: true, industry: true } });
    if (run.kind === 'caption_write' || run.kind === 'edit_spec_write') {
      const artifact = await tx.generationArtifact.findFirstOrThrow({
        where: { jobRunId: run.parentRunId ?? '', jobRun: { brandId: run.brandId, ideaId: run.ideaId, kind: 'script_write', state: 'committed' } },
      });
      // The script's own second try is no business of the caption or the brief.
      const snapshot = { ...artifact.contextSnapshot as Partial<VideoContext> & Omit<VideoContext, 'knowledge'>, retry: undefined };
      delete snapshot.retry;
      // Snapshots from before 8a have no kind or note.
      const revision = snapshot.revision && await this.revisionOf(tx, run);
      return { ...snapshot, brandName, ...(revision ? { revision } : {}), ...await this.retryOf(tx, run), facts: videoFactsSchema.parse(snapshot.facts), knowledge: underHealthRule(snapshot.knowledge ?? await this.resolveKnowledge(tx, run.brandId), industry), script: videoScriptSchema.parse(artifact.output) };
    }

    const idea = await tx.contentIdea.findFirstOrThrow({ where: { id: run.ideaId, brandId: run.brandId } });
    const [menu, branch, material] = await Promise.all([
      tx.menuItem.findFirstOrThrow({ where: { id: idea.menuItemId, brandId: run.brandId } }),
      idea.branchId ? tx.branch.findFirstOrThrow({ where: { id: idea.branchId, brandId: run.brandId } }) : null,
      run.kind === 'script_write'
        ? tx.brandMaterial.findUnique({ where: { brandId_key: { brandId: run.brandId, key: idea.materialKey } }, select: { id: true, text: true } })
        : null,
    ]);
    const plan = run.kind === 'plan_draft'
      ? { ideaId: idea.id, topic: idea.topic, keyMessage: idea.keyMessage, personaName: idea.personaName, scheduledAt: idea.scheduledAt.toISOString(), channel: 'tiktok', type: 'video' } as const
      // The owner may have moved the post since its plan was written.
      : { ...videoPlanSchema.parse((await tx.generationArtifact.findFirstOrThrow({
        where: { jobRunId: run.parentRunId ?? '', jobRun: { brandId: run.brandId, ideaId: run.ideaId, kind: 'plan_draft' } },
      })).output), scheduledAt: idea.scheduledAt.toISOString() };
    const revision = run.kind === 'script_write' ? await this.revisionOf(tx, run) : null;
    return {
      plan, brandName, material, script: null, ...(revision ? { revision } : {}), ...await this.retryOf(tx, run),
      facts: {
        menuItemId: menu.id, kind: itemKindSchema.parse(menu.kind), dish: menu.name, note: menu.note, priceVnd: menu.priceVnd,
        branchId: branch?.id ?? null, address: branch?.address ?? null,
      },
      knowledge: underHealthRule(pinned ?? await this.resolveKnowledge(tx, run.brandId), industry),
    };
  }

  /** What was wrong with this step's last answer, when it is being written again: by itself, or after a stop. */
  private async retryOf(tx: Prisma.TransactionClient, run: JobRun): Promise<Pick<VideoContext, 'retry'>> {
    if (run.state !== 'queued' || run.kind === 'plan_draft') return {};
    const last = await tx.jobAttempt.findFirst({
      where: { jobRunId: run.id, outcome: { not: 'error' } }, orderBy: { attempt: 'desc' }, select: { outcome: true, rule: true, detail: true, output: true, finishedAt: true },
    });
    // A low score is settled within its own round; a failed check still says what to avoid in the next.
    if (!last?.detail || (last.rule === 'judge' ? last.finishedAt < run.stateEnteredAt : last.outcome !== 'failed')) return {};
    const previous = previousText(run.kind, last.output);
    return { retry: { problem: last.detail, ...(previous ? { previous } : {}) } };
  }

  /** The version of this post being written right now because the owner asked for a change, if any. */
  private pendingVersion(tx: Prisma.TransactionClient, run: Pick<JobRun, 'brandId' | 'ideaId'>) {
    return tx.contentVersion.findFirst({
      where: { brandId: run.brandId, state: 'making', content: { planItem: { ideaId: run.ideaId } } }, include: { content: true },
    });
  }

  /** What a step reads to change a delivered post: the request, the version the owner has, and why this step's last try failed. */
  private async revisionOf(tx: Prisma.TransactionClient, run: JobRun): Promise<Revision | null> {
    const pending = await this.pendingVersion(tx, run);
    if (!pending?.request) return null;
    const script = videoScriptSchema.parse(pending.content.script);
    const brief = videoEditSpecSchema.parse(pending.content.editSpec);
    const last = await tx.jobAttempt.findFirst({ where: { jobRunId: run.id, finishedAt: { gte: pending.createdAt } }, orderBy: { attempt: 'desc' }, select: { outcome: true, detail: true } });
    return {
      request: pending.request, lines: script.beats.map((beat) => beat.line), caption: pending.content.caption,
      hashtags: (pending.content.hashtags as string[]), shots: brief.shots.map((shot) => shot.description),
      ...(script.format ? { format: script.format } : {}), beats: script.beats.map(({ section, seconds }) => ({ section, seconds })),
      frames: brief.shots.map((shot) => ({ beat: shot.beat ?? null, seconds: shot.seconds, onScreen: shot.onScreen })),
      ...(last?.outcome === 'failed' && last.detail ? { problem: last.detail } : {}),
    };
  }

  /**
   * The owner asks for a change on the review card. The delivered version is kept; its script, caption and brief are
   * written again from the request, and the price shown on the card is charged only when the new version is delivered.
   */
  private async requestRevision(tx: Prisma.TransactionClient, run: JobRun, planItemId: string, request: string, credits: number, by: Actor) {
    const content = await tx.content.findUnique({ where: { planItemId } });
    if (!content || content.status !== 'review' || run.state !== 'committed') throw new ApiError(409, 'INVALID_STATE', 'Bài này không còn ở bước chờ duyệt nên chưa sửa được.');
    const { balance } = await nextCreditEntry(tx, run.brandId);
    if (balance < credits) throw new ApiError(409, 'INSUFFICIENT_CREDIT', `Lần sửa này tốn ${credits} credit, bạn còn ${balance}. Bạn nạp thêm rồi gửi lại yêu cầu nhé.`);
    const last = await tx.contentVersion.findFirst({ where: { contentId: content.id }, orderBy: { version: 'desc' }, select: { version: true } });
    // Posts delivered before versions were kept get their first one here, so it is not lost when it is replaced.
    if (!last) await this.keepVersion(tx, content, 1);
    const version = (last?.version ?? 1) + 1;
    await tx.contentVersion.create({
      data: { brandId: run.brandId, contentId: content.id, version, state: 'making', request, requestKinds: revisionKindsOf(request), requestedById: by.actorId, credits },
    });
    await tx.content.update({ where: { id: content.id }, data: { status: 'drafting' } });
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: 'bundle_approval', event: 'revision_requested', run, by, detail: { version, credits } });
    await this.discardDrafts(tx, run, by, 'Chủ thương hiệu yêu cầu sửa nên bản này được viết lại');
    await transition(tx, run, 'queued', { by, step: 'bundle_approval', reason: 'Chủ thương hiệu yêu cầu sửa' });
    await this.dispatch(tx, run.id);
  }

  /**
   * Puts an earlier version back as the one the owner reviews. Nothing is written again, so it costs nothing and counts as
   * no revision; the version that was on top becomes one of the earlier ones. Only while the owner is still deciding.
   */
  async useVersion(tx: Prisma.TransactionClient, brandId: string, contentId: string, version: number, by: Actor) {
    const content = await tx.content.findFirst({ where: { id: contentId, brandId } });
    if (!content) throw notFound('Không tìm thấy bài này.');
    if (content.status !== 'review') throw new ApiError(409, 'INVALID_STATE', 'Chỉ đổi lại được bản khi bài đang chờ bạn duyệt.');
    if (await tx.contentVersion.count({ where: { contentId, state: 'making' } })) throw new ApiError(409, 'INVALID_STATE', 'Đội đang sửa bài này. Bạn đợi bản mới rồi hãy chọn lại nhé.');
    const wanted = await tx.contentVersion.findUnique({ where: { contentId_version: { contentId, version } } });
    if (!wanted || wanted.state !== 'ready') throw notFound('Không tìm thấy bản này.');
    if (wanted.id === content.currentVersionId) throw new ApiError(409, 'INVALID_STATE', 'Đây đang là bản bạn xem.');
    await tx.content.update({
      where: { id: contentId },
      data: {
        caption: wanted.caption, hashtags: wanted.hashtags as Prisma.InputJsonArray, currentVersionId: wanted.id,
        script: wanted.script ?? undefined, editSpec: wanted.editSpec ?? undefined,
      },
    });
    // The card still waiting shows the caption the owner is about to approve.
    for (const card of await tx.actionCard.findMany({ where: { brandId, kind: 'asset_review', state: 'pending' } })) {
      const payload = card.payload as { body?: { contentId?: string } & Record<string, unknown> };
      if (payload.body?.contentId === contentId) await tx.actionCard.update({ where: { id: card.id }, data: { payload: { ...payload, body: { ...payload.body, caption: wanted.caption } } as Prisma.InputJsonObject } });
    }
    await this.audit.record(tx, { entity: 'content', entityId: contentId, from: `bản ${content.currentVersionId ?? '?'}`, to: `bản ${version}`, actorId: by.actorId, reason: `Chủ thương hiệu dùng lại bản ${version}` });
  }

  private keepVersion(tx: Prisma.TransactionClient, content: Content, version: number) {
    return tx.contentVersion.create({
      data: {
        brandId: content.brandId, contentId: content.id, version, state: 'ready', createdAt: content.createdAt, finishedAt: content.createdAt,
        caption: content.caption, hashtags: content.hashtags as Prisma.InputJsonArray,
        ...(content.script ? { script: content.script } : {}), ...(content.editSpec ? { editSpec: content.editSpec } : {}),
      },
    });
  }

  /** Gives up a rewrite: the version the owner already has goes back to them on a new card. Nothing is charged or counted. */
  private async stopRevision(tx: Prisma.TransactionClient, script: JobRun, detail: Prisma.InputJsonObject, text: string, by?: Actor) {
    const pending = await this.pendingVersion(tx, script);
    if (!pending) return;
    await tx.contentVersion.update({ where: { id: pending.id }, data: { state: 'cancelled', finishedAt: new Date() } });
    const content = await tx.content.update({ where: { id: pending.contentId }, data: { status: 'review' } });
    await this.discardDrafts(tx, script, by, 'Dừng lần sửa, giữ bản cũ');
    if (script.state !== 'committed') await transition(tx, script, 'committed', { by, data: { waitUntil: null }, reason: 'Dừng lần sửa, giữ bản cũ', ...stepAt(script) });
    await recordEvent(tx, { brandId: script.brandId, ideaId: script.ideaId, step: script.kind, event: 'revision_stopped', run: script, by, detail: { ...detail, version: pending.version } });
    await this.reviewCard(tx, script, content, `${text} Lần này không tính lượt sửa và không trừ credit.`);
  }

  /** The card that asks the owner to approve a delivered version, with what one more change would cost. */
  private async reviewCard(tx: Prisma.TransactionClient, run: JobRun, content: Content, text: string, context?: string) {
    const { business } = await this.settings.get(tx);
    await createAssistantCard(tx, run.brandId, 'asset_review', {
      title: 'Duyệt bộ nội dung video', workflowRunId: run.id, ...(context ? { context } : {}),
      body: {
        contentId: content.id, caption: content.caption, checks: content.checks as string[],
        revisionsLeft: Math.max(0, business.MAX_REVISIONS - content.revisionCount), revisionCredits: business.VIDEO_REVISION_CREDITS,
      },
    }, text, new Date(Date.now() + this.config.CARD_TTL_HOURS * hour));
  }

  /** The review card of a post still waiting for the owner, sent again because the last one ran out. */
  async resendReview(tx: Prisma.TransactionClient, brandId: string, ideaId: string, content: Content, text: string) {
    const run = await tx.jobRun.findFirst({ where: { brandId, ideaId, kind: 'script_write' } });
    if (run) await this.reviewCard(tx, run, content, text);
    return Boolean(run);
  }

  /** Drops what a script job and the caption and brief written from it produced. Their attempts and events stay. */
  private async discardDrafts(tx: Prisma.TransactionClient, script: JobRun, by: Actor | undefined, reason: string) {
    const children = await tx.jobRun.findMany({ where: { parentRunId: script.id } });
    const ids = children.map((child) => child.id);
    for (const child of children) {
      await recordEvent(tx, { brandId: child.brandId, ideaId: child.ideaId, step: child.kind, event: 'discarded', run: child, from: child.state, by, detail: { reason } });
    }
    await tx.executorHold.deleteMany({ where: { jobRunId: { in: ids } } });
    await tx.generationArtifact.deleteMany({ where: { jobRunId: { in: [...ids, script.id] } } });
    await tx.jobRun.deleteMany({ where: { id: { in: ids } } });
  }

  private async savePlan(tx: Prisma.TransactionClient, run: JobRun, draft: VideoPlan) {
    const idea = await tx.contentIdea.findUniqueOrThrow({ where: { id: run.ideaId } });
    const scheduledAt = new Date(draft.scheduledAt);
    const weekStart = new Date(`${weekStartOf(scheduledAt)}T00:00:00Z`);
    // A brand has one plan per week: later ideas join the existing week as items that wait for their own approval.
    const plan = await tx.plan.upsert({
      where: { brandId_weekStart: { brandId: run.brandId, weekStart } },
      create: { brandId: run.brandId, weekStart, status: 'review', estimateCredits: idea.credits },
      update: { estimateCredits: { increment: idea.credits } },
    });
    if (plan.status === 'draft') await tx.plan.update({ where: { id: plan.id }, data: { status: 'review' } });
    await tx.planItem.create({
      data: { brandId: run.brandId, planId: plan.id, ideaId: draft.ideaId, scheduledAt, type: draft.type, channel: draft.channel, topic: draft.topic, estimateCredits: idea.credits, status: 'review' },
    });
    // A post of a drafted week waits for the week's one card; once that is out, a plan that came late has its own.
    if (idea.weekDraftId && (await tx.weekDraft.findUniqueOrThrow({ where: { id: idea.weekDraftId } })).status === 'planned') {
      await this.offerAutoApproval(tx, await sendWeekCard(tx, idea.weekDraftId, this.config.CARD_TTL_HOURS));
      return;
    }
    const { balance } = await nextCreditEntry(tx, run.brandId);
    // The first video of a brand is introduced as such; later ones, made from "Làm bài mới", by their topic.
    const first = await tx.planItem.count({ where: { brandId: run.brandId, ideaId: { not: null } } }) === 1;
    await this.offerAutoApproval(tx, await createAssistantCard(tx, run.brandId, 'plan_review', {
      title: 'Duyệt kế hoạch video', workflowRunId: run.id,
      body: {
        days: planCardDays({ ...draft, scheduledAt }),
        estimateCredits: idea.credits, balance,
      },
    }, first ? 'Kế hoạch cho video đầu tiên đã sẵn sàng. Bạn duyệt để mình bắt đầu viết nhé.'
      : `Kế hoạch cho video «${draft.topic}» đã sẵn sàng. Bạn duyệt để mình bắt đầu viết nhé.`, new Date(Date.now() + this.config.CARD_TTL_HOURS * hour)));
  }

  /** Brands with "Tự duyệt kế hoạch" on: the card just sent is looked at once more, after this transaction, by `AssistantService.autoApprove`. */
  private async offerAutoApproval(tx: Prisma.TransactionClient, card: { id: string; brandId: string } | null) {
    if (!card) return;
    const { autoApprovePlansAt } = await tx.brand.findUniqueOrThrow({ where: { id: card.brandId }, select: { autoApprovePlansAt: true } });
    if (autoApprovePlansAt) await this.jobs.send(tx, queues.planAutoApprove, { cardId: card.id });
  }

  /** `asked`: the writer's own question, when the format it picked needs something nobody has told. */
  private async askForStory(tx: Prisma.TransactionClient, run: JobRun, context: VideoContext, asked?: string) {
    const [published] = questionFor(context).questions;
    const ask = asked ? { text: asked, hint: 'Bạn trả lời đúng điều có thật. Không cần ghi giá hay địa chỉ. Bấm Bỏ qua sẽ dừng bài này và không trừ credit.' } : published;
    const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
    await transition(tx, run, 'waiting_user', { data: { waitUntil }, detail: { waitUntil: waitUntil.toISOString() } });
    await createAssistantCard(tx, run.brandId, 'question', {
      title: asked ? 'Cho đội biết thêm một điều' : 'Chia sẻ một câu chuyện thật', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
      body: {
        question: ask.text, options: [], long: true, ...(ask.hint ? { hint: ask.hint } : {}),
      },
    }, asked ? `Mình cần bạn cho biết thêm một điều thật để viết bài «${context.plan.topic}». Bạn trả lời trong thẻ này nhé.`
      : 'Mình cần một câu chuyện thật của bạn để viết tiếp. Bạn kể trong thẻ này nhé.', waitUntil);
  }

  /** Posts waiting for the owner, for credit or for allowance stop at their deadline. Nothing was charged, so nothing is refunded. */
  async expireWaits() {
    const due = await this.database.jobRun.findMany({ where: { state: { in: waitingStates }, waitUntil: { lte: new Date() } }, select: { id: true, brandId: true } });
    for (const { id, brandId } of due) {
      await this.settle(id, () => this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        // Gone, or stopped with the rest of its post, by an earlier round of this loop.
        const run = await tx.jobRun.findUnique({ where: { id } });
        if (!run || !waitingStates.includes(run.state) || !run.waitUntil || run.waitUntil > new Date()) return;
        const why = {
          waiting_user: { reason: 'Hết hạn chờ câu chuyện', text: 'Bài video này đã dừng vì chưa nhận được câu chuyện của bạn. Chưa trừ credit.', revision: 'Đội chưa nhận được câu chuyện nên dừng lần sửa và giữ bản cũ.' },
          waiting_credit: { reason: 'Hết hạn chờ nạp credit', text: 'Bộ nội dung video đã hết hạn chờ nạp credit nên mình dừng bài này. Chưa trừ credit.', revision: 'Đã hết hạn chờ nạp credit nên đội dừng lần sửa và giữ bản cũ.' },
          waiting_allowance: { reason: 'Hết hạn chờ thêm hạn mức', text: `Bài «${await this.topicOf(tx, run)}» đã dừng vì gói chưa có thêm hạn mức. Chưa trừ credit.`, revision: 'Gói chưa có thêm hạn mức nên đội dừng lần sửa và giữ bản cũ.' },
          needs_review: { reason: 'Hết hạn chờ chủ thương hiệu chọn', text: `Đội đã bỏ bài «${await this.topicOf(tx, run)}» vì bài dừng lâu mà chưa có lựa chọn của bạn. Chưa trừ credit.`, revision: 'Đội dừng lần sửa và giữ bản cũ.' },
        }[run.state as 'waiting_user' | 'waiting_credit' | 'waiting_allowance' | 'needs_review'];
        if (await this.pendingVersion(tx, run)) {
          const script = run.kind === 'script_write' ? run : await tx.jobRun.findUniqueOrThrow({ where: { id: run.parentRunId! } });
          await this.stopRevision(tx, script, { reason: 'Hết hạn chờ' }, why.revision);
          return;
        }
        await this.dropPost(tx, run, why.reason);
        await this.message(tx, brandId, why.text);
      }));
    }
  }

  /** Ends a post that was never delivered: every step still open stops, uncharged, and it leaves the plan. */
  private async dropPost(tx: Prisma.TransactionClient, { brandId, ideaId }: Pick<JobRun, 'brandId' | 'ideaId'>, reason: string, by?: Actor) {
    await this.stopOpen(tx, brandId, ideaId, reason, by);
    await tx.planItem.updateMany({ where: { ideaId, brandId, status: { notIn: ['posted', 'cancelled'] } }, data: { status: 'cancelled' } });
  }

  private async stopOpen(tx: Prisma.TransactionClient, brandId: string, ideaId: string, reason: string, by?: Actor) {
    const runs = await tx.jobRun.findMany({ where: { brandId, ideaId } });
    for (const run of runs.filter((row) => openStates.includes(row.state))) await transition(tx, run, 'cancelled_no_charge', { by, reason, data: { waitUntil: null }, ...stepAt(run) });
    await tx.executorHold.deleteMany({ where: { jobRunId: { in: runs.map((run) => run.id) } } });
  }

  /**
   * The owner cancelled this post: every step still open stops and nothing more is charged. A rewrite under way is dropped
   * with its drafts; the job that delivered the post stays committed, because that delivery was charged.
   */
  async stopPost(tx: Prisma.TransactionClient, brandId: string, ideaId: string, by: Actor) {
    const reason = 'Chủ thương hiệu huỷ bài';
    const script = await tx.jobRun.findUnique({ where: { ideaId_kind: { ideaId, kind: 'script_write' } } });
    const pending = await this.pendingVersion(tx, { brandId, ideaId });
    if (script && pending) {
      await tx.contentVersion.update({ where: { id: pending.id }, data: { state: 'cancelled', finishedAt: new Date() } });
      await this.discardDrafts(tx, script, by, reason);
      if (script.state !== 'committed') await transition(tx, script, 'committed', { by, reason, data: { waitUntil: null }, step: 'bundle_approval' });
    }
    await this.stopOpen(tx, brandId, ideaId, reason, by);
  }

  /** Every top-up gives waiting bundles another chance, whichever card or screen added the credit. */
  async resumeCredit(tx: Prisma.TransactionClient, brandId: string, by?: Actor) {
    const waiting = await tx.jobRun.findMany({ where: { brandId, state: 'waiting_credit' } });
    for (const run of waiting) {
      if (await transition(tx, run, 'queued', { data: { waitUntil: null }, by, reason: 'Đã nạp thêm credit', step: 'bundle' })) await this.dispatch(tx, run.id);
    }
  }

  /**
   * Staff restart a post that stopped, without waiting for its owner. A script run is rebuilt from scratch together with its caption and
   * edit spec, because those were written from the old script. The failed attempts stay in the audit trail.
   */
  async retry(tx: Prisma.TransactionClient, runId: string, actorId: string) {
    const run = await tx.jobRun.findUnique({ where: { id: runId } });
    if (!run) throw notFound();
    await lockBrand(tx, run.brandId);
    const current = await tx.jobRun.findUniqueOrThrow({ where: { id: runId } });
    if (current.state !== 'needs_review') throw new ApiError(409, 'INVALID_STATE', 'Chỉ chạy lại được bài đang dừng.');
    const by: Actor = { actor: 'staff', actorId };
    // The caption and the brief may both have stopped under one card; it stays while one of them still waits for a choice.
    const others = await tx.jobRun.count({ where: { ideaId: current.ideaId, state: 'needs_review', id: { not: current.id } } });
    if (!others) await tx.actionCard.updateMany({ where: { id: { in: await this.stoppedCards(tx, current) }, state: 'pending' }, data: { state: 'expired' } });
    await recordEvent(tx, { brandId: current.brandId, ideaId: current.ideaId, step: current.kind, event: 'staff_retried', run: current, by });
    if (current.kind === 'script_write') {
      await this.discardDrafts(tx, current, by, 'Kịch bản được viết lại nên bản này không còn dùng');
    }
    await transition(tx, current, 'queued', { data: { waitUntil: null }, by, reason: 'Chạy lại sau khi kiểm tra' });
    await this.audit.record(tx, { entity: 'job_run', entityId: current.id, from: 'needs_review', to: 'queued', actorId, reason: 'Chạy lại sau khi kiểm tra' });
    await this.dispatch(tx, current.id);
    return { id: current.id, state: 'queued' as const };
  }

  /**
   * The owner tries a stopped post again. Only the steps that stopped are done again, unless the profile has changed since
   * the script was written: then the script comes first, or the caption and brief would still follow the old facts.
   */
  private async ownerRetry(tx: Prisma.TransactionClient, run: JobRun, by: Actor) {
    const runs = await tx.jobRun.findMany({ where: { brandId: run.brandId, ideaId: run.ideaId }, include: { artifact: true } });
    const stopped = runs.filter((row) => row.state === 'needs_review');
    if (!stopped.length) return 'Đội đang làm tiếp bài này rồi.';
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: run.kind, event: 'owner_retried', run, by });
    const script = runs.find((row) => row.kind === 'script_write');
    if (script?.state === 'committed' && script.artifact && await this.profileChanged(tx, script, script.artifact.contextSnapshot)) {
      await this.rewriteScript(tx, script, by, 'Hồ sơ đã đổi nên viết lại từ kịch bản');
    } else {
      for (const row of stopped) {
        await transition(tx, row, 'queued', { data: { waitUntil: null }, by, reason: 'Chủ thương hiệu bấm thử lại' });
        await this.dispatch(tx, row.id);
      }
    }
    return 'Đội đang làm lại bài này. Xong sẽ gửi ngay ở đây.';
  }

  private async profileChanged(tx: Prisma.TransactionClient, script: JobRun, snapshot: Prisma.JsonValue) {
    const told = ({ facts, material, knowledge }: Partial<VideoContext>) => JSON.parse(JSON.stringify([
      facts, material, knowledge?.answers ?? [], knowledge?.memory ?? [], knowledge?.voice?.payload ?? null,
    ])) as unknown;
    return !isDeepStrictEqual(told(await this.context(tx, script)), told(snapshot as Partial<VideoContext>));
  }

  /** The owner approved this post's plan: writing starts. Doing it twice changes nothing. */
  async approvePlan(tx: Prisma.TransactionClient, run: JobRun, by: Actor, auto = false) {
    const item = await tx.planItem.findFirstOrThrow({ where: { ideaId: run.ideaId, brandId: run.brandId } });
    // Approval belongs to this idea's item; the week counts as approved once no item is left to review.
    const approved = await tx.planItem.updateMany({ where: { id: item.id, status: 'review' }, data: { status: 'approved' } });
    if (!approved.count) return;
    if (!await tx.planItem.count({ where: { planId: item.planId, status: 'review' } })) {
      await tx.plan.updateMany({ where: { id: item.planId, status: 'review' }, data: { status: 'approved' } });
    }
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, run, by, step: 'plan_approval', event: 'plan_approved', ...(auto ? { detail: { auto } } : {}) });
    await this.enqueue(tx, run.brandId, run.ideaId, 'script_write', run.id, by);
  }

  async act(tx: Prisma.TransactionClient, input: {
    runId: string; brandId: string; kind: CardKind; action: 'primary' | 'secondary'; userId: string; answer?: string;
    /** The change asked for on a review card, and the price that card showed for it. */
    note?: string; revisionCredits?: number;
    /** The plan was approved by "Tự duyệt kế hoạch", not by a press. */
    auto?: boolean;
  }): Promise<string | undefined> {
    const run = await tx.jobRun.findFirst({ where: { id: input.runId, brandId: input.brandId } });
    if (!run) throw notFound();
    const by: Actor = { actor: 'owner', actorId: input.userId };
    // Before the rest: a plan that stopped has no place in the week yet.
    if (input.kind === 'post_stopped') {
      if (input.action === 'primary') return this.ownerRetry(tx, run, by);
      if (!await tx.jobRun.count({ where: { ideaId: run.ideaId, state: 'needs_review' } })) return 'Đội đang làm tiếp bài này rồi. Muốn bỏ bài, bạn huỷ ở mục Kế hoạch nhé.';
      await this.dropPost(tx, run, 'Chủ thương hiệu bỏ bài đang dừng', by);
      return 'Đội đã bỏ bài này, chưa trừ credit. Bạn gõ /new để chọn ý khác nhé.';
    }
    const item = await tx.planItem.findFirstOrThrow({ where: { ideaId: run.ideaId, brandId: run.brandId } });
    const event = { brandId: run.brandId, ideaId: run.ideaId, run, by };

    if (input.kind === 'plan_review' && run.kind === 'plan_draft' && input.action === 'primary') {
      await this.approvePlan(tx, run, by, input.auto);
    } else if (input.kind === 'question' && run.kind === 'script_write') {
      const resume = input.action === 'primary';
      if (!resume && run.state === 'waiting_user' && await this.pendingVersion(tx, run)) {
        await recordEvent(tx, { ...event, step: run.kind, event: 'story_declined' });
        await this.stopRevision(tx, run, { reason: 'Chủ thương hiệu không kể câu chuyện' }, 'Đội dừng lần sửa và giữ bản cũ.', by);
        return 'Được, mình giữ bài như cũ.';
      }
      const settled = run.state === 'waiting_user' && await transition(tx, run, resume ? 'queued' : 'cancelled_no_charge', {
        when: { waitUntil: { gt: new Date() } }, data: { waitUntil: null }, by,
      });
      if (!settled) throw new ApiError(409, 'CARD_EXPIRED', 'Thẻ này đã hết hạn.');
      await recordEvent(tx, { ...event, step: run.kind, event: resume ? 'story_answered' : 'story_declined' });
      if (!resume) {
        await tx.planItem.updateMany({ where: { ideaId: run.ideaId, brandId: run.brandId, status: { notIn: ['posted', 'cancelled'] } }, data: { status: 'cancelled' } });
        return 'Mình đã dừng bài này. Chưa trừ credit.';
      }
      const idea = await tx.contentIdea.findUniqueOrThrow({ where: { id: run.ideaId } });
      const text = input.answer;
      if (!text) throw new ApiError(400, 'INVALID_INPUT', 'Bạn cần nhập câu chuyện.');
      // Checked here, while the owner can still rephrase; a saved story with a price would fail every later run.
      if (hasContactOrPrice(text)) {
        throw new ApiError(400, 'INVALID_INPUT', 'Bạn chỉ cần kể chuyện, không ghi giá, số điện thoại hay địa chỉ. Mình sẽ tự thêm thông tin đúng từ hồ sơ.');
      }
      const banned = bannedPhraseIn(text, (await this.resolveKnowledge(tx, run.brandId)).bannedPhrases);
      if (banned) throw new ApiError(400, 'INVALID_INPUT', `Bạn kể lại giúp mình, tránh cụm «${banned}» vì ${bannedReason(banned)}.`);
      await tx.brandMaterial.upsert({
        where: { brandId_key: { brandId: run.brandId, key: idea.materialKey } },
        create: { brandId: run.brandId, key: idea.materialKey, text, confirmedById: input.userId },
        update: { text, confirmedById: input.userId },
      });
      await this.dispatch(tx, run.id);
      return 'Mình đã ghi lại câu chuyện và sẽ viết tiếp kịch bản.';
    } else if (input.kind === 'asset_review' && input.action === 'primary') {
      const approved = await tx.content.updateMany({ where: { planItemId: item.id, brandId: run.brandId, status: 'review' }, data: { status: 'approved' } });
      if (approved.count) await recordEvent(tx, { ...event, step: 'bundle_approval', event: 'bundle_approved' });
    } else if (input.kind === 'asset_review' && input.action === 'secondary' && run.kind === 'script_write' && input.note) {
      await this.requestRevision(tx, run, item.id, input.note, input.revisionCredits ?? 0, by);
      return 'Đội đã nhận yêu cầu và đang sửa lại bài. Bản mới sẽ được gửi ngay ở đây.';
    }
  }

  private async publishBundle(tx: Prisma.TransactionClient, run: JobRun) {
    const artifacts = await tx.generationArtifact.findMany({
      where: { jobRun: { brandId: run.brandId, OR: [{ id: run.id }, { parentRunId: run.id }] } },
      include: { jobRun: { select: { kind: true } } },
    });
    const scriptArtifact = artifacts.find((row) => row.jobRun.kind === 'script_write');
    const captionArtifact = artifacts.find((row) => row.jobRun.kind === 'caption_write');
    const editArtifact = artifacts.find((row) => row.jobRun.kind === 'edit_spec_write');
    if (!scriptArtifact || !captionArtifact || !editArtifact) return;
    const item = await tx.planItem.findFirstOrThrow({ where: { brandId: run.brandId, ideaId: run.ideaId } });
    const pending = await this.pendingVersion(tx, run);
    if (!pending && await tx.content.findUnique({ where: { planItemId: item.id } })) return;

    const script = videoScriptSchema.parse(scriptArtifact.output);
    // Re-check against current facts but the knowledge the script was written with: publishing a new
    // template meanwhile must not reject a bundle that followed the old one.
    const context = await this.context(tx, run, (scriptArtifact.contextSnapshot as Partial<VideoContext>).knowledge);
    // A script the model wrote is held to the model's checks again (plan 8.3); its passed attempt says who wrote it.
    const wrote = await tx.jobAttempt.findFirst({ where: { jobRunId: scriptArtifact.jobRunId, outcome: 'passed' }, orderBy: { attempt: 'desc' }, select: { writer: true } });
    const current = checkVideoOutput('script_write', script, context, wrote?.writer === 'model' || wrote?.writer === 'mcp' ? wrote.writer : 'template');
    if (current.status !== 'passed') {
      // The profile changed while the post was being made: it is written again from what is true now.
      const rewritten = await tx.pipelineEvent.count({ where: { ideaId: run.ideaId, step: 'bundle', event: 'auto_rewrite', occurredAt: { gte: await this.lastPush(tx, run.ideaId) } } });
      if (rewritten >= maxAutoRewrites) {
        await this.stop(tx, run, current, 'bundle');
        return;
      }
      await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: 'bundle', event: 'auto_rewrite', run, detail: { rule: current.rule } });
      await this.rewriteScript(tx, run, undefined, 'Hồ sơ đổi trong lúc làm nên viết lại', 'bundle');
      await this.message(tx, run.brandId, `Thông tin trong hồ sơ vừa đổi nên đội đang viết lại bài «${await this.topicOf(tx, run)}» cho khớp. Chưa trừ credit.`);
      return;
    }

    const { caption, hashtags } = videoCaptionSchema.parse(captionArtifact.output);
    const editSpec = videoEditSpecSchema.parse(editArtifact.output);
    if (pending && unchanged(pending.content, script, caption, hashtags, editSpec)) {
      await this.stopRevision(tx, run, { reason: 'Bản viết lại giống hệt bản cũ' }, 'Đội chưa sửa được theo yêu cầu này nên giữ bài như cũ. Bạn ghi rõ hơn muốn đổi câu nào, hoặc bổ sung thông tin còn thiếu ở Hồ sơ rồi gửi lại nhé.');
      return;
    }

    // A rewrite costs what its card showed; a new post costs what its plan said.
    const cost = pending ? pending.credits : item.estimateCredits;
    const { balance, createdAt } = await nextCreditEntry(tx, run.brandId);
    if (balance < cost) {
      // The card lives as long as the run waits, so a waiting bundle always has a way to be released.
      const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
      await transition(tx, run, 'waiting_credit', { step: 'bundle', data: { waitUntil }, detail: { need: cost, have: balance } });
      await createAssistantCard(tx, run.brandId, 'budget_raise', {
        title: 'Nạp credit để nhận bộ nội dung', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
        body: { need: cost, have: balance },
      }, 'Bộ nội dung đã qua kiểm tra. Bạn có thể nạp thêm credit để nhận bài.', waitUntil);
      return;
    }

    const checks = ['Đúng thông điệp và chất liệu đã xác nhận', 'Tên, giá và địa chỉ (nếu có) khớp hồ sơ', 'Cảnh quay và thời lượng khớp kịch bản'];
    if (pending) {
      await this.deliverRevision(tx, run, pending, { script, caption, hashtags, editSpec, checks }, { balance, createdAt });
      return;
    }
    const made = await tx.content.create({
      data: { brandId: run.brandId, planItemId: item.id, status: 'review', script, caption, hashtags, editSpec, checks },
    });
    const { id: currentVersionId } = await this.keepVersion(tx, made, 1);
    const content = await tx.content.update({ where: { id: made.id }, data: { currentVersionId } });
    await tx.creditLedger.create({
      data: { accountId: run.brandId, type: 'charge', jobId: run.id, credits: -item.estimateCredits, balanceAfter: balance - item.estimateCredits, createdAt, note: 'Kịch bản, caption và brief quay/dựng' },
    });
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: 'bundle', event: 'credit_charged', run, detail: { credits: item.estimateCredits, contentId: content.id } });
    // Gathered from the last finished caption or edit spec, the script job is already committed; after a top-up it is queued.
    if (run.state !== 'committed') await transition(tx, run, 'committed', { step: 'bundle' });
    await this.reviewCard(tx, run, content, 'Kịch bản, caption và brief quay/dựng đã sẵn sàng trong mục Nội dung.');
  }

  private async deliverRevision(
    tx: Prisma.TransactionClient, run: JobRun, pending: ContentVersion,
    output: { script: VideoScript; caption: string; hashtags: string[]; editSpec: VideoEditSpec; checks: string[] },
    credit: { balance: number; createdAt: Date },
  ) {
    const { checks, ...text } = output;
    await tx.contentVersion.update({ where: { id: pending.id }, data: { ...text, state: 'ready', finishedAt: new Date() } });
    const content = await tx.content.update({
      where: { id: pending.contentId }, data: { ...text, checks, status: 'review', currentVersionId: pending.id, revisionCount: { increment: 1 } },
    });
    if (pending.credits) {
      // The version, not the job, is what was paid for: the job's own charge is the post's first delivery.
      await tx.creditLedger.create({
        data: {
          accountId: run.brandId, type: 'charge', jobId: pending.id, credits: -pending.credits, balanceAfter: credit.balance - pending.credits, createdAt: credit.createdAt,
          note: `Sửa bài theo yêu cầu, lần ${content.revisionCount}`,
        },
      });
      await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: 'bundle', event: 'credit_charged', run, detail: { credits: pending.credits, contentId: content.id, version: pending.version } });
    }
    if (run.state !== 'committed') await transition(tx, run, 'committed', { step: 'bundle' });
    await this.reviewCard(tx, run, content, 'Đội đã sửa bài theo ý bạn. Bạn xem bản mới nhé.', `Bản sửa lần ${content.revisionCount}. Bạn đã yêu cầu: «${pending.request}»`);
  }

  private message(tx: Prisma.TransactionClient, brandId: string, text: string) {
    return tx.chatMessage.create({ data: { brandId, role: 'assistant', text } });
  }
}
