import { Injectable } from '@nestjs/common';
import {
  missingVideoMaterialSchema, renderTemplate, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema,
  type KnowledgeRef, type QuestionSetPayload, type ScriptTemplatePayload, type TemplatePlaceholder,
  type VideoCaption, type VideoEditSpec, type VideoFacts, type VideoPlan, type VideoScript,
} from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import type { Writer } from '@campaign/shared';
import type { ModelUsage } from '../knowledge/model-client';
import { bannedPhraseIn, hasContactOrPrice } from '../knowledge/text-rules';

export { hasContactOrPrice };

/** The published knowledge a run read, copied into its snapshot so later steps and re-checks use the same versions. */
export type VideoKnowledge = {
  template: ScriptTemplatePayload | null;
  question: QuestionSetPayload | null;
  bannedPhrases: string[];
  refs: KnowledgeRef[];
  /** Instructions for the model writer (plan 9c). Missing in snapshots taken before 9c; the writer then uses the default. */
  prompts?: Record<string, { text: string; ref: KnowledgeRef }>;
};

export type VideoContext = {
  plan: VideoPlan;
  facts: VideoFacts;
  material: { id: string; text: string } | null;
  script: VideoScript | null;
  knowledge: VideoKnowledge;
};

const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;
const values = (context: VideoContext): Record<TemplatePlaceholder, string> => ({
  dish: context.facts.dish, dish_lower: context.facts.dish.toLowerCase(), price: price(context.facts.priceVnd),
  address: context.facts.address, persona: context.plan.personaName, story: context.material?.text ?? '', key_message: context.plan.keyMessage,
});
const templateOf = (context: VideoContext) => {
  if (!context.knowledge.template) throw new Error('Chưa có khung kịch bản đã phát hành.');
  return context.knowledge.template;
};
const beatsOf = (context: VideoContext): VideoScript['beats'] => {
  const [hook, story, visit] = templateOf(context).beats.map((beat) => ({ ...beat, line: renderTemplate(beat.line, values(context)) }));
  return [hook, story, visit];
};
const caption = (context: VideoContext) => renderTemplate(templateOf(context).caption, values(context));
const onScreen = (context: VideoContext, slot: 'dish' | 'persona' | 'address') =>
  slot === 'dish' ? context.facts.dish : slot === 'persona' ? context.plan.personaName : context.facts.address;

/** Fills the published template from typed facts. Its outputs go through the same checks as any future generator. */
@Injectable()
export class VideoGenerator {
  generate(kind: GenerationJobKind, context: VideoContext): unknown {
    switch (kind) {
      case 'plan_draft': return context.plan;
      case 'script_write': {
        if (!context.material) return { insufficient_material: { missing: ['story'], reason: 'Cần câu chuyện thật của quán.' } };
        return {
          keyMessage: context.plan.keyMessage, personaName: context.plan.personaName,
          materialRefs: [context.material.id], facts: context.facts, beats: beatsOf(context),
        } satisfies VideoScript;
      }
      case 'caption_write': return { caption: caption(context), hashtags: templateOf(context).hashtags } satisfies VideoCaption;
      case 'edit_spec_write': {
        const script = context.script;
        if (!script) throw new Error('Kịch bản phải được lưu trước khi lên shot list.');
        const shots = templateOf(context).shots.map((shot, index) => ({
          description: shot.description, onScreen: onScreen(context, shot.onScreen), seconds: script.beats[index].seconds,
        }));
        return { shots: [shots[0], shots[1], shots[2]] } satisfies VideoEditSpec;
      }
    }
  }
}

type Result =
  | { status: 'passed'; output: VideoPlan | VideoScript | VideoCaption | VideoEditSpec }
  | { status: 'needs_input'; rule: 'story'; detail: string }
  | { status: 'failed'; rule: 'schema' | 'hard_rule' | 'fact_match' | 'knowledge'; detail: string };

const invalid = (rule: Extract<Result, { status: 'failed' }>['rule'], detail: string): Result => ({ status: 'failed', rule, detail });
const pass = (output: Extract<Result, { status: 'passed' }>['output']): Result => ({ status: 'passed', output });

const bannedIn = (context: VideoContext, texts: string[]) => {
  for (const value of texts) {
    const phrase = bannedPhraseIn(value, context.knowledge.bannedPhrases);
    if (phrase) return invalid('hard_rule', `Có cụm từ bị cấm «${phrase}».`);
  }
  return null;
};

/**
 * What a writer produced for a step: the raw output before any check, who wrote it, and for the model what it cost and
 * the knowledge it read beyond what every run reads (its instructions), so the run records it.
 */
export type Written = { generated: unknown; writer: Writer; usage?: ModelUsage; refs?: KnowledgeRef[] };
/** Writes one step. The template writer answers at once; the model writer calls out, so this is async. */
export type StepWriter = (kind: GenerationJobKind, context: VideoContext) => Promise<Written>;

/** The template filler as a step writer, for callers that never use the model. */
export const templateWriter = (generator: VideoGenerator): StepWriter => async (kind, context) => ({ generated: generator.generate(kind, context), writer: 'template' });

/**
 * One step as the pipeline runs it: the knowledge and story it needs first, then the writer, then the checks. The
 * workflow and the trials on sample posts both call this, so a trial tells what a real post would get. The workflow
 * calls it outside any transaction: a model call takes seconds.
 */
export async function runVideoStep(write: StepWriter, kind: GenerationJobKind, context: VideoContext): Promise<{ result: Result; generated?: unknown; written?: Written }> {
  if (!context.knowledge.template) return { result: invalid('knowledge', 'Chưa có khung kịch bản video đang dùng cho quán này.') };
  if (kind === 'script_write' && !context.material && !context.knowledge.question) {
    return { result: invalid('knowledge', 'Chưa có câu hỏi xin câu chuyện đang dùng cho quán này.') };
  }
  if (kind === 'script_write' && !context.material) return { result: { status: 'needs_input', rule: 'story', detail: 'Chưa có câu chuyện được xác nhận.' } };
  const written = await write(kind, context);
  return { result: checkVideoOutput(kind, written.generated, context), generated: written.generated, written };
}

export function checkVideoOutput(kind: GenerationJobKind, raw: unknown, context: VideoContext): Result {
  if (!context.knowledge.template) return invalid('knowledge', 'Chưa có khung kịch bản video đang dùng cho quán này.');
  switch (kind) {
    case 'plan_draft': {
      const parsed = videoPlanSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Kế hoạch thiếu trường bắt buộc.');
      if (JSON.stringify(parsed.data) !== JSON.stringify(videoPlanSchema.parse(context.plan))) {
        return invalid('hard_rule', 'Bài trong kế hoạch phải bám đúng ý tưởng được chọn.');
      }
      return pass(parsed.data);
    }
    case 'script_write': {
      const missing = missingVideoMaterialSchema.safeParse(raw);
      if (missing.success) {
        return context.material
          ? invalid('hard_rule', 'Câu chuyện đã có xác nhận trong hồ sơ quán.')
          : { status: 'needs_input', rule: 'story', detail: missing.data.insufficient_material.reason };
      }
      const parsed = videoScriptSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Kịch bản thiếu cảnh hoặc tham chiếu chất liệu.');
      const script = parsed.data;
      const expected = beatsOf(context);
      const template = templateOf(context);
      const duration = script.beats.reduce((sum, beat) => sum + beat.seconds, 0);
      if (script.beats.some((beat, index) => beat.section !== expected[index].section || beat.seconds !== expected[index].seconds) ||
          duration < template.duration.min || duration > template.duration.max) {
        return invalid('hard_rule', `Kịch bản phải theo khung: hook ${expected[0].seconds} giây, tổng ${template.duration.min}–${template.duration.max} giây.`);
      }
      if (script.keyMessage !== context.plan.keyMessage || script.personaName !== context.plan.personaName ||
          script.materialRefs[0] !== context.material?.id || script.beats[1].line !== expected[1].line) {
        return invalid('hard_rule', 'Thông điệp, người kể và câu chuyện phải khớp với kế hoạch và chất liệu đã xác nhận.');
      }
      if (JSON.stringify(script.facts) !== JSON.stringify(videoFactsSchema.parse(context.facts)) ||
          script.beats[0].line !== expected[0].line || script.beats[2].line !== expected[2].line ||
          hasContactOrPrice(context.material.text)) {
        return invalid('fact_match', 'Tên món, giá và địa chỉ phải khớp hồ sơ quán.');
      }
      const banned = bannedIn(context, script.beats.map((beat) => beat.line));
      if (banned) return banned;
      return pass(script);
    }
    case 'caption_write': {
      const parsed = videoCaptionSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Caption hoặc hashtag vượt giới hạn.');
      if (parsed.data.caption !== caption(context)) return invalid('fact_match', 'Caption phải giữ thông điệp và dữ kiện trong kịch bản.');
      return bannedIn(context, [parsed.data.caption, ...parsed.data.hashtags]) ?? pass(parsed.data);
    }
    case 'edit_spec_write': {
      const parsed = videoEditSpecSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Brief quay và dựng thiếu cảnh.');
      const shots = parsed.data.shots;
      if (!context.script || shots.some((shot, index) => shot.seconds !== context.script?.beats[index].seconds)) {
        return invalid('hard_rule', 'Thời lượng các cảnh quay phải khớp kịch bản.');
      }
      const template = templateOf(context);
      if (shots.some((shot, index) => shot.onScreen !== onScreen(context, template.shots[index].onScreen) || hasContactOrPrice(shot.description))) {
        return invalid('fact_match', 'Thông tin trên brief quay và dựng phải khớp kịch bản.');
      }
      return bannedIn(context, shots.map((shot) => shot.description)) ?? pass(parsed.data);
    }
  }
}
