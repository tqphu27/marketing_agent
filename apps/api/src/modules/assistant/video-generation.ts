import { answersFor, type AnswerItem } from '../knowledge/brand-answers';
import { Injectable } from '@nestjs/common';
import {
  defaultOpenQuestion, defaultOpenTemplate, defaultVoice, itemKindLabels, knowledgeSlots, missingVideoMaterialSchema, renderTemplate, requiredPlaceholdersIn, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema,
  type KnowledgeRef, type QuestionSetPayload, type ScriptTemplatePayload, type TemplatePlaceholder,
  type VideoCaption, type VideoEditSpec, type VideoFacts, type VideoPlan, type VideoScript, type VoicePayload,
} from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import type { Writer } from '@campaign/shared';
import type { ModelUsage } from '../knowledge/model-client';
import { strategyFor, type StrategyItem } from '../knowledge/strategy';
import { bannedPhraseIn, hasContactOrPrice, numbersIn } from '../knowledge/text-rules';

export { hasContactOrPrice };

/** The published knowledge a run read, copied into its snapshot so later steps and re-checks use the same versions. */
export type VideoKnowledge = {
  template: ScriptTemplatePayload | null;
  question: QuestionSetPayload | null;
  /**
   * For posts the food template does not suit (plan 14.5). A null ref is the built-in version. Missing in snapshots taken
   * before 8a, when every post had a dish, a price and an address.
   */
  open?: { template: ScriptTemplatePayload; templateRef: KnowledgeRef | null; question: QuestionSetPayload; questionRef: KnowledgeRef | null };
  bannedPhrases: string[];
  refs: KnowledgeRef[];
  /** Instructions for the model writer (plan 9c). Missing in snapshots taken before 9c; the writer then uses the default. */
  prompts?: Record<string, { text: string; ref: KnowledgeRef }>;
  /**
   * What the model writer reads beyond the template (plan 8.2, 5b): script principles, concept patterns and up to two
   * examples. The template filler ignores them. Missing in snapshots taken before 5b.
   */
  writing?: { principles: WritingItem[]; concepts: WritingItem[]; exemplars: WritingItem[] };
  /** What the judge marks a passed script against (plan 8.4, 5c). Missing in snapshots taken before 5c. */
  scriptQc?: { criteria: { id: string; text: string }[]; ref: KnowledgeRef } | null;
  /** The shop's voice (plan 7.1, 4a); its ref is among `refs`. Missing in snapshots taken before 4a. */
  voice?: { payload: VoicePayload; ref: KnowledgeRef } | null;
  /** Up to three confirmed, unexpired lessons of the shop (plan 7.2, 4b), newest first; read by the model writer only. */
  lessons?: WritingItem[];
  /** The shop's confirmed facts (plan 7.4, 4d), read by the model writer only. Missing in snapshots taken before 4d. */
  memory?: WritingItem[];
  /** The brand's confirmed profile answers (plan 14, 8b), read by the model writer only. Missing in snapshots taken before 8b. */
  answers?: AnswerItem[];
  /** The confirmed sections of the brand's strategy, read by the model writer only. Missing in snapshots taken before 22/12/2026. */
  strategy?: StrategyItem[];
};
export type WritingItem = { text: string; ref: KnowledgeRef };

export type VideoContext = {
  plan: VideoPlan;
  facts: VideoFacts;
  material: { id: string; text: string } | null;
  script: VideoScript | null;
  knowledge: VideoKnowledge;
  /** Set while a delivered post is being changed: what the owner asked, the version they have, why the last try failed. */
  revision?: Revision;
};
export type Revision = {
  request: string; lines: string[]; caption: string; hashtags: string[]; shots: string[]; problem?: string;
};

const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;
const values = (context: VideoContext): Record<TemplatePlaceholder, string> => ({
  dish: context.facts.dish, dish_lower: context.facts.dish.toLowerCase(), price: context.facts.priceVnd === null ? '' : price(context.facts.priceVnd),
  address: context.facts.address ?? '', persona: context.plan.personaName, story: context.material?.text ?? '', key_message: context.plan.keyMessage,
  greeting: context.knowledge.voice?.payload.greeting ?? defaultVoice.greeting,
  pronoun: capitalize(context.knowledge.voice?.payload.selfPronoun ?? defaultVoice.selfPronoun),
});
function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase('vi-VN') + value.slice(1);
}
/** True when the template can be filled: every price or address it cannot do without is on file. */
const fillable = (template: ScriptTemplatePayload, { priceVnd, address }: VideoFacts) => {
  const needed = [...template.beats.map((beat) => beat.line), template.caption].flatMap(requiredPlaceholdersIn);
  return (priceVnd !== null || !needed.includes('price')) &&
    (address !== null || (!needed.includes('address') && template.shots.every((shot) => shot.onScreen !== 'address')));
};
/** The main template for a dish it can be filled for; the open one otherwise. Null when the main one is needed and none is published. */
export function templateFor({ facts, knowledge }: VideoContext): ScriptTemplatePayload | null {
  if (facts.kind === 'dish' && (!knowledge.template || fillable(knowledge.template, facts))) return knowledge.template;
  return knowledge.open?.template ?? defaultOpenTemplate;
}
export const questionFor = ({ facts, knowledge }: VideoContext): QuestionSetPayload | null =>
  facts.kind === 'dish' ? knowledge.question : knowledge.open?.question ?? defaultOpenQuestion;
/** What this post really read: the open versions in place of the main ones when those were used. */
export function knowledgeRefsFor(context: VideoContext): KnowledgeRef[] {
  const { knowledge } = context;
  const swaps = [
    { key: knowledgeSlots.storyScript as string, open: templateFor(context) !== knowledge.template, ref: knowledge.open?.templateRef },
    { key: knowledgeSlots.storyQuestion as string, open: questionFor(context) !== knowledge.question, ref: knowledge.open?.questionRef },
  ].filter((swap) => swap.open);
  return [...knowledge.refs.filter((ref) => !swaps.some((swap) => swap.key === ref.key)), ...swaps.flatMap((swap) => swap.ref ?? [])];
}
const templateOf = (context: VideoContext) => {
  const template = templateFor(context);
  if (!template) throw new Error('Chưa có khung kịch bản đã phát hành.');
  return template;
};
const beatsOf = (context: VideoContext): VideoScript['beats'] => {
  const [hook, story, visit] = templateOf(context).beats.map((beat) => ({ ...beat, line: renderTemplate(beat.line, values(context)) }));
  return [hook, story, visit];
};
const caption = (context: VideoContext) => renderTemplate(templateOf(context).caption, values(context));
const onScreen = (context: VideoContext, slot: 'dish' | 'persona' | 'address') =>
  slot === 'dish' ? context.facts.dish : slot === 'persona' ? context.plan.personaName : context.facts.address ?? context.facts.dish;

const defaultCameras = ['Cận cảnh, ngang tầm mắt, máy giữ yên', 'Trung cảnh, cầm tay nhẹ, người kể nhìn vào ống kính', 'Cận cảnh, máy giữ yên'] as const;
const defaultMusic = 'Nhạc nền nhẹ, không lời, nhịp vừa; chọn trong thư viện nhạc của nền tảng, không dùng bài có bản quyền.';

/**
 * The whole brief from what to film in each shot. The code sets what the script already decides: the line said over each shot
 * (the script's own), when the words on screen show, how the shots join, and the frame. `written` is what a writer chose
 * for the shots: camera, music, extra shots, things to prepare; whatever it leaves out takes the default.
 */
export function briefOf(
  context: VideoContext, script: VideoScript, descriptions: string[],
  cameras: (string | undefined)[], extra: { music?: string; extras?: string[]; needs?: string[] } = {},
): VideoEditSpec {
  const frame = templateOf(context).shots;
  const shots = script.beats.map((beat, index) => ({
    description: descriptions[index], onScreen: onScreen(context, frame[index].onScreen), seconds: beat.seconds,
    camera: cameras[index] ?? defaultCameras[index], voice: beat.line,
    textFrom: beat.seconds > 1 ? 0.5 : 0, textTo: beat.seconds,
    transition: index < 2 ? 'Cắt thẳng sang cảnh sau' : 'Giữ khung hình đến hết video',
  }));
  const kind = itemKindLabels[context.facts.kind].toLowerCase();
  const needs = [
    `${kind} ${context.facts.dish} sẵn sàng để quay, sạch và đủ sáng`, `${context.plan.personaName} có mặt để kể`,
    ...(context.facts.address ? ['Bảng hiệu hoặc cửa quán để quay chữ địa chỉ'] : []),
  ];
  return {
    shots: [shots[0], shots[1], shots[2]],
    format: { ratio: '9:16', width: 1080, height: 1920, seconds: script.beats.reduce((sum, beat) => sum + beat.seconds, 0) },
    music: extra.music ?? defaultMusic, extras: extra.extras ?? [], needs: extra.needs?.length ? extra.needs : needs,
  };
}

/** Fills the published template from typed facts. Its outputs go through the same checks as any future generator. */
@Injectable()
export class VideoGenerator {
  generate(kind: GenerationJobKind, context: VideoContext): unknown {
    switch (kind) {
      case 'plan_draft': return context.plan;
      case 'script_write': {
        if (!context.material) return { insufficient_material: { missing: ['story'], reason: 'Cần câu chuyện thật của thương hiệu.' } };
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
        return briefOf(context, script, shots.map((shot) => shot.description), []) satisfies VideoEditSpec;
      }
    }
  }
}

type Result =
  | { status: 'passed'; output: VideoPlan | VideoScript | VideoCaption | VideoEditSpec }
  | { status: 'needs_input'; rule: 'story'; detail: string }
  | { status: 'failed'; rule: 'schema' | 'hard_rule' | 'fact_match' | 'knowledge' | 'story' | 'judge' | 'revision'; detail: string };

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
  if (!templateFor(context)) return { result: invalid('knowledge', 'Chưa có khung kịch bản video đang dùng cho thương hiệu này.') };
  if (kind === 'script_write' && !context.material && !questionFor(context)) {
    return { result: invalid('knowledge', 'Chưa có câu hỏi xin câu chuyện đang dùng cho thương hiệu này.') };
  }
  if (kind === 'script_write' && !context.material) return { result: { status: 'needs_input', rule: 'story', detail: 'Chưa có câu chuyện được xác nhận.' } };
  const written = await write(kind, context);
  // The template cannot read a request: its answer would be the old text again, sent back as if it were changed.
  if (context.revision && written.writer === 'template') {
    return { result: invalid('revision', 'Chưa có mô hình cho bước viết nên chưa sửa theo yêu cầu được. Bật mô hình rồi cho chạy lại.'), generated: written.generated, written };
  }
  return { result: checkVideoOutput(kind, written.generated, context, written.writer), generated: written.generated, written };
}

/**
 * A story the checks stop whoever writes from it: it carries a price, a phone number or a banned phrase. The model
 * writer is not called for it; the template answers and fails the same checks at no cost.
 */
export const storyStops = (context: VideoContext) => Boolean(context.material &&
  (hasContactOrPrice(context.material.text) || bannedPhraseIn(context.material.text, context.knowledge.bannedPhrases)));

/** Lowercase syllables without punctuation, for comparing what a line says with what the story says. */
const syllables = (text: string) => text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/**
 * Syllables that say nothing particular about one story: function words, pronouns, and words any F&B story uses. A
 * detail of the story is two syllables in a row from it with at least one syllable not in this list.
 */
const plain = new Set(('anh chị em ông bà cô chú bác tôi mình bạn ta họ nó con cháu ba mẹ má cha người khách quán món ăn uống ' +
  'và với của cho là thì mà nên vì để từ tới đến ở trong ngoài trên dưới khi lúc hồi giờ ngày đêm sáng trưa chiều tối nay ' +
  'đã đang sẽ vẫn cũng còn mới rồi lại cứ hay đều chỉ rất lắm quá thật có không chưa được bị phải muốn biết nói bảo ' +
  'này kia đó ấy nào gì sao thế vậy nhé nha ạ à ơi một hai ba bốn năm mười nhiều ít các những mỗi cả ai đây ra vào lên xuống ' +
  'làm thấy đi về ghé thử').split(' '));
const pairs = (text: string) => {
  const words = syllables(text);
  return new Set(words.slice(1).map((word, index) => [words[index], word]).filter((pair) => pair.some((word) => !plain.has(word))).map((pair) => pair.join(' ')));
};
/** True when the line keeps at least one detail of the story: a name, a dish, a thing that happened. */
export const keepsStoryDetail = (line: string, story: string) => {
  const told = pairs(line);
  return [...pairs(story)].some((pair) => told.has(pair));
};
/**
 * What the model may say with a number: the price as an amount, and any number in the story, the plan or the shop's
 * address. A number from nowhere (opening hours, a discount, a year) is a fact the shop never gave.
 */
const knownNumbers = (context: VideoContext, use: 'words' | 'shoot') => new Set([
  ...(context.facts.priceVnd === null ? [] : [String(context.facts.priceVnd), String(context.facts.priceVnd / 1000)]),
  ...[context.material?.text ?? '', context.plan.keyMessage, context.plan.topic, context.facts.address ?? '', context.facts.dish, context.facts.note ?? ''].flatMap(numbersIn),
  // A caption or a brief may repeat what the passed script says.
  ...(context.script?.beats ?? []).flatMap((beat) => numbersIn(beat.line)),
  // The shop's voice is staff-entered and may say how long it has been open.
  ...Object.values(context.knowledge.voice?.payload ?? {}).flatMap((value) => numbersIn(String(value))),
  // So are the shop's confirmed facts, such as its opening hours.
  ...(context.knowledge.memory ?? []).flatMap((fact) => numbersIn(fact.text)),
  // What the owner says in a change they ask for; money and phone numbers are still checked apart.
  ...numbersIn(context.revision?.request ?? ''),
  // And what its profile says, as far as this step reads it.
  ...answersFor(context.knowledge.answers, use).flatMap((row) => numbersIn(row.text)),
  ...(use === 'words' ? strategyFor(context.knowledge.strategy, 'words').flatMap((row) => numbersIn(row.text)) : []),
]);
/** The first number in the texts that the shop, the plan, the story or the script never gave. */
const unknownNumber = (texts: string[], context: VideoContext, use: 'words' | 'shoot' = 'words') => {
  const known = knownNumbers(context, use);
  return texts.flatMap(numbersIn).find((value) => !known.has(value));
};
/** Money, a phone number or an address other than the shop's: its price and address may be said, as the template's visit line does. */
const priceOrContactIn = (line: string, context: VideoContext) => {
  const { priceVnd, address } = context.facts;
  const text = line.normalize('NFC').split(address?.normalize('NFC') ?? '\0').join('');
  if (priceVnd === null) return hasContactOrPrice(text);
  const amount = String(priceVnd).replace(/(\d)(?=(\d{3})+$)/g, '$1.');
  const thousands = String(priceVnd / 1000);
  const said = new RegExp(`(?:${amount.replace(/\./g, '[.,]?')}|${thousands})\\s*(?:₫|đồng|vnd|k|nghìn|ngàn)(?![\\p{L}\\p{N}])`, 'giu');
  return hasContactOrPrice(text.replace(said, ''));
};

/**
 * The checks of a script from the model (plan 8.3). Everything the template writer is held to stays, except matching
 * the template word for word: the story beat must keep a detail of the story, the lines may not bring money, phone
 * numbers or numbers the shop never gave, and the story the owner told may not carry a price or a banned phrase.
 */
function checkModelScript(script: VideoScript, context: VideoContext): Result | null {
  const story = context.material?.text ?? '';
  const lines = script.beats.map((beat) => beat.line);
  if (lines.some((value) => priceOrContactIn(value, context))) return invalid('hard_rule', 'Kịch bản không được nêu giá khác giá của thương hiệu, hay số điện thoại.');
  const unknown = unknownNumber(lines, context);
  if (unknown) return invalid('fact_match', `Kịch bản có con số ${unknown} không có trong hồ sơ hay câu chuyện.`);
  if (!keepsStoryDetail(script.beats[1].line, story)) return invalid('story', 'Nhịp câu chuyện phải giữ ít nhất một chi tiết của câu chuyện thật của thương hiệu.');
  return null;
}

export function checkVideoOutput(kind: GenerationJobKind, raw: unknown, context: VideoContext, writer: Writer = 'template'): Result {
  if (!templateFor(context)) return invalid('knowledge', 'Chưa có khung kịch bản video đang dùng cho thương hiệu này.');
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
          ? invalid('hard_rule', 'Câu chuyện đã có xác nhận trong hồ sơ.')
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
      const byModel = writer !== 'template';
      if (script.keyMessage !== context.plan.keyMessage || script.personaName !== context.plan.personaName ||
          script.materialRefs[0] !== context.material?.id || (!byModel && script.beats[1].line !== expected[1].line)) {
        return invalid('hard_rule', 'Thông điệp, người kể và câu chuyện phải khớp với kế hoạch và chất liệu đã xác nhận.');
      }
      if (JSON.stringify(script.facts) !== JSON.stringify(videoFactsSchema.parse(context.facts)) ||
          (!byModel && (script.beats[0].line !== expected[0].line || script.beats[2].line !== expected[2].line)) ||
          hasContactOrPrice(context.material.text)) {
        return invalid('fact_match', 'Tên món, giá và địa chỉ phải khớp hồ sơ.');
      }
      // The template quotes the story, so a banned phrase in it shows in the lines; the model may write around it, but
      // the story the owner told is the same either way and a sample expects the same answer from both writers.
      const banned = bannedIn(context, [...script.beats.map((beat) => beat.line), ...(byModel ? [context.material.text] : [])]);
      if (banned) return banned;
      return (byModel && checkModelScript(script, context)) || pass(script);
    }
    case 'caption_write': {
      const parsed = videoCaptionSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Caption hoặc hashtag vượt giới hạn.');
      if (writer !== 'template') {
        // The model writes its own caption (plan 8.5): it keeps the team's hashtags and the dish, and brings no other
        // price, phone number or number the shop never gave.
        const text = parsed.data.caption;
        const tags = new Set(parsed.data.hashtags.map((tag) => tag.toLowerCase()));
        if (templateOf(context).hashtags.some((tag) => !tags.has(tag.toLowerCase()))) return invalid('hard_rule', 'Caption phải giữ hashtag của đội.');
        // A topic is what the post talks about, not a name to quote.
        if (context.facts.kind !== 'topic' && !text.normalize('NFC').toLowerCase().includes(context.facts.dish.normalize('NFC').toLowerCase())) return invalid('fact_match', `Caption phải nêu đúng tên ${itemKindLabels[context.facts.kind].toLowerCase()}.`);
        if (priceOrContactIn(text, context)) return invalid('hard_rule', 'Caption không được nêu giá khác giá của thương hiệu, hay số điện thoại.');
        const unknown = unknownNumber([text], context);
        if (unknown) return invalid('fact_match', `Caption có con số ${unknown} không có trong hồ sơ, câu chuyện hay kịch bản.`);
      } else if (parsed.data.caption !== caption(context)) return invalid('fact_match', 'Caption phải giữ thông điệp và dữ kiện trong kịch bản.');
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
      // What the code sets must be what the script says and fit the shot, whoever wrote the brief.
      if (shots.some((shot, index) => (shot.voice !== undefined && shot.voice !== context.script?.beats[index].line)
        || (shot.textTo !== undefined && shot.textTo > shot.seconds) || (shot.textFrom !== undefined && shot.textTo !== undefined && shot.textFrom >= shot.textTo))) {
        return invalid('hard_rule', 'Lời nói và thời điểm hiện chữ phải khớp kịch bản và độ dài cảnh.');
      }
      if (parsed.data.format && parsed.data.format.seconds !== shots.reduce((sum, shot) => sum + shot.seconds, 0)) return invalid('hard_rule', 'Độ dài video phải bằng tổng các cảnh.');
      // The writer chooses what to film, the angle, the sound and what to prepare (plan 8.5); each is held to the same rules as the description.
      const written = [
        ...shots.flatMap((shot) => [shot.description, shot.camera, shot.transition]), parsed.data.music, ...(parsed.data.extras ?? []), ...(parsed.data.needs ?? []),
      ].filter((text): text is string => text !== undefined);
      // The template's own lines name the dish, which can carry a number, so only a writer's words are checked for prices and numbers.
      if (writer !== 'template' && written.some((text) => hasContactOrPrice(text))) return invalid('fact_match', 'Thông tin trên brief quay và dựng phải khớp kịch bản.');
      const unknown = writer !== 'template' ? unknownNumber(written, context, 'shoot') : undefined;
      if (unknown) return invalid('fact_match', `Brief quay và dựng có con số ${unknown} không có trong hồ sơ, câu chuyện hay kịch bản.`);
      return bannedIn(context, written) ?? pass(parsed.data);
    }
  }
}
