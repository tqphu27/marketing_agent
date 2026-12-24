import { Inject, Injectable, Logger } from '@nestjs/common';
import { beatLabel, postFormatName, promptKeyOf, scriptJudgeSchema, type ScriptJudge, type VideoScript } from '@campaign/shared';
import { z } from 'zod';
import type { VideoContext } from '../assistant/video-generation';
import { AiRouteService } from './ai-routes';
import { answersBlock } from './brand-answers';
import { buildPrompt } from './context-builder';
import { voiceBlock } from './video-writer';
import { MODEL_CLIENT, type ModelClient } from './model-client';

const marksJsonSchema = {
  type: 'object',
  properties: {
    marks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Mã tiêu chí, đúng như trong danh sách.' },
          score: { type: 'integer', enum: [0, 1, 2], description: '0 không đạt, 1 đạt một phần, 2 đạt rõ ràng.' },
          reason: { type: 'string', description: 'Một câu lý do, chỉ vào chỗ cụ thể trong kịch bản.' },
        },
        required: ['id', 'score', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['marks'],
  additionalProperties: false,
} as const;
const marksSchema = z.object({ marks: z.array(z.object({ id: z.string(), score: z.int().min(0).max(2), reason: z.string().trim().min(1).max(400) })) });

/** The judge's prompt: its instructions and the criteria in the cached part, the post and the script after. */
export function judgePrompt(context: VideoContext, script: VideoScript) {
  const rubric = context.knowledge.scriptQc;
  if (!rubric) throw new Error('Chưa có tiêu chí chấm kịch bản.');
  return buildPrompt('script_judge', context.knowledge.prompts?.[promptKeyOf('script_judge')], {
    'knowledge:script_qc': ['Tiêu chí (mã: nội dung):', ...rubric.criteria.map((criterion) => `- ${criterion.id}: ${criterion.text}`)].join('\n'),
    brand_answers: answersBlock(context.knowledge.answers, 'words'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_voice: voiceBlock(context),
    post: [`Chủ đề: ${context.plan.topic}`, `Thông điệp chính: ${context.plan.keyMessage}`, `Người kể: ${context.plan.personaName}`].join('\n'),
    script: [
      ...(script.format ? [`Kiểu bài: ${postFormatName(script.format)}`] : []),
      ...script.beats.map((beat) => `${beatLabel(beat.section)} (${beat.seconds} giây): ${beat.line}`),
    ].join('\n'),
  }, 'Chấm kịch bản trên theo từng tiêu chí.');
}

/**
 * The judge (plan 8.4, 5c): a separate, cheaper model call that marks a passed script against the `script_qc` criteria
 * checked by `judge`. For now it only records: a missing route, key or rubric, or an answer it cannot use, leaves the
 * script unscored and never stops it. What the call cost is in `ai_calls` under `script_judge`.
 */
@Injectable()
export class ScriptJudgeService {
  private readonly logger = new Logger('ScriptJudge');

  constructor(
    private readonly routes: AiRouteService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /** The score below which a model-written script is held for review, or null when the judge only records. */
  blockBelow(brandId: string | null) {
    return this.routes.blockBelow(brandId);
  }

  async score(context: VideoContext, script: VideoScript, brandId: string | null): Promise<ScriptJudge | null> {
    const rubric = context.knowledge.scriptQc;
    if (!rubric) return null;
    const route = await this.routes.routeOf('script_judge', brandId);
    if (!route || !this.client.readyFor(route.provider)) return null;
    try {
      const built = judgePrompt(context, script);
      const reply = await this.client.complete({
        task: 'script_judge', brandId, provider: route.provider, model: route.model, system: built.system, prompt: built.prompt,
        schema: marksJsonSchema, maxTokens: 8_000, effort: route.effort, promptVersion: built.promptVersion, contextReads: built.reads,
      });
      const parsed = marksSchema.safeParse(reply.data);
      if (!parsed.success) throw new Error('Thiếu hoặc sai điểm.');
      const byId = new Map(parsed.data.marks.map((mark) => [mark.id, mark]));
      const marks = rubric.criteria.map((criterion) => byId.get(criterion.id));
      if (marks.some((mark) => !mark)) throw new Error('Thiếu điểm cho một tiêu chí.');
      const total = marks.reduce((sum, mark) => sum + mark!.score, 0);
      return scriptJudgeSchema.parse({
        score: Math.round((total / (2 * rubric.criteria.length)) * 100),
        marks: marks.map((mark) => ({ id: mark!.id, score: mark!.score, reason: mark!.reason.slice(0, 400) })),
        model: reply.usage.model, rubric: `${rubric.ref.key}@v${rubric.ref.version}`,
      });
    } catch (error) {
      this.logger.warn(`Không chấm được kịch bản: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
