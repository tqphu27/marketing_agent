import { Inject, Injectable } from '@nestjs/common';
import {
  videoCaptionSchema, videoEditSpecSchema, videoPlanSchema, videoScriptSchema, type CardKind, type VideoPlan,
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
import { KnowledgeService } from '../knowledge/knowledge.service';
import { bannedPhraseIn } from '../knowledge/text-rules';
import { checkVideoOutput, hasContactOrPrice, VideoGenerator, type VideoContext, type VideoKnowledge } from './video-generation';
import { weekStartOf } from './week';

const hour = 3_600_000;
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
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private async dispatch(tx: Prisma.TransactionClient, jobRunId: string) {
    if (!await this.jobs.send(tx, queues.videoWorkflow, { jobRunId })) throw new Error('Không thể xếp lịch làm nội dung.');
  }

  async enqueue(tx: Prisma.TransactionClient, brandId: string, ideaId: string, kind: GenerationJobKind, parentRunId?: string) {
    const existing = await tx.jobRun.findUnique({ where: { ideaId_kind: { ideaId, kind } } });
    if (existing) return existing;
    const run = await tx.jobRun.create({
      data: { brandId, ideaId, kind, parentRunId, promptVersion: `demo/${kind}@1`, playbookVersion: 'fnb-story@1' },
    });
    await this.dispatch(tx, run.id);
    return run;
  }

  async run(jobRunId: string) {
    const target = await this.database.jobRun.findUnique({ where: { id: jobRunId }, select: { brandId: true } });
    if (!target) return;
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, target.brandId);
      const run = await tx.jobRun.findUniqueOrThrow({ where: { id: jobRunId }, include: { artifact: true } });
      if (run.state !== 'queued') return;
      if (run.kind === 'script_write' && run.artifact) {
        await this.publishBundle(tx, run);
        return;
      }

      const context = await this.context(tx, run);
      const snapshot = context satisfies Prisma.InputJsonObject;
      const contextHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      const { template, question, refs } = context.knowledge;
      const templateRef = refs.find((ref) => template && ref.key === 'story_video.script');
      await tx.jobRun.update({
        where: { id: run.id },
        data: { knowledgeRefs: refs as Prisma.InputJsonArray, ...(templateRef ? { playbookVersion: `${templateRef.key}@v${templateRef.version}` } : {}) },
      });
      const result = !template
        ? { status: 'failed', rule: 'knowledge', detail: 'Chưa có khung kịch bản video đang dùng cho quán này.' } as const
        : run.kind === 'script_write' && !context.material && !question
          ? { status: 'failed', rule: 'knowledge', detail: 'Chưa có câu hỏi xin câu chuyện đang dùng cho quán này.' } as const
          : run.kind === 'script_write' && !context.material
            ? { status: 'needs_input', rule: 'story', detail: 'Chưa có câu chuyện được xác nhận.' } as const
            : checkVideoOutput(run.kind, this.generator.generate(run.kind, context), context);
      const previousChecks = Array.isArray(run.checkResults) ? run.checkResults : [];
      const checkResults = [...previousChecks, {
        contextHash, status: result.status, ...(result.status === 'passed' ? {} : { rule: result.rule, detail: result.detail }),
      }] as Prisma.InputJsonArray;

      if (result.status === 'needs_input') {
        await this.askForStory(tx, run, checkResults, context.knowledge);
        return;
      }
      if (result.status === 'failed') {
        await tx.jobRun.update({ where: { id: run.id }, data: { state: 'needs_review', checkResults } });
        await this.message(tx, run.brandId, 'Bản nháp cần được kiểm tra thêm trước khi gửi cho bạn. Chưa trừ credit.');
        return;
      }

      const artifact = await tx.generationArtifact.create({
        data: { jobRunId, schemaVersion: 1, contextSnapshot: snapshot, contextHash, output: result.output },
      });
      await tx.jobRun.update({ where: { id: run.id }, data: { state: 'committed', checkResults } });

      if (run.kind === 'plan_draft') await this.savePlan(tx, run, videoPlanSchema.parse(artifact.output));
      else if (run.kind === 'script_write') {
        await this.enqueue(tx, run.brandId, run.ideaId, 'caption_write', run.id);
        await this.enqueue(tx, run.brandId, run.ideaId, 'edit_spec_write', run.id);
      } else if (run.parentRunId) {
        const parent = await tx.jobRun.findFirstOrThrow({ where: { id: run.parentRunId, brandId: run.brandId } });
        await this.publishBundle(tx, parent);
      }
    });
  }

  private async resolveKnowledge(tx: Prisma.TransactionClient, brandId: string): Promise<VideoKnowledge> {
    return this.knowledge.resolveFor(tx, brandId);
  }

  /** Caption and edit spec read the script's snapshot, knowledge included, so all three follow the same versions. */
  private async context(tx: Prisma.TransactionClient, run: JobRun, pinned?: VideoKnowledge): Promise<VideoContext> {
    if (run.kind === 'caption_write' || run.kind === 'edit_spec_write') {
      const artifact = await tx.generationArtifact.findFirstOrThrow({
        where: { jobRunId: run.parentRunId ?? '', jobRun: { brandId: run.brandId, ideaId: run.ideaId, kind: 'script_write', state: 'committed' } },
      });
      const snapshot = artifact.contextSnapshot as Partial<VideoContext> & Omit<VideoContext, 'knowledge'>;
      return { ...snapshot, knowledge: snapshot.knowledge ?? await this.resolveKnowledge(tx, run.brandId), script: videoScriptSchema.parse(artifact.output) };
    }

    const idea = await tx.contentIdea.findFirstOrThrow({ where: { id: run.ideaId, brandId: run.brandId } });
    const [menu, branch, material] = await Promise.all([
      tx.menuItem.findFirstOrThrow({ where: { id: idea.menuItemId, brandId: run.brandId } }),
      tx.branch.findFirstOrThrow({ where: { id: idea.branchId, brandId: run.brandId } }),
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
      plan, facts: { menuItemId: menu.id, dish: menu.name, priceVnd: menu.priceVnd, branchId: branch.id, address: branch.address }, material, script: null,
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
    await createAssistantCard(tx, run.brandId, 'plan_review', {
      title: 'Duyệt kế hoạch video', workflowRunId: run.id,
      body: {
        days: [{ day: vnDay.format(scheduledAt), items: [{ type: 'Video', channel: 'TikTok', time: vnTime.format(scheduledAt), topic: draft.topic }] }],
        estimateCredits: idea.credits, balance,
      },
    }, 'Kế hoạch cho video đầu tiên đã sẵn sàng. Bạn duyệt để mình bắt đầu viết nhé.', new Date(Date.now() + this.config.CARD_TTL_HOURS * hour));
  }

  private async askForStory(tx: Prisma.TransactionClient, run: JobRun, checkResults: Prisma.InputJsonArray, knowledge: VideoKnowledge) {
    const [ask] = knowledge.question?.questions ?? [];
    if (!ask) throw new Error('Chưa có câu hỏi xin câu chuyện.');
    const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
    await tx.jobRun.update({ where: { id: run.id }, data: { state: 'waiting_user', waitUntil, checkResults } });
    await createAssistantCard(tx, run.brandId, 'question', {
      title: 'Chia sẻ câu chuyện của quán', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
      body: {
        question: ask.text, options: [], long: true, ...(ask.hint ? { hint: ask.hint } : {}),
      },
    }, 'Mình cần một câu chuyện thật của quán để viết tiếp. Bạn kể trong thẻ này nhé.', waitUntil);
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
        await this.cancel(tx, run);
        await this.message(tx, brandId, run.state === 'waiting_user'
          ? 'Bài video này đã dừng vì chưa nhận được câu chuyện của quán. Chưa trừ credit.'
          : 'Bộ nội dung video đã hết hạn chờ nạp credit nên mình dừng bài này. Chưa trừ credit.');
      });
    }
  }

  private async cancel(tx: Prisma.TransactionClient, run: JobRun) {
    await tx.jobRun.update({ where: { id: run.id }, data: { state: 'cancelled_no_charge', waitUntil: null } });
    await tx.planItem.updateMany({ where: { ideaId: run.ideaId, brandId: run.brandId, status: { notIn: ['posted', 'cancelled'] } }, data: { status: 'cancelled' } });
  }

  /** Every top-up gives waiting bundles another chance, whichever card or screen added the credit. */
  async resumeCredit(tx: Prisma.TransactionClient, brandId: string) {
    const waiting = await tx.jobRun.findMany({ where: { brandId, state: 'waiting_credit' }, select: { id: true } });
    for (const { id } of waiting) {
      await tx.jobRun.update({ where: { id }, data: { state: 'queued', waitUntil: null } });
      await this.dispatch(tx, id);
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
    if (current.kind === 'script_write') {
      const children = await tx.jobRun.findMany({ where: { parentRunId: current.id }, select: { id: true } });
      const ids = children.map((child) => child.id);
      await tx.generationArtifact.deleteMany({ where: { jobRunId: { in: [...ids, current.id] } } });
      await tx.jobRun.deleteMany({ where: { id: { in: ids } } });
    }
    await tx.jobRun.update({ where: { id: current.id }, data: { state: 'queued', waitUntil: null } });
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

    if (input.kind === 'plan_review' && run.kind === 'plan_draft' && input.action === 'primary') {
      // Approval belongs to this idea's item; the week counts as approved once no item is left to review.
      const approved = await tx.planItem.updateMany({ where: { id: item.id, status: 'review' }, data: { status: 'approved' } });
      if (approved.count) {
        if (!await tx.planItem.count({ where: { planId: item.planId, status: 'review' } })) {
          await tx.plan.updateMany({ where: { id: item.planId, status: 'review' }, data: { status: 'approved' } });
        }
        await this.enqueue(tx, run.brandId, run.ideaId, 'script_write', run.id);
      }
    } else if (input.kind === 'question' && run.kind === 'script_write') {
      const resume = input.action === 'primary';
      const settled = await tx.jobRun.updateMany({
        where: { id: run.id, state: 'waiting_user', waitUntil: { gt: new Date() } },
        data: { state: resume ? 'queued' : 'cancelled_no_charge', waitUntil: null },
      });
      if (!settled.count) throw new ApiError(409, 'CARD_EXPIRED', 'Thẻ này đã hết hạn.');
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
      await tx.content.updateMany({ where: { planItemId: item.id, brandId: run.brandId, status: 'review' }, data: { status: 'approved' } });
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
    const current = checkVideoOutput('script_write', script, context);
    if (current.status !== 'passed') {
      await tx.jobRun.update({ where: { id: run.id }, data: { state: 'needs_review' } });
      await this.message(tx, run.brandId, 'Thông tin của quán đã thay đổi trong lúc làm bài. Mình cần kiểm tra lại trước khi gửi. Chưa trừ credit.');
      return;
    }

    const { balance, createdAt } = await nextCreditEntry(tx, run.brandId);
    if (balance < item.estimateCredits) {
      // The card lives as long as the run waits, so a waiting bundle always has a way to be released.
      const waitUntil = new Date(Date.now() + this.config.VIDEO_MATERIAL_TTL_HOURS * hour);
      await tx.jobRun.update({ where: { id: run.id }, data: { state: 'waiting_credit', waitUntil } });
      await createAssistantCard(tx, run.brandId, 'budget_raise', {
        title: 'Nạp credit để nhận bộ nội dung', workflowRunId: run.id, dueAt: waitUntil.toISOString(),
        body: { need: item.estimateCredits, have: balance },
      }, 'Bộ nội dung đã qua kiểm tra. Bạn có thể nạp thêm credit để nhận bài.', waitUntil);
      return;
    }

    const { caption, hashtags } = videoCaptionSchema.parse(captionArtifact.output);
    const editSpec = videoEditSpecSchema.parse(editArtifact.output);
    const checks = ['Đúng thông điệp và chất liệu đã xác nhận', 'Tên món, giá và địa chỉ khớp hồ sơ quán', 'Cảnh quay và thời lượng khớp kịch bản'];
    const content = await tx.content.create({
      data: { brandId: run.brandId, planItemId: item.id, status: 'review', currentVersionId: scriptArtifact.id, script, caption, hashtags, editSpec, checks },
    });
    await tx.creditLedger.create({
      data: { accountId: run.brandId, type: 'charge', jobId: run.id, credits: -item.estimateCredits, balanceAfter: balance - item.estimateCredits, createdAt, note: 'Kịch bản, caption và brief quay/dựng' },
    });
    await tx.jobRun.update({ where: { id: run.id }, data: { state: 'committed' } });
    await createAssistantCard(tx, run.brandId, 'asset_review', {
      title: 'Duyệt bộ nội dung video', workflowRunId: run.id,
      body: { contentId: content.id, caption, checks, revisionsLeft: 0 },
    }, 'Kịch bản, caption và brief quay/dựng đã sẵn sàng trong mục Nội dung.', new Date(Date.now() + this.config.CARD_TTL_HOURS * hour));
  }

  private message(tx: Prisma.TransactionClient, brandId: string, text: string) {
    return tx.chatMessage.create({ data: { brandId, role: 'assistant', text } });
  }
}
