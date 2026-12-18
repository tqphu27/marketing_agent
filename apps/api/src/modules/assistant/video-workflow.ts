import { withCallScope } from '../knowledge/call-scope';
import { Inject, Injectable } from '@nestjs/common';
import {
  itemKindSchema, knowledgeSlots, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema, type CardKind, type PipelineStep, type VideoPlan, type VideoScript,
} from '@campaign/shared';
import type { GenerationJobKind, JobRun, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { createAssistantCard } from './assistant-cards';
import { lockBrand, nextCreditEntry } from './credit-balance';
import { activePause, recordAttempt, recordCreated, recordEvent, transition, type Actor } from './pipeline-events';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { bannedPhraseIn } from '../knowledge/text-rules';
import { ModelWriteError } from '../knowledge/model-client';
import { ScriptJudgeService } from '../knowledge/script-judge';
import { VideoWriter } from '../knowledge/video-writer';
import { checkVideoOutput, hasContactOrPrice, knowledgeRefsFor, questionFor, runVideoStep, templateFor, VideoGenerator, type StepWriter, type VideoContext, type VideoKnowledge } from './video-generation';
import { weekStartOf } from './week';

const hour = 3_600_000;
/** An outside app's answer to a held step (plan 9.9): the context its brief came from, what it wrote, and who it says it is. */
export type AppAnswer = { context: VideoContext; data: unknown; app: { name: string; model: string | null } };
const vnDay = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const vnTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

@Injectable()
export class VideoWorkflow {
  constructor(
    private readonly database: Database,
    private readonly jobs: JobsService,
    private readonly generator: VideoGenerator,
    private readonly audit: AuditService,
    private readonly knowledge: KnowledgeService,
    private readonly writer: VideoWriter,
    private readonly judge: ScriptJudgeService,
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
      // The work rolled back; the attempt is still part of the history, and pg-boss will try again.
      await this.database.$transaction(async (tx) => {
        const run = await tx.jobRun.findUnique({ where: { id: jobRunId } });
        if (run?.state !== 'queued') return;
        const usage = error instanceof ModelWriteError ? error.usage : undefined;
        await recordAttempt(tx, run, { startedAt, outcome: 'error', detail: error instanceof Error ? error.message : String(error), ...(usage ? { usage } : {}) });
      }).catch(() => undefined);
      throw error;
    }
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
      return { kind: run.kind, attemptCount: run.attemptCount, context: answer?.context ?? await this.context(tx, run) };
    });
    if (!prepared) return 'dropped';

    const { context } = prepared;
    // A step routed to an outside app waits for it (plan 9.9): look again in 5 minutes, in case the route changed back.
    if (!answer && await this.writer.waitsForApp(prepared.kind, context, brandId)) {
      await this.database.$transaction(async (tx) => {
        if (!await this.jobs.send(tx, queues.videoWorkflow, { jobRunId }, new Date(Date.now() + 5 * 60_000))) throw new Error('Không thể xếp lịch làm nội dung.');
      });
      return 'waiting';
    }
    const write: StepWriter = answer ? () => this.writer.fromApp(this.generator, prepared.kind, context, answer.data) : this.writer.forBrand(this.generator, brandId);
    const step = await runVideoStep(write, prepared.kind, context);
    const { generated, written } = step;
    let { result } = step;
    // A passed script is marked by the judge (plan 8.4, 5c), also outside any transaction. It only records, unless a
    // threshold is set (5e): then a model-written script scored below it is held for review. The template is never held.
    const judged = prepared.kind === 'script_write' && result.status === 'passed'
      ? await this.judge.score(context, result.output as VideoScript, brandId)
      : null;
    const floor = judged && written && written.writer !== 'template' ? await this.judge.blockBelow(brandId) : null;
    if (judged && floor !== null && judged.score < floor) {
      result = { status: 'failed', rule: 'judge', detail: `Điểm chấm ${judged.score}/100, dưới ngưỡng ${floor}.` };
    }

    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const run = await tx.jobRun.findUniqueOrThrow({ where: { id: jobRunId } });
      // Another worker saved or retried this step while the writer worked; that result stands and this one is dropped.
      if (run.state !== 'queued' || run.attemptCount !== prepared.attemptCount) return 'dropped';
      if (answer) await tx.executorHold.deleteMany({ where: { jobRunId } });
      const snapshot = context satisfies Prisma.InputJsonObject;
      const contextHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      const template = templateFor(context);
      // A model writer also read its instructions (plan 9c); the run records them with the rest.
      const refs = [...knowledgeRefsFor(context), ...(written?.refs ?? [])];
      const templateRef = refs.find((ref) => template && (ref.key === knowledgeSlots.storyScript || ref.key === knowledgeSlots.openScript));
      await tx.jobRun.update({
        where: { id: run.id },
        data: { knowledgeRefs: refs as Prisma.InputJsonArray, ...(templateRef ? { playbookVersion: `${templateRef.key}@v${templateRef.version}` } : {}) },
      });
      const previousChecks = Array.isArray(run.checkResults) ? run.checkResults : [];
      const checkResults = [...previousChecks, {
        contextHash, status: result.status, ...(result.status === 'passed' ? {} : { rule: result.rule, detail: result.detail }),
        ...(judged ? { judge: judged.score } : {}),
      }] as Prisma.InputJsonArray;
      await recordAttempt(tx, run, {
        startedAt, outcome: result.status, contextHash, knowledgeRefs: refs, contextSnapshot: snapshot,
        ...(written ? { writer: written.writer, ...(written.usage ? { usage: written.usage } : {}) } : {}),
        ...(answer ? { app: answer.app } : {}),
        judge: judged,
        ...(generated === undefined ? {} : { output: generated as Prisma.InputJsonValue }),
        ...(result.status === 'passed' ? {} : { rule: result.rule, detail: result.detail }),
      });

      if (result.status === 'needs_input') {
        await this.askForStory(tx, run, checkResults, context);
        return 'saved';
      }
      if (result.status === 'failed') {
        await transition(tx, run, 'needs_review', { data: { checkResults }, detail: { rule: result.rule } });
        await this.message(tx, run.brandId, 'Bản nháp cần được kiểm tra thêm trước khi gửi cho bạn. Chưa trừ credit.');
        return 'saved';
      }

      const artifact = await tx.generationArtifact.create({
        data: { jobRunId, schemaVersion: 1, contextSnapshot: snapshot, contextHash, output: result.output },
      });
      await transition(tx, run, 'committed', { data: { checkResults } });

      if (run.kind === 'plan_draft') await this.savePlan(tx, run, videoPlanSchema.parse(artifact.output));
      else if (run.kind === 'script_write') {
        await this.enqueue(tx, run.brandId, run.ideaId, 'caption_write', run.id);
        await this.enqueue(tx, run.brandId, run.ideaId, 'edit_spec_write', run.id);
      } else if (run.parentRunId) {
        const parent = await tx.jobRun.findFirstOrThrow({ where: { id: run.parentRunId, brandId: run.brandId } });
        await this.publishBundle(tx, parent);
      }
      return 'saved';
    });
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
    if (run.kind === 'caption_write' || run.kind === 'edit_spec_write') {
      const artifact = await tx.generationArtifact.findFirstOrThrow({
        where: { jobRunId: run.parentRunId ?? '', jobRun: { brandId: run.brandId, ideaId: run.ideaId, kind: 'script_write', state: 'committed' } },
      });
      const snapshot = artifact.contextSnapshot as Partial<VideoContext> & Omit<VideoContext, 'knowledge'>;
      // Snapshots from before 8a have no kind or note.
      return { ...snapshot, facts: videoFactsSchema.parse(snapshot.facts), knowledge: snapshot.knowledge ?? await this.resolveKnowledge(tx, run.brandId), script: videoScriptSchema.parse(artifact.output) };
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
      : videoPlanSchema.parse((await tx.generationArtifact.findFirstOrThrow({
        where: { jobRunId: run.parentRunId ?? '', jobRun: { brandId: run.brandId, ideaId: run.ideaId, kind: 'plan_draft' } },
      })).output);
    return {
      plan, material, script: null,
      facts: {
        menuItemId: menu.id, kind: itemKindSchema.parse(menu.kind), dish: menu.name, note: menu.note, priceVnd: menu.priceVnd,
        branchId: branch?.id ?? null, address: branch?.address ?? null,
      },
      knowledge: pinned ?? await this.resolveKnowledge(tx, run.brandId),
    };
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
    const { balance } = await nextCreditEntry(tx, run.brandId);
    // The first video of a brand is introduced as such; later ones, made from "Làm bài mới", by their topic.
    const first = await tx.planItem.count({ where: { brandId: run.brandId, ideaId: { not: null } } }) === 1;
    await createAssistantCard(tx, run.brandId, 'plan_review', {
      title: 'Duyệt kế hoạch video', workflowRunId: run.id,
      body: {
        days: [{ day: vnDay.format(scheduledAt), items: [{ type: 'Video', channel: 'TikTok', time: vnTime.format(scheduledAt), topic: draft.topic }] }],
        estimateCredits: idea.credits, balance,
      },
    }, first ? 'Kế hoạch cho video đầu tiên đã sẵn sàng. Bạn duyệt để mình bắt đầu viết nhé.'
      : `Kế hoạch cho video «${draft.topic}» đã sẵn sàng. Bạn duyệt để mình bắt đầu viết nhé.`, new Date(Date.now() + this.config.CARD_TTL_HOURS * hour));
  }

  private async askForStory(tx: Prisma.TransactionClient, run: JobRun, checkResults: Prisma.InputJsonArray, context: VideoContext) {
    const [ask] = questionFor(context)?.questions ?? [];
    if (!ask) throw new Error('Chưa có câu hỏi xin câu chuyện.');
    const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
    await transition(tx, run, 'waiting_user', { data: { waitUntil, checkResults }, detail: { waitUntil: waitUntil.toISOString() } });
    await createAssistantCard(tx, run.brandId, 'question', {
      title: context.facts.kind === 'dish' ? 'Chia sẻ câu chuyện của quán' : 'Chia sẻ một câu chuyện thật', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
      body: {
        question: ask.text, options: [], long: true, ...(ask.hint ? { hint: ask.hint } : {}),
      },
    }, context.facts.kind === 'dish' ? 'Mình cần một câu chuyện thật của quán để viết tiếp. Bạn kể trong thẻ này nhé.' : 'Mình cần một câu chuyện thật của bạn để viết tiếp. Bạn kể trong thẻ này nhé.', waitUntil);
  }

  /** Runs waiting for a story or for credit stop at their deadline. Nothing was charged, so nothing is refunded. */
  async expireWaits() {
    const due = await this.database.jobRun.findMany({
      where: { state: { in: ['waiting_user', 'waiting_credit'] }, waitUntil: { lte: new Date() } }, select: { id: true, brandId: true },
    });
    for (const { id, brandId } of due) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const run = await tx.jobRun.findUniqueOrThrow({ where: { id } });
        if (!['waiting_user', 'waiting_credit'].includes(run.state) || !run.waitUntil || run.waitUntil > new Date()) return;
        await this.cancel(tx, run, run.state === 'waiting_user' ? 'Hết hạn chờ câu chuyện' : 'Hết hạn chờ nạp credit');
        await this.message(tx, brandId, run.state === 'waiting_user'
          ? 'Bài video này đã dừng vì chưa nhận được câu chuyện của quán. Chưa trừ credit.'
          : 'Bộ nội dung video đã hết hạn chờ nạp credit nên mình dừng bài này. Chưa trừ credit.');
      });
    }
  }

  private async cancel(tx: Prisma.TransactionClient, run: JobRun, reason: string) {
    await transition(tx, run, 'cancelled_no_charge', { data: { waitUntil: null }, reason, ...(run.state === 'waiting_credit' ? { step: 'bundle' } : {}) });
    await tx.planItem.updateMany({ where: { ideaId: run.ideaId, brandId: run.brandId, status: { notIn: ['posted', 'cancelled'] } }, data: { status: 'cancelled' } });
  }

  /** Every top-up gives waiting bundles another chance, whichever card or screen added the credit. */
  async resumeCredit(tx: Prisma.TransactionClient, brandId: string, by?: Actor) {
    const waiting = await tx.jobRun.findMany({ where: { brandId, state: 'waiting_credit' } });
    for (const run of waiting) {
      if (await transition(tx, run, 'queued', { data: { waitUntil: null }, by, reason: 'Đã nạp thêm credit', step: 'bundle' })) await this.dispatch(tx, run.id);
    }
  }

  /**
   * Staff restart a run that failed its checks. A script run is rebuilt from scratch together with its caption and
   * edit spec, because those were written from the old script. The failed attempts stay in the audit trail.
   */
  async retry(tx: Prisma.TransactionClient, runId: string, actorId: string) {
    const run = await tx.jobRun.findUnique({ where: { id: runId } });
    if (!run) throw notFound();
    await lockBrand(tx, run.brandId);
    const current = await tx.jobRun.findUniqueOrThrow({ where: { id: runId } });
    if (current.state !== 'needs_review') throw new ApiError(409, 'INVALID_STATE', 'Chỉ chạy lại được bài đang chờ kiểm tra.');
    const by: Actor = { actor: 'staff', actorId };
    await recordEvent(tx, { brandId: current.brandId, ideaId: current.ideaId, step: current.kind, event: 'staff_retried', run: current, by });
    if (current.kind === 'script_write') {
      const children = await tx.jobRun.findMany({ where: { parentRunId: current.id } });
      const ids = children.map((child) => child.id);
      for (const child of children) {
        await recordEvent(tx, {
          brandId: child.brandId, ideaId: child.ideaId, step: child.kind, event: 'discarded', run: child, from: child.state, by,
          detail: { reason: 'Kịch bản được viết lại nên bản này không còn dùng' },
        });
      }
      await tx.generationArtifact.deleteMany({ where: { jobRunId: { in: [...ids, current.id] } } });
      await tx.jobRun.deleteMany({ where: { id: { in: ids } } });
    }
    await transition(tx, current, 'queued', { data: { waitUntil: null }, by, reason: 'Chạy lại sau khi kiểm tra' });
    await this.audit.record(tx, { entity: 'job_run', entityId: current.id, from: 'needs_review', to: 'queued', actorId, reason: 'Chạy lại sau khi kiểm tra' });
    await this.dispatch(tx, current.id);
    return { id: current.id, state: 'queued' as const };
  }

  async act(tx: Prisma.TransactionClient, input: {
    runId: string; brandId: string; kind: CardKind; action: 'primary' | 'secondary'; userId: string; answer?: string;
  }): Promise<string | undefined> {
    const run = await tx.jobRun.findFirst({ where: { id: input.runId, brandId: input.brandId } });
    if (!run) throw notFound();
    const item = await tx.planItem.findFirstOrThrow({ where: { ideaId: run.ideaId, brandId: run.brandId } });
    const by: Actor = { actor: 'owner', actorId: input.userId };
    const event = { brandId: run.brandId, ideaId: run.ideaId, run, by };

    if (input.kind === 'plan_review' && run.kind === 'plan_draft' && input.action === 'primary') {
      // Approval belongs to this idea's item; the week counts as approved once no item is left to review.
      const approved = await tx.planItem.updateMany({ where: { id: item.id, status: 'review' }, data: { status: 'approved' } });
      if (approved.count) {
        if (!await tx.planItem.count({ where: { planId: item.planId, status: 'review' } })) {
          await tx.plan.updateMany({ where: { id: item.planId, status: 'review' }, data: { status: 'approved' } });
        }
        await recordEvent(tx, { ...event, step: 'plan_approval', event: 'plan_approved' });
        await this.enqueue(tx, run.brandId, run.ideaId, 'script_write', run.id, by);
      }
    } else if (input.kind === 'question' && run.kind === 'script_write') {
      const resume = input.action === 'primary';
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
      if (!text) throw new ApiError(400, 'INVALID_INPUT', 'Bạn cần nhập câu chuyện của quán.');
      // Checked here, while the owner can still rephrase; a saved story with a price would fail every later run.
      if (hasContactOrPrice(text)) {
        throw new ApiError(400, 'INVALID_INPUT', 'Bạn chỉ cần kể chuyện, không ghi giá, số điện thoại hay địa chỉ. Mình sẽ tự thêm thông tin đúng từ hồ sơ quán.');
      }
      const banned = bannedPhraseIn(text, (await this.resolveKnowledge(tx, run.brandId)).bannedPhrases);
      if (banned) throw new ApiError(400, 'INVALID_INPUT', `Bạn kể lại giúp mình, tránh cụm «${banned}» vì quảng cáo không được so sánh tuyệt đối khi chưa có bằng chứng.`);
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
    if (await tx.content.findUnique({ where: { planItemId: item.id } })) return;

    const script = videoScriptSchema.parse(scriptArtifact.output);
    // Re-check against current facts but the knowledge the script was written with: publishing a new
    // template meanwhile must not reject a bundle that followed the old one.
    const context = await this.context(tx, run, (scriptArtifact.contextSnapshot as Partial<VideoContext>).knowledge);
    // A script the model wrote is held to the model's checks again (plan 8.3); its passed attempt says who wrote it.
    const wrote = await tx.jobAttempt.findFirst({ where: { jobRunId: scriptArtifact.jobRunId, outcome: 'passed' }, orderBy: { attempt: 'desc' }, select: { writer: true } });
    const current = checkVideoOutput('script_write', script, context, wrote?.writer === 'model' || wrote?.writer === 'mcp' ? wrote.writer : 'template');
    if (current.status !== 'passed') {
      await transition(tx, run, 'needs_review', { step: 'bundle', reason: 'Kiểm tra lại lúc gom bộ không đạt', detail: { rule: current.rule } });
      await this.message(tx, run.brandId, 'Thông tin của quán đã thay đổi trong lúc làm bài. Mình cần kiểm tra lại trước khi gửi. Chưa trừ credit.');
      return;
    }

    const { balance, createdAt } = await nextCreditEntry(tx, run.brandId);
    if (balance < item.estimateCredits) {
      // The card lives as long as the run waits, so a waiting bundle always has a way to be released.
      const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
      await transition(tx, run, 'waiting_credit', { step: 'bundle', data: { waitUntil }, detail: { need: item.estimateCredits, have: balance } });
      await createAssistantCard(tx, run.brandId, 'budget_raise', {
        title: 'Nạp credit để nhận bộ nội dung', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
        body: { need: item.estimateCredits, have: balance },
      }, 'Bộ nội dung đã qua kiểm tra. Bạn có thể nạp thêm credit để nhận bài.', waitUntil);
      return;
    }

    const { caption, hashtags } = videoCaptionSchema.parse(captionArtifact.output);
    const editSpec = videoEditSpecSchema.parse(editArtifact.output);
    const checks = ['Đúng thông điệp và chất liệu đã xác nhận', 'Tên, giá và địa chỉ (nếu có) khớp hồ sơ', 'Cảnh quay và thời lượng khớp kịch bản'];
    const content = await tx.content.create({
      data: { brandId: run.brandId, planItemId: item.id, status: 'review', currentVersionId: scriptArtifact.id, script, caption, hashtags, editSpec, checks },
    });
    await tx.creditLedger.create({
      data: { accountId: run.brandId, type: 'charge', jobId: run.id, credits: -item.estimateCredits, balanceAfter: balance - item.estimateCredits, createdAt, note: 'Kịch bản, caption và brief quay/dựng' },
    });
    await recordEvent(tx, { brandId: run.brandId, ideaId: run.ideaId, step: 'bundle', event: 'credit_charged', run, detail: { credits: item.estimateCredits, contentId: content.id } });
    // Gathered from the last finished caption or edit spec, the script job is already committed; after a top-up it is queued.
    if (run.state !== 'committed') await transition(tx, run, 'committed', { step: 'bundle' });
    await createAssistantCard(tx, run.brandId, 'asset_review', {
      title: 'Duyệt bộ nội dung video', workflowRunId: run.id,
      body: { contentId: content.id, caption, checks, revisionsLeft: 0 },
    }, 'Kịch bản, caption và brief quay/dựng đã sẵn sàng trong mục Nội dung.', new Date(Date.now() + this.config.CARD_TTL_HOURS * hour));
  }

  private message(tx: Prisma.TransactionClient, brandId: string, text: string) {
    return tx.chatMessage.create({ data: { brandId, role: 'assistant', text } });
  }
}
