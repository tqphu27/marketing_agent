import { Injectable } from '@nestjs/common';
import {
  evalCaseInputSchema, evalCaseListSchema, evalCaseSchema, evalExpectedSchema, evalResultSchema, videoFactsSchema, videoPlanSchema,
  type EvalCaseInput, type EvalExpected, type EvalResult, type KnowledgeSectionPublish, type VideoScript,
} from '@campaign/shared';
import type { EvalCase, GenerationJobKind, KnowledgeItem, Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { runVideoStep, VideoGenerator, type StepWriter, type VideoContext, type VideoKnowledge } from '../assistant/video-generation';
import { KnowledgeService, videoStream, type BrandScope } from './knowledge.service';
import { VideoWriter } from './video-writer';

const steps: GenerationJobKind[] = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write'];
/** A sample post has no date of its own; any fixed time keeps trials comparable. */
const sampleTime = '2026-01-05T01:30:00.000Z';
/** Samples written at once; with the model writing each is a call of a few seconds. */
const trialConcurrency = 4;
const factsShape = evalCaseInputSchema.shape.facts;
const ideaShape = evalCaseInputSchema.shape.idea;

const matches = (expected: EvalExpected, actual: Pick<EvalResult, 'outcome' | 'step' | 'rule'>) =>
  expected.outcome === actual.outcome && (!expected.step || expected.step === actual.step) && (!expected.rule || expected.rule === actual.rule);

/**
 * Trials (plan GĐ3, brakes): sample posts, and the run of a knowledge draft on all of them beside the knowledge in use.
 * It calls the same step function and the same writer as the pipeline, so a sample stops exactly where a real post
 * would. With the model writing, a trial costs a model call per sample, so samples run a few at a time.
 */
@Injectable()
export class TrialService {
  private readonly generator = new VideoGenerator();

  constructor(private readonly database: Database, private readonly knowledge: KnowledgeService, private readonly writer: VideoWriter) {}

  private present(row: EvalCase) {
    return evalCaseSchema.parse({
      id: row.id, name: row.name, channelType: row.channelType, industry: row.industry, subIndustry: row.subIndustry, facts: row.facts,
      idea: row.idea, story: row.story, expected: row.expected, source: row.source, createdAt: row.createdAt.toISOString(),
    });
  }

  async cases() {
    const rows = await this.database.evalCase.findMany({ where: { archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }] });
    return evalCaseListSchema.parse({ data: rows.map((row) => this.present(row)) });
  }

  async createCase(input: EvalCaseInput, actorId: string, source: 'manual' | 'attempt' = 'manual') {
    const row = await this.database.evalCase.create({
      data: {
        name: input.name, channelType: input.channelType, industry: input.industry, subIndustry: input.subIndustry, facts: input.facts,
        idea: input.idea, story: input.story, expected: input.expected, source, createdById: actorId,
      },
    });
    return this.present(row);
  }

  async archiveCase(id: string) {
    const archived = await this.database.evalCase.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (!archived.count) throw notFound();
    return { id };
  }

  /** A real attempt becomes a sample: its facts, idea and story without the brand's name, expecting what happened. */
  async caseFromAttempt(attemptId: string, name: string | undefined, actorId: string) {
    const attempt = await this.database.jobAttempt.findUnique({
      where: { id: attemptId }, include: { brand: { select: { name: true, industry: true, subIndustry: true, channelType: true } } },
    });
    if (!attempt) throw notFound();
    if (attempt.outcome === 'error') throw new ApiError(409, 'NOT_A_SAMPLE', 'Lần chạy lỗi hệ thống không dùng làm bài mẫu được.');
    const snapshot = z.object({
      plan: z.object({ topic: z.string(), keyMessage: z.string(), personaName: z.string() }),
      facts: z.object({ dish: z.string(), priceVnd: z.int(), address: z.string() }),
      material: z.object({ text: z.string() }).nullable(),
    }).safeParse(attempt.contextSnapshot ?? (await this.database.generationArtifact.findUnique({ where: { jobRunId: attempt.jobRunId } }))?.contextSnapshot);
    if (!snapshot.success) throw new ApiError(409, 'NOT_A_SAMPLE', 'Lần chạy này chưa lưu đầu vào nên không làm bài mẫu được.');
    const brandName = new RegExp(attempt.brand.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const plain = (text: string) => text.replace(brandName, 'quán');
    const { plan, facts, material } = snapshot.data;
    return this.createCase(evalCaseInputSchema.parse({
      name: name ?? plain(plan.topic).slice(0, 120), channelType: attempt.brand.channelType, industry: attempt.brand.industry,
      subIndustry: attempt.brand.subIndustry, facts: factsShape.parse(facts),
      idea: ideaShape.parse({ topic: plain(plan.topic), keyMessage: plain(plan.keyMessage), personaName: plain(plan.personaName) }),
      story: material ? plain(material.text) : null,
      expected: attempt.outcome === 'passed' ? { outcome: 'passed' } : { outcome: attempt.outcome, step: attempt.kind, rule: attempt.rule },
    }), actorId, 'attempt');
  }

  /** One sample through every step, stopping where the pipeline would stop. */
  private async runCase(sample: EvalCase, knowledge: VideoKnowledge, write: StepWriter): Promise<EvalResult> {
    const idea = ideaShape.parse(sample.idea);
    const facts = factsShape.parse(sample.facts);
    const context: VideoContext = {
      plan: videoPlanSchema.parse({ ideaId: sample.id, ...idea, scheduledAt: sampleTime, channel: 'tiktok', type: 'video' }),
      facts: videoFactsSchema.parse({ menuItemId: sample.id, ...facts, branchId: sample.id }),
      material: sample.story ? { id: sample.id, text: sample.story } : null, script: null, knowledge,
    };
    const outputs: Record<string, unknown> = {};
    let end: Pick<EvalResult, 'outcome' | 'step' | 'rule' | 'detail'> = { outcome: 'passed', step: null, rule: null, detail: null };
    for (const kind of steps) {
      let step: Awaited<ReturnType<typeof runVideoStep>>;
      try {
        step = await runVideoStep(write, kind, context);
      } catch (error) {
        end = { outcome: 'failed', step: kind, rule: 'error', detail: error instanceof Error ? error.message : String(error) };
        break;
      }
      if (step.generated !== undefined) outputs[kind] = step.generated;
      if (step.result.status !== 'passed') {
        end = { outcome: step.result.status, step: kind, rule: step.result.rule, detail: step.result.detail };
        break;
      }
      if (kind === 'script_write') context.script = step.result.output as VideoScript;
    }
    const expected = evalExpectedSchema.parse(sample.expected);
    return evalResultSchema.parse({ caseId: sample.id, name: sample.name, ...end, matched: matches(expected, end), outputs });
  }

  private async runAll(cases: EvalCase[], swap?: KnowledgeItem) {
    const byScope = new Map<string, VideoKnowledge>();
    const refs = new Map<string, unknown>();
    // A brand-tier draft is tried as that brand would read it, with that brand's writer; anything wider on the sample's
    // own industry, with the writer set for all brands.
    const brand = swap?.level === 'brand' && swap.brandId
      ? await this.database.brand.findUniqueOrThrow({ where: { id: swap.brandId }, select: { id: true, industry: true, subIndustry: true, channelType: true } })
      : null;
    const write = this.writer.forBrand(this.generator, brand?.id ?? null);
    const jobs: { sample: EvalCase; knowledge: VideoKnowledge }[] = [];
    for (const sample of cases) {
      const scope: BrandScope = brand ?? { id: null, industry: sample.industry, subIndustry: sample.subIndustry, channelType: sample.channelType };
      const key = JSON.stringify(scope);
      let knowledge = byScope.get(key);
      if (!knowledge) {
        knowledge = await this.knowledge.resolveWith(this.database, scope, videoStream, swap);
        byScope.set(key, knowledge);
        for (const ref of [...knowledge.refs, ...Object.values(knowledge.prompts ?? {}).map((prompt) => prompt.ref)]) refs.set(ref.id, ref);
      }
      jobs.push({ sample, knowledge });
    }
    const results: EvalResult[] = [];
    for (let index = 0; index < jobs.length; index += trialConcurrency) {
      results.push(...await Promise.all(jobs.slice(index, index + trialConcurrency).map((job) => this.runCase(job.sample, job.knowledge, write))));
    }
    return { results, refs: [...refs.values()] };
  }

  /** Try a draft: every active sample on the knowledge in use, then with the draft in place. */
  async run(itemId: string, actorId: string) {
    const item = await this.database.knowledgeItem.findUnique({ where: { id: itemId } });
    if (!item) throw notFound();
    if (item.status !== 'draft') throw new ApiError(409, 'INVALID_STATE', 'Chỉ chạy thử được bản nháp.');
    const cases = await this.database.evalCase.findMany({ where: { archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }] });
    const baseline = await this.runAll(cases);
    const trial = await this.runAll(cases, item);
    const run = await this.database.evalRun.create({
      data: {
        itemId: item.id, itemVersion: item.version, knowledgeRefs: trial.refs as Prisma.InputJsonArray,
        results: trial.results as Prisma.InputJsonArray, baseline: baseline.results as Prisma.InputJsonArray, total: cases.length,
        passed: trial.results.filter((row) => row.matched).length, baselinePassed: baseline.results.filter((row) => row.matched).length,
        createdById: actorId,
      },
    });
    return this.knowledge.presentTrial(run, item);
  }

  /** Approving a module tries each of its drafts first; the publish then holds each to its trial. */
  async publishSection(input: KnowledgeSectionPublish, actorId: string) {
    const drafts = await this.database.knowledgeItem.findMany({
      where: { status: 'draft', AND: [{ source: { path: ['doc'], equals: input.doc } }, { source: { path: ['section'], equals: input.section } }] },
      select: { id: true },
    });
    for (const draft of drafts) await this.run(draft.id, actorId);
    return this.knowledge.publishSection(input, actorId);
  }

  /** Back to the version before: a new draft with its content, tried, then published with the reason given. */
  async rollback(id: string, reason: string, actorId: string) {
    const current = await this.database.knowledgeItem.findUnique({ where: { id } });
    if (!current) throw notFound();
    if (current.status !== 'published') throw new ApiError(409, 'INVALID_STATE', 'Chỉ đưa về bản trước từ bản đang dùng.');
    const previous = await this.database.knowledgeItem.findFirst({
      where: { scope: current.scope, key: current.key, status: 'archived', version: { lt: current.version } }, orderBy: { version: 'desc' },
    });
    if (!previous) throw new ApiError(409, 'NO_PREVIOUS', 'Mục này chưa có bản trước.');
    const draft = await this.knowledge.draftFrom(previous.id, actorId);
    if (draft.existing) throw new ApiError(409, 'DRAFT_OPEN', 'Mục này đang có bản nháp. Đăng hoặc bỏ bản nháp đó trước.');
    await this.run(draft.id, actorId);
    return this.knowledge.publish(draft.id, actorId, `Về bản v${previous.version}: ${reason}`);
  }
}
