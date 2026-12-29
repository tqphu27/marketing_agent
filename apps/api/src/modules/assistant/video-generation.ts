import { answersFor, type AnswerItem } from '../knowledge/brand-answers';
import { Injectable } from '@nestjs/common';
import {
  defaultOpenQuestion, defaultOpenTemplate, defaultVoice, itemKindLabels, knowledgeSlots, missingVideoMaterialSchema, renderTemplate, requiredPlaceholdersIn, scriptLimits, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema,
  type KnowledgeRef, type QuestionSetPayload, type ScriptTemplatePayload, type TemplatePlaceholder,
  type VideoCaption, type VideoEditSpec, type VideoFacts, type VideoPlan, type VideoScript, type VoicePayload,
} from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import type { Writer } from '@campaign/shared';
import type { ModelUsage } from '../knowledge/model-client';
import { strategyFor, type StrategyItem } from '../knowledge/strategy';
import { shopClaimIn, shopClaimWhy } from '../knowledge/shop-claims';
import { bannedPhraseIn, bannedReason, hasContactOrPrice, numbersIn } from '../knowledge/text-rules';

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
  /** What the rules in force say, for whoever writes. Missing in snapshots taken before 24/12/2026. */
  ruleTexts?: string[];
  refs: KnowledgeRef[];
  /** Instructions for the model writer (plan 9c). Missing in snapshots taken before 9c; the writer then uses the default. */
  prompts?: Record<string, { text: string; ref: KnowledgeRef }>;
  /**
   * What the model writer reads as suggestions (plan 8.2, 5b): a few principles, formulas and concept patterns, up to two
   * examples, and the few that suit a caption or a brief. The template filler ignores them. Missing in snapshots taken before 5b;
   * `formulas`, `caption` and `shoot` in those before 24/12/2026.
   */
  writing?: { principles: WritingItem[]; concepts: WritingItem[]; exemplars: WritingItem[]; formulas?: WritingItem[]; caption?: WritingItem[]; shoot?: WritingItem[] };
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
  /** The brand's name, whose numbers ("Spa 24h") are no claim. Missing in snapshots taken before 25/12/2026. */
  brandName?: string;
  material: { id: string; text: string } | null;
  script: VideoScript | null;
  knowledge: VideoKnowledge;
  /** Set while a delivered post is being changed: what the owner asked, the version they have, why the last try failed. */
  revision?: Revision;
  /** Set when this step's last answer was not good enough: what was wrong with it, and what it said. */
  retry?: { problem: string; previous?: string };
};
export type Revision = {
  request: string; lines: string[]; caption: string; hashtags: string[]; shots: string[]; problem?: string;
  /** How the version they have is built, so a rewrite keeps it. Missing in snapshots taken before 24/12/2026. */
  format?: VideoScript['format']; beats?: { section: string; seconds: number }[];
  frames?: { beat: number | null; seconds: number; onScreen: string }[];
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
/** The main template for a dish it can be filled for; the open one otherwise, also in a trade nobody has written a template for. */
export function templateFor({ facts, knowledge }: VideoContext): ScriptTemplatePayload {
  if (facts.kind === 'dish' && knowledge.template && fillable(knowledge.template, facts)) return knowledge.template;
  return knowledge.open?.template ?? defaultOpenTemplate;
}
export const questionFor = ({ facts, knowledge }: VideoContext): QuestionSetPayload =>
  (facts.kind === 'dish' ? knowledge.question : null) ?? knowledge.open?.question ?? defaultOpenQuestion;
/**
 * What this post really read: the open versions in place of the main ones when those were used. A model or an outside app
 * never reads the three-beat template or its question; what it did read comes with what it wrote.
 */
export function knowledgeRefsFor(context: VideoContext, writer: Writer = 'template'): KnowledgeRef[] {
  const { knowledge } = context;
  if (writer !== 'template') {
    const templates: string[] = [knowledgeSlots.storyScript, knowledgeSlots.openScript, knowledgeSlots.storyQuestion, knowledgeSlots.openQuestion];
    return knowledge.refs.filter((ref) => !templates.includes(ref.key));
  }
  const swaps = [
    { key: knowledgeSlots.storyScript as string, open: templateFor(context) !== knowledge.template, ref: knowledge.open?.templateRef },
    { key: knowledgeSlots.storyQuestion as string, open: questionFor(context) !== knowledge.question, ref: knowledge.open?.questionRef },
  ].filter((swap) => swap.open);
  return [...knowledge.refs.filter((ref) => !swaps.some((swap) => swap.key === ref.key)), ...swaps.flatMap((swap) => swap.ref ?? [])];
}
const beatsOf = (context: VideoContext): VideoScript['beats'] => templateFor(context).beats.map((beat) => ({ ...beat, line: renderTemplate(beat.line, values(context)) }));
const caption = (context: VideoContext) => renderTemplate(templateFor(context).caption, values(context));
/** The template's shot for a part of any script: its first for the opening, its last for the ending, its middle one between. */
const frameOf = (context: VideoContext, index: number, count: number) => {
  const { shots } = templateFor(context);
  return shots[index === 0 ? 0 : index === count - 1 ? 2 : 1];
};
const onScreen = (context: VideoContext, slot: 'dish' | 'persona' | 'address') =>
  slot === 'dish' ? context.facts.dish : slot === 'persona' ? context.plan.personaName : context.facts.address ?? context.facts.dish;

const defaultCameras = { first: 'Cận cảnh, ngang tầm mắt, máy giữ yên', middle: 'Trung cảnh, cầm tay nhẹ, người kể nhìn vào ống kính', last: 'Cận cảnh, máy giữ yên' };
const defaultMusic = 'Nhạc nền nhẹ, không lời, nhịp vừa; chọn trong thư viện nhạc của nền tảng, không dùng bài có bản quyền.';

/**
 * The words on screen for a shot whose writer gave none: what the post is about, or the address where the template shows
 * it. Never the teller's line ("Chị Hạnh, chủ …"), which would repeat over every shot of the middle part.
 */
const blankOnScreen = (context: VideoContext, slot: 'dish' | 'persona' | 'address') => onScreen(context, slot === 'persona' ? 'dish' : slot);

/** A shot as a writer gives it. `beat` is the part of the script it films, from 1; `seconds` how long it should run, before the parts are made to add up. */
export type ShotDraft = { description: string; camera?: string; onScreen?: string; beat?: number; seconds?: number };

/** Whole seconds of a part shared among its shots by what the writer asked for: at least one each, and they add up to the part. */
function shareSeconds(total: number, wanted: number[]) {
  const spare = total - wanted.length;
  const sum = wanted.reduce((left, right) => left + right, 0);
  if (sum === total) return wanted;
  const exact = wanted.map((value) => (spare * value) / sum);
  const shares = exact.map((value) => 1 + Math.floor(value));
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((left, right) => right.rest - left.rest || left.index - right.index);
  const left = total - shares.reduce((a, b) => a + b, 0);
  for (const { index } of order.slice(0, left)) shares[index] += 1;
  return shares;
}
/** Which part each shot films, from 0; null when the shots leave a part out, or are not in the script's order. */
export function beatsFilmed(shots: { beat?: number }[], count: number): number[] | null {
  const given = shots.filter((shot) => shot.beat !== undefined).length;
  if (!given) return shots.length === count ? shots.map((_, index) => index) : null;
  if (given !== shots.length) return null;
  const parts = shots.map((shot) => shot.beat! - 1);
  const inOrder = parts.every((part, index) => part === (parts[index - 1] ?? 0) || part === (parts[index - 1] ?? -1) + 1);
  return inOrder && parts[0] === 0 && parts.at(-1) === count - 1 ? parts : null;
}

/**
 * The whole brief from what to film in each shot. The code sets what the script already decides: the line said over each
 * part (the script's own), how long its shots run together, when the words on screen show, how the shots join, and the frame.
 * What a writer chose is kept; whatever it leaves out takes the default. Null when the shots do not cover the script.
 */
export function briefOf(
  context: VideoContext, script: VideoScript, drafts: ShotDraft[], extra: { music?: string; extras?: string[]; needs?: string[] } = {},
): VideoEditSpec | null {
  const parts = beatsFilmed(drafts, script.beats.length);
  if (!parts || script.beats.some((beat, index) => parts.filter((part) => part === index).length > beat.seconds)) return null;
  const seconds = script.beats.flatMap((beat, index) => shareSeconds(beat.seconds, drafts.filter((_, at) => parts[at] === index).map((draft) => draft.seconds ?? 1)));
  const last = drafts.length - 1;
  const shots = drafts.map((draft, index) => ({
    description: draft.description, onScreen: draft.onScreen ?? blankOnScreen(context, frameOf(context, parts[index], script.beats.length).onScreen), seconds: seconds[index],
    camera: draft.camera ?? (index === 0 ? defaultCameras.first : index === last ? defaultCameras.last : defaultCameras.middle),
    ...(parts[index] === parts[index - 1] ? {} : { voice: script.beats[parts[index]].line }),
    textFrom: seconds[index] > 1 ? 0.5 : 0, textTo: seconds[index],
    transition: index < last ? 'Cắt thẳng sang cảnh sau' : 'Giữ khung hình đến hết video', beat: parts[index] + 1,
  }));
  const kind = itemKindLabels[context.facts.kind].toLowerCase();
  const needs = context.facts.kind === 'topic' ? [`${context.plan.personaName} có mặt để kể`] : [
    `${kind} ${context.facts.dish} sẵn sàng để quay, sạch và đủ sáng`, `${context.plan.personaName} có mặt để kể`,
    ...(context.facts.address ? ['Bảng hiệu hoặc cửa vào để quay chữ địa chỉ'] : []),
  ];
  return {
    shots, format: { ratio: '9:16', width: 1080, height: 1920, seconds: script.beats.reduce((sum, beat) => sum + beat.seconds, 0) },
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
      case 'caption_write': return { caption: caption(context), hashtags: templateFor(context).hashtags } satisfies VideoCaption;
      case 'edit_spec_write': {
        const script = context.script;
        if (!script) throw new Error('Kịch bản phải được lưu trước khi lên shot list.');
        // One shot for each part, however many the script has: a script from a model may be filmed by the template.
        return briefOf(context, script, script.beats.map((_, index) => {
          const frame = frameOf(context, index, script.beats.length);
          return { description: frame.description, onScreen: onScreen(context, frame.onScreen) };
        })) satisfies VideoEditSpec | null;
      }
    }
  }
}

type Result =
  | { status: 'passed'; output: VideoPlan | VideoScript | VideoCaption | VideoEditSpec }
  | { status: 'needs_input'; rule: 'story'; detail: string; /** The writer's own question; without one the published question is asked. */ question?: string }
  | { status: 'failed'; rule: 'schema' | 'hard_rule' | 'fact_match' | 'story' | 'judge' | 'revision'; detail: string };

const invalid = (rule: Extract<Result, { status: 'failed' }>['rule'], detail: string): Result => ({ status: 'failed', rule, detail });
const pass = (output: Extract<Result, { status: 'passed' }>['output']): Result => ({ status: 'passed', output });

const bannedIn = (context: VideoContext, texts: string[]) => {
  for (const value of texts) {
    const phrase = bannedPhraseIn(value, context.knowledge.bannedPhrases);
    if (phrase) return invalid('hard_rule', `Có cụm từ bị cấm «${phrase}»: ${bannedReason(phrase)}.`);
  }
  return null;
};

/** How the shop works, said by a writer, when neither its profile, its story nor its own request says so. */
const claimedByNobody = (context: VideoContext, texts: string[]) => {
  const told = [
    context.material?.text, context.facts.dish, context.facts.note, context.revision?.request,
    ...(context.knowledge.answers ?? []).map((row) => row.text), ...(context.knowledge.memory ?? []).map((row) => row.text),
    // A caption or a brief may repeat what the passed script says.
    ...(context.script?.beats ?? []).map((beat) => beat.line),
  ];
  for (const value of texts) {
    const claim = shopClaimIn(value, told, context.brandName);
    if (claim) return invalid('fact_match', `Câu «${claim}» ${shopClaimWhy}; bỏ hoặc viết lại chỉ theo điều đã có.`);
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
 * One step as the pipeline runs it: the writer, then the checks. The template needs a story and says so; a model or an
 * outside app picks a format first and asks only when that format needs something nobody has told. The workflow and the
 * trials on sample posts both call this, so a trial tells what a real post would get. The workflow calls it outside any
 * transaction: a model call takes seconds.
 */
export async function runVideoStep(write: StepWriter, kind: GenerationJobKind, context: VideoContext): Promise<{ result: Result; generated?: unknown; written?: Written }> {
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
/** True when a story has anything particular to keep; a short answer such as "có, từ lâu rồi" has not. */
const hasDetail = (story: string) => pairs(story).size > 0;
/** Counting the parts of a list ("3 bước", "cách 2", "top 5") claims nothing about the brand, up to ten. */
const listWords = 'bước|cách|điều|mẹo|lý do|lí do|câu|câu hỏi|dấu hiệu|tiêu chí|lỗi|ý|phần|gợi ý|hạng';
const listCount = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${listWords})\\s+(?:10|[1-9])(?![\\p{L}\\p{N}]|[.,]\\d)|top\\s+(?:10|[3-9])(?![\\p{L}\\p{N}]|[.,]\\d)|(?:10|[1-9])\\s+(?:${listWords})(?![\\p{L}\\p{N}]))`, 'giu');
const claimedNumbers = (text: string) => numbersIn(text.normalize('NFC').replace(listCount, ' '));
/**
 * What the model may say with a number: the price as an amount, and any number in the story, the plan, the shop's
 * address or a name (the brand's, the teller's, the dish's). A number from nowhere (opening hours, a discount, a year) is
 * a fact the shop never gave.
 */
const knownNumbers = (context: VideoContext, use: 'words' | 'shoot') => new Set([
  ...(context.facts.priceVnd === null ? [] : [String(context.facts.priceVnd), String(context.facts.priceVnd / 1000)]),
  ...[context.material?.text ?? '', context.plan.keyMessage, context.plan.topic, context.plan.personaName, context.brandName ?? '', context.facts.address ?? '', context.facts.dish, context.facts.note ?? ''].flatMap(numbersIn),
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
  return texts.flatMap(claimedNumbers).find((value) => !known.has(value));
};
/** Money, a phone number or an address other than the shop's: its price and address may be said, as the template's visit line does. */
/**
 * The line without the brand's own address. People say the start of it ("12 Võ Văn Ngân, Linh Chiểu") without the city or
 * district, so every leading part, cut at a comma, is the address too. Longest first; a part too short to name a place is not.
 */
const withoutAddress = (line: string, address: string | null | undefined) => {
  if (!address) return line;
  const parts = address.normalize('NFC').split(',');
  const prefixes = parts.map((_, index) => parts.slice(0, parts.length - index).join(',').trim()).filter((value, index) => index === 0 || value.length >= 10);
  return prefixes.reduce((text, prefix) => text.split(prefix).join(''), line);
};
const priceOrContactIn = (line: string, context: VideoContext) => {
  const { priceVnd, address } = context.facts;
  const text = withoutAddress(line.normalize('NFC'), address);
  if (priceVnd === null) return hasContactOrPrice(text);
  const amount = String(priceVnd).replace(/(\d)(?=(\d{3})+$)/g, '$1.');
  const thousands = String(priceVnd / 1000);
  const said = new RegExp(`(?:${amount.replace(/\./g, '[.,]?')}|${thousands})\\s*(?:₫|đồng|vnd|k|nghìn|ngàn)(?![\\p{L}\\p{N}])`, 'giu');
  return hasContactOrPrice(text.replace(said, ''));
};

/**
 * The checks of a script from a model or an outside app (plan 8.3). The format, the number of parts and their lengths are
 * the writer's, within `scriptLimits`; what stays is what may be said. The lines may not bring money, phone numbers or
 * numbers the brand never gave, and when the owner told something for this post, some part keeps a detail of it.
 */
function checkModelScript(script: VideoScript, context: VideoContext): Result | null {
  const lines = script.beats.map((beat) => beat.line);
  const seconds = script.beats.reduce((sum, beat) => sum + beat.seconds, 0);
  if (seconds < scriptLimits.minSeconds || seconds > scriptLimits.maxSeconds) return invalid('hard_rule', `Video dài ${seconds} giây; cần từ ${scriptLimits.minSeconds} đến ${scriptLimits.maxSeconds} giây.`);
  if (script.beats[0].seconds > scriptLimits.openingSeconds) return invalid('hard_rule', `Đoạn mở đầu phải gây chú ý trong ${scriptLimits.openingSeconds} giây đầu.`);
  if (syllables(lines.join(' ')).length > seconds * scriptLimits.syllablesPerSecond) return invalid('hard_rule', `Lời nói quá dài so với ${seconds} giây.`);
  const said = [...lines, ...script.beats.map((beat) => beat.section), script.format?.name ?? ''];
  if (said.some((value) => priceOrContactIn(value, context))) return invalid('hard_rule', 'Kịch bản không được nêu giá hay địa chỉ khác hồ sơ, hay số điện thoại.');
  const unknown = unknownNumber(said, context);
  if (unknown) return invalid('fact_match', `Kịch bản có con số ${unknown} không có trong hồ sơ hay câu chuyện.`);
  const invented = claimedByNobody(context, said);
  if (invented) return invented;
  const story = context.material?.text;
  if (story && hasDetail(story) && !lines.some((value) => keepsStoryDetail(value, story))) return invalid('story', 'Kịch bản phải giữ ít nhất một chi tiết của điều thật mà thương hiệu đã kể.');
  return null;
}

export function checkVideoOutput(kind: GenerationJobKind, raw: unknown, context: VideoContext, writer: Writer = 'template'): Result {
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
        if (context.material) return invalid('hard_rule', 'Câu chuyện đã có xác nhận trong hồ sơ.');
        const { reason, question } = missing.data.insufficient_material;
        // A question with a price or a banned phrase in it is not one to show the owner; the published one is asked instead.
        const usable = question && !hasContactOrPrice(question) && !bannedPhraseIn(question, context.knowledge.bannedPhrases);
        return { status: 'needs_input', rule: 'story', detail: reason, ...(usable ? { question } : {}) };
      }
      const parsed = videoScriptSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Kịch bản thiếu đoạn, thiếu lời hoặc sai tham chiếu chất liệu.');
      const script = parsed.data;
      const byModel = writer !== 'template';
      const material = context.material;
      // A story told by nobody would be made up. Scripts with no format are the three-beat ones, which always tell one.
      if (byModel && !material && (script.format?.kind ?? 'story') === 'story') return { status: 'needs_input', rule: 'story', detail: 'Bài kể chuyện cần một chuyện thật.' };
      if (!byModel) {
        const expected = beatsOf(context);
        const template = templateFor(context);
        const duration = script.beats.reduce((sum, beat) => sum + beat.seconds, 0);
        if (script.beats.length !== expected.length || script.beats.some((beat, index) => beat.section !== expected[index].section || beat.seconds !== expected[index].seconds) ||
            duration < template.duration.min || duration > template.duration.max) {
          return invalid('hard_rule', `Kịch bản phải theo khung: hook ${expected[0].seconds} giây, tổng ${template.duration.min}–${template.duration.max} giây.`);
        }
        if (!material || script.materialRefs[0] !== material.id || script.beats[1].line !== expected[1].line) return invalid('hard_rule', 'Câu chuyện phải khớp với chất liệu đã xác nhận.');
        if (script.beats[0].line !== expected[0].line || script.beats[2].line !== expected[2].line) return invalid('fact_match', 'Tên, giá và địa chỉ phải khớp hồ sơ.');
      }
      // What was told after the script was written, for another post with the same story, does not undo it.
      if (script.keyMessage !== context.plan.keyMessage || script.personaName !== context.plan.personaName || (script.materialRefs[0] && script.materialRefs[0] !== material?.id)) {
        return invalid('hard_rule', 'Thông điệp, người kể và câu chuyện phải khớp với kế hoạch và chất liệu đã xác nhận.');
      }
      if (JSON.stringify(script.facts) !== JSON.stringify(videoFactsSchema.parse(context.facts)) || (material && hasContactOrPrice(material.text))) {
        return invalid('fact_match', 'Tên, giá và địa chỉ phải khớp hồ sơ.');
      }
      // The template quotes the story, so a banned phrase in it shows in the lines; the model may write around it, but
      // the story the owner told is the same either way and a sample expects the same answer from both writers.
      const banned = bannedIn(context, [...script.beats.flatMap((beat) => [beat.section, beat.line]), script.format?.name ?? '', ...(byModel && material ? [material.text] : [])]);
      if (banned) return banned;
      return (byModel && checkModelScript(script, context)) || pass(script);
    }
    case 'caption_write': {
      const parsed = videoCaptionSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Caption hoặc hashtag vượt giới hạn.');
      if (writer !== 'template') {
        // The model writes its own caption and picks its own hashtags (plan 8.5). It need not name what the post
        // is about; it brings no other price, phone number or number the brand never gave.
        const text = parsed.data.caption;
        if (priceOrContactIn(text, context)) return invalid('hard_rule', 'Caption không được nêu giá hay địa chỉ khác hồ sơ, hay số điện thoại.');
        if (parsed.data.hashtags.some((tag) => hasContactOrPrice(tag.replace(/[#_]/g, ' ')))) return invalid('hard_rule', 'Hashtag không được có giá hay số điện thoại.');
        const unknown = unknownNumber([text], context);
        if (unknown) return invalid('fact_match', `Caption có con số ${unknown} không có trong hồ sơ, câu chuyện hay kịch bản.`);
        const invented = claimedByNobody(context, [text]);
        if (invented) return invented;
      } else if (parsed.data.caption !== caption(context)) return invalid('fact_match', 'Caption phải giữ thông điệp và dữ kiện trong kịch bản.');
      return bannedIn(context, [parsed.data.caption, ...parsed.data.hashtags]) ?? pass(parsed.data);
    }
    case 'edit_spec_write': {
      const parsed = videoEditSpecSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Brief quay và dựng thiếu cảnh.');
      const { shots } = parsed.data;
      const beats = context.script?.beats ?? [];
      const parts = beatsFilmed(shots, beats.length);
      if (!parts || beats.some((beat, index) => shots.reduce((sum, shot, at) => sum + (parts[at] === index ? shot.seconds : 0), 0) !== beat.seconds)) {
        return invalid('hard_rule', 'Các cảnh quay phải đủ mọi đoạn, đúng thứ tự và khớp thời lượng của kịch bản.');
      }
      if (shots.some((shot) => hasContactOrPrice(shot.description))) return invalid('fact_match', 'Mô tả cảnh không được có giá, số điện thoại hay địa chỉ.');
      if (writer === 'template') {
        if (shots.some((shot, index) => shot.onScreen !== onScreen(context, frameOf(context, parts[index], beats.length).onScreen))) return invalid('fact_match', 'Thông tin trên brief quay và dựng phải khớp kịch bản.');
      } else {
        // The words on screen are the writer's, held to what the script may say.
        const words = shots.map((shot) => shot.onScreen);
        if (words.some((text) => priceOrContactIn(text, context))) return invalid('fact_match', 'Chữ trên màn hình không được nêu giá hay địa chỉ khác hồ sơ, hay số điện thoại.');
        const unknown = unknownNumber(words, context);
        if (unknown) return invalid('fact_match', `Chữ trên màn hình có con số ${unknown} không có trong hồ sơ, câu chuyện hay kịch bản.`);
        const banned = bannedIn(context, words) ?? claimedByNobody(context, words);
        if (banned) return banned;
      }
      // What the code sets must be what the script says and fit the shot, whoever wrote the brief.
      if (shots.some((shot, index) => (shot.voice !== undefined && shot.voice !== beats[parts[index]].line)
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
