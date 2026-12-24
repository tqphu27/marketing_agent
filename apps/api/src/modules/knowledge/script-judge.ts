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

/** Marked for every script beside the rubric's criteria, in the same call: does it sound like this brand and like speech. */
const toneCriterion = { id: 'giong-van', text: 'Giọng văn: đúng giọng của thương hiệu nếu có ghi, nghe như người thật đang nói, không sáo rỗng, không như văn quảng cáo hay văn dịch.' };
/** What to look at while the knowledge store has no `script_qc` rubric in use. Questions, not a formula: every format can meet them. */
const defaultCriteria = [
  { id: 'mo-dau', text: 'Mở đầu khiến đúng người cần xem muốn xem tiếp.' },
  { id: 'cu-the', text: 'Có chi tiết cụ thể của chính thương hiệu này; đổi sang thương hiệu khác thì không còn đúng.' },
  { id: 'ro-y', text: 'Người xem hiểu ngay ý chính, và ý đó đúng thông điệp của bài.' },
  { id: 'dang-xem', text: 'Người xem nhận được điều gì đó: một cách làm, một chuyện, một góc nhìn, hay một lý do để quan tâm.' },
];
const criteriaFor = ({ knowledge: { scriptQc } }: VideoContext) => [...scriptQc?.criteria ?? defaultCriteria, toneCriterion];

/** What the judge found lacking, for the writer's one more try. */
export const judgeNotes = (judge: ScriptJudge) => {
  const notes = judge.marks.filter((mark) => mark.score < 2).map((mark) => `- ${mark.reason}`);
  return `Biên tập viên chấm ${judge.score}/100. Chỗ cần tốt hơn:\n${notes.join('\n')}`;
};

/** The judge's prompt: its instructions and the criteria in the cached part, the post and the script after. */
export function judgePrompt(context: VideoContext, script: VideoScript) {
  return buildPrompt('script_judge', context.knowledge.prompts?.[promptKeyOf('script_judge')], {
    'knowledge:script_qc': ['Tiêu chí (mã: nội dung):', ...criteriaFor(context).map((criterion) => `- ${criterion.id}: ${criterion.text}`)].join('\n'),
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
 * The judge (plan 8.4, 5c): a separate model call that marks a passed script against the `script_qc` criteria checked by
 * `judge`, and its tone. The workflow has a low-scored script written once more and keeps the better one. A missing route
 * or key, or an answer the judge cannot use, leaves the script unscored and never stops it. What the call cost is in
 * `ai_calls` under `script_judge`.
 */
@Injectable()
export class ScriptJudgeService {
  private readonly logger = new Logger('ScriptJudge');

  constructor(
    private readonly routes: AiRouteService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /** The score below which a script is written once more, or null when the judge only records. */
  blockBelow(brandId: string | null) {
    return this.routes.blockBelow(brandId);
  }

  async score(context: VideoContext, script: VideoScript, brandId: string | null): Promise<ScriptJudge | null> {
    const criteria = criteriaFor(context);
    const { scriptQc } = context.knowledge;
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
      const marks = criteria.map((criterion) => byId.get(criterion.id));
      if (marks.some((mark) => !mark)) throw new Error('Thiếu điểm cho một tiêu chí.');
      const total = marks.reduce((sum, mark) => sum + mark!.score, 0);
      return scriptJudgeSchema.parse({
        score: Math.round((total / (2 * criteria.length)) * 100),
        marks: marks.map((mark) => ({ id: mark!.id, score: mark!.score, reason: mark!.reason.slice(0, 400) })),
        model: reply.usage.model, rubric: scriptQc ? `${scriptQc.ref.key}@v${scriptQc.ref.version}` : 'default',
      });
    } catch (error) {
      this.logger.warn(`Không chấm được kịch bản: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
