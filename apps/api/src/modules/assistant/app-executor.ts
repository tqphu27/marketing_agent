import { Injectable } from '@nestjs/common';
import { jobRunKindLabels, mcpHoldMinutes, type RoutableAiTask } from '@campaign/shared';
import type { ExecutorHold, GenerationJobKind, Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { ApiError } from '../../core/http';
import { AiRouteService } from '../knowledge/ai-routes';
import { ModelWriteError } from '../knowledge/model-client';
import { VideoWriter } from '../knowledge/video-writer';
import { lockBrand } from './credit-balance';
import { activePause, recordAttempt } from './pipeline-events';
import type { VideoContext } from './video-generation';
import { VideoWorkflow } from './video-workflow';

/** Who works a job from outside: the staff member and their token; taking a job also says what the app is. */
export type AppHolder = { userId: string; tokenId: string };

export const mcpWritingSteps = ['script_write', 'caption_write', 'edit_spec_write'] as const;
const appSteps: readonly GenerationJobKind[] = mcpWritingSteps;
const minute = 60_000;

/**
 * Jobs worked by an outside app over MCP (plan 9.9). A step routed to `mcp` waits in the queue; an app takes it (held
 * for 30 minutes), reads the same brief a model would, and hands in its answer, which goes through the same checks,
 * judge and `transition()` as a model's. A hold that runs out, a malformed answer or a give-up puts the job back in the
 * queue with an `error` attempt. The app never names a brand: the brand is the held job's.
 */
@Injectable()
export class AppExecutor {
  constructor(
    private readonly database: Database,
    private readonly workflow: VideoWorkflow,
    private readonly writer: VideoWriter,
    private readonly routes: AiRouteService,
  ) {}

  /** Holds that ran out go back to the queue, each with an `error` attempt. */
  async releaseExpired() {
    const expired = await this.database.executorHold.findMany({ where: { expiresAt: { lte: new Date() } } });
    for (const hold of expired) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, hold.brandId);
        if (!await tx.executorHold.deleteMany({ where: { id: hold.id } }).then((gone) => gone.count)) return;
        await this.failAttempt(tx, hold, `App ngoài (${hold.app}) giữ việc quá ${mcpHoldMinutes} phút mà chưa nộp.`);
      });
    }
  }

  /** The oldest queued step routed to `mcp` that nobody holds, now held by this app; null when there is none. */
  async take(holder: AppHolder & { app: string; model: string | null }, filter: { brandId?: string; postId?: string } = {}) {
    await this.releaseExpired();
    const routed = await this.database.aiRoute.findMany({ where: { executor: 'mcp', enabled: true }, select: { task: true } });
    const kinds = appSteps.filter((kind) => routed.some((route) => route.task === kind || route.task === 'script_write'));
    if (!kinds.length) return null;
    const held = new Set((await this.database.executorHold.findMany({ select: { jobRunId: true } })).map((row) => row.jobRunId));
    const target = filter.postId ? await this.ideaOf(filter.postId, filter.brandId) : null;
    const runs = await this.database.jobRun.findMany({
      where: { state: 'queued', brandId: filter.brandId ?? target?.brandId, ideaId: target?.id, kind: { in: kinds } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100,
      select: { id: true, brandId: true, kind: true },
    });
    for (const candidate of runs.filter((row) => !held.has(row.id))) {
      // A caption or brief with no route of its own follows the script's while a post is being changed; waitsForApp settles it.
      const route = await this.routes.routeOf(candidate.kind as RoutableAiTask, candidate.brandId) ?? await this.routes.routeOf('script_write', candidate.brandId);
      if (route?.executor !== 'mcp') continue;
      const taken = await this.database.$transaction(async (tx) => {
        await lockBrand(tx, candidate.brandId);
        const run = await tx.jobRun.findUnique({ where: { id: candidate.id }, include: { artifact: { select: { id: true } }, brand: { select: { name: true } } } });
        if (!run || run.state !== 'queued' || (run.kind === 'script_write' && run.artifact)) return null;
        if (await tx.executorHold.findUnique({ where: { jobRunId: run.id } })) return null;
        if (await activePause(tx, run.brandId, run.kind)) return null;
        const context = await this.workflow.contextFor(tx, run);
        if (!await this.writer.waitsForApp(run.kind, context, run.brandId)) return null;
        const hold = await tx.executorHold.create({
          data: {
            jobRunId: run.id, brandId: run.brandId, userId: holder.userId, tokenId: holder.tokenId, app: holder.app, model: holder.model,
            context: context as unknown as Prisma.InputJsonObject, expiresAt: new Date(Date.now() + mcpHoldMinutes * minute),
          },
        });
        return { jobId: run.id, brandId: run.brandId, postId: run.ideaId, step: run.kind, stepName: jobRunKindLabels[run.kind], brand: run.brand.name, expiresAt: hold.expiresAt.toISOString() };
      });
      if (taken) return taken;
    }
    return null;
  }

  async heldBrand(jobId: string, holder: AppHolder) {
    return (await this.own(jobId, holder)).hold.brandId;
  }

  /** What the app reads for a job it holds: the model's instructions and blocks, and the JSON its answer must be. */
  async brief(jobId: string, holder: AppHolder, withInstructions: boolean) {
    const hold = await this.own(jobId, holder);
    const brief = this.writer.brief(hold.kind, hold.context);
    return {
      jobId, brandId: hold.hold.brandId, step: hold.kind, stepName: jobRunKindLabels[hold.kind], expiresAt: hold.hold.expiresAt.toISOString(),
      ...(withInstructions && { instructions: brief.system }), task: brief.prompt, answerSchema: brief.schema,
      ...(withInstructions && { revisions: await this.history(this.database, hold.hold.brandId, hold.ideaId) }),
    };
  }

  async queue(brandId?: string) {
    const runs = await this.database.jobRun.findMany({
      where: { state: 'queued', brandId, kind: { in: [...appSteps] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100,
      select: { id: true, brandId: true, ideaId: true, kind: true, brand: { select: { name: true } }, idea: { select: { topic: true } } },
    });
    const holds = await this.database.executorHold.findMany({ where: { jobRunId: { in: runs.map((run) => run.id) }, expiresAt: { gt: new Date() } }, select: { jobRunId: true } });
    const held = new Set(holds.map((hold) => hold.jobRunId));
    const candidates = await Promise.all(runs.filter((run) => !held.has(run.id)).map(async (run) => {
      const route = await this.routes.routeOf(run.kind as RoutableAiTask, run.brandId) ?? await this.routes.routeOf('script_write', run.brandId);
      return route?.executor === 'mcp' ? { jobId: run.id, brandId: run.brandId, postId: run.ideaId, step: run.kind, brand: run.brand.name, post: run.idea.topic } : null;
    }));
    return candidates.filter((run) => run !== null).slice(0, 60);
  }

  async preview(postId: string, step: (typeof mcpWritingSteps)[number]) {
    const idea = await this.ideaOf(postId);
    return this.database.$transaction(async (tx) => {
      const run = await tx.jobRun.findFirst({
        where: { ideaId: idea.id, brandId: idea.brandId, kind: step }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!run) throw new ApiError(404, 'NOT_FOUND', 'Bài chưa tới bước cần xem brief.');
      const brief = this.writer.brief(run.kind, await this.workflow.contextFor(tx, run));
      return { brandId: run.brandId, postId: idea.id, step, instructions: brief.system, task: brief.prompt, answerSchema: brief.schema, revisions: await this.history(tx, idea.brandId, idea.id) };
    });
  }

  private async ideaOf(id: string, brandId?: string) {
    const post = await this.database.planItem.findFirst({ where: { brandId, OR: [{ id }, { content: { id } }] }, select: { ideaId: true, brandId: true } });
    const idea = post?.ideaId ? { id: post.ideaId, brandId: post.brandId }
      : await this.database.contentIdea.findFirst({ where: { id, brandId }, select: { id: true, brandId: true } });
    if (!idea) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bài này.');
    return idea;
  }

  private history(db: Prisma.TransactionClient, brandId: string, ideaId: string) {
    return db.contentVersion.findMany({
      where: { brandId, content: { planItem: { brandId, ideaId } } }, orderBy: { version: 'desc' }, take: 60,
      select: { version: true, state: true, request: true, script: true, caption: true, editSpec: true },
    });
  }

  /**
   * The app's answer, checked like a model's. Returns how it went: `passed` and the job moved on, or why it stopped.
   * An answer of the wrong shape puts the job back in the queue.
   */
  async answer(jobId: string, holder: AppHolder, data: unknown) {
    const hold = await this.own(jobId, holder);
    const startedAt = hold.hold.heldAt;
    try {
      const saved = await this.workflow.execute(jobId, hold.hold.brandId, startedAt, { context: hold.context, data, app: { name: hold.hold.app, model: hold.hold.model } });
      if (saved === 'dropped') {
        await this.database.executorHold.deleteMany({ where: { id: hold.hold.id } });
        return { outcome: 'dropped' as const, detail: 'Việc này đã được làm hoặc thử lại ở chỗ khác; câu trả lời không được dùng.' };
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, hold.hold.brandId);
        if (!await tx.executorHold.deleteMany({ where: { id: hold.hold.id } }).then((gone) => gone.count)) return;
        await this.failAttempt(tx, hold.hold, `Câu trả lời của app ngoài không dùng được: ${detail}`);
      });
      if (error instanceof ModelWriteError) return { outcome: 'rejected' as const, detail: `${detail} Việc đã trở về hàng đợi.` };
      throw error;
    }
    const attempt = await this.database.jobAttempt.findFirst({ where: { jobRunId: jobId }, orderBy: { attempt: 'desc' }, select: { outcome: true, rule: true, detail: true, judgeScore: true } });
    return { outcome: attempt?.outcome ?? 'passed', rule: attempt?.rule ?? null, detail: attempt?.detail ?? null, judgeScore: attempt?.judgeScore ?? null };
  }

  /** The app cannot do it: the job goes back to the queue with an `error` attempt that says why. */
  async giveUp(jobId: string, holder: AppHolder, reason: string) {
    const hold = await this.own(jobId, holder);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, hold.hold.brandId);
      if (!await tx.executorHold.deleteMany({ where: { id: hold.hold.id } }).then((gone) => gone.count)) return;
      await this.failAttempt(tx, hold.hold, `App ngoài báo lỗi: ${reason}`);
    });
    return { jobId, back: true };
  }

  /** The hold of this job by this token; anything else is refused the same way, so an app learns nothing of other jobs. */
  private async own(jobId: string, holder: AppHolder) {
    await this.releaseExpired();
    const hold = await this.database.executorHold.findUnique({ where: { jobRunId: jobId } });
    if (!hold || hold.tokenId !== holder.tokenId) throw new ApiError(404, 'NOT_HELD', 'Bạn không giữ việc này, hoặc việc đã quá hạn giữ.');
    const run = await this.database.jobRun.findUniqueOrThrow({ where: { id: jobId }, select: { kind: true, ideaId: true } });
    return { hold, kind: run.kind, ideaId: run.ideaId, context: hold.context as unknown as VideoContext };
  }

  private async failAttempt(tx: Prisma.TransactionClient, hold: ExecutorHold, detail: string) {
    const run = await tx.jobRun.findUnique({ where: { id: hold.jobRunId } });
    if (run?.state !== 'queued') return;
    await recordAttempt(tx, run, { startedAt: hold.heldAt, outcome: 'error', detail, writer: 'mcp', app: { name: hold.app, model: hold.model } });
  }
}
