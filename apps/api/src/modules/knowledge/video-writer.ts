import { healthClaimMarker, healthClaimRule } from './health-claims';
import { shopClaimRule } from './shop-claims';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  beatLabel, itemKindLabels, knowledgeSlots, postFormatLabels, postFormatName, postFormats, postFormatSchema, promptKeyOf, scriptLimits, videoCaptionSchema, videoEditSpecSchema, videoScriptSchema, voiceFieldLabels,
  type AiRouteValue, type KnowledgeRef, type RoutableAiTask, type VideoScript,
} from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import { z } from 'zod';
import { briefOf, storyStops, templateFor, type StepWriter, type VideoContext, type VideoGenerator, type VideoKnowledge, type WritingItem, type Written } from '../assistant/video-generation';
import { AiRouteService } from './ai-routes';
import { answersBlock, answersFor } from './brand-answers';
import { buildPrompt } from './context-builder';
import { strategyBlock, strategyFor } from './strategy';
import { MODEL_CLIENT, ModelWriteError, type ModelClient, type ModelProvider, type ModelUsage } from './model-client';

/** The writer picks the format, how many parts there are, how long each runs and what is said; the code adds the plan's facts. */
const scriptJsonSchema = {
  type: 'object',
  properties: {
    needs: { type: 'string', description: 'Để trống khi viết được ngay. Chỉ khi kiểu bài hợp nhất cần một chuyện hay thông tin thật mà dữ liệu chưa có: ghi đúng một câu hỏi ngắn cho chủ, gọi "bạn", và để beats trống.' },
    format: { type: 'string', enum: [...postFormats], description: `Kiểu bài: ${postFormats.map((kind) => `${kind} ${postFormatLabels[kind].toLowerCase()}`).join(', ')}.` },
    formatName: { type: 'string', description: 'Tên kiểu bài bằng tiếng Việt khi format là other; kiểu khác thì để trống.' },
    beats: {
      type: 'array', description: `Các đoạn theo thứ tự, từ ${scriptLimits.minBeats} đến ${scriptLimits.maxBeats} đoạn; đoạn đầu là mở đầu.`,
      items: {
        type: 'object', required: ['section', 'seconds', 'line'], additionalProperties: false,
        properties: {
          section: { type: 'string', description: 'Tên ngắn của đoạn, nói đoạn này làm gì, ví dụ "Mở đầu", "Bước 1", "Khác nhau ở đâu". Dưới 60 ký tự.' },
          seconds: { type: 'integer', description: 'Độ dài của đoạn, tính bằng giây.' },
          line: { type: 'string', description: 'Lời nói trong đoạn.' },
        },
      },
    },
  },
  required: ['needs', 'format', 'formatName', 'beats'],
  additionalProperties: false,
} as const;
const line = z.string().trim().min(1).max(1200);
const scriptSchema = z.object({
  needs: z.string().trim().max(300).default(''), format: postFormatSchema, formatName: z.string().trim().max(60).default(''),
  beats: z.array(z.object({ section: z.string().trim().min(1).max(60), seconds: z.int().positive(), line })).max(scriptLimits.maxBeats).default([]),
});
/** The answer to a brief taken before formats were free: a line for each of the template's three parts. */
const linesSchema = z.object({ hook: line, story: line, visit: line });

const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;

/** The caption: its text and the hashtags the writer picks. */
const captionJsonSchema = {
  type: 'object',
  properties: {
    caption: { type: 'string', description: 'Caption đăng kèm video.' },
    hashtags: { type: 'array', items: { type: 'string' }, description: 'Không quá 5 hashtag, mỗi cái bắt đầu bằng # và không có dấu cách. Không cần thì để trống.' },
  },
  required: ['caption', 'hashtags'],
  additionalProperties: false,
} as const;
const captionSchema = z.object({ caption: z.string().trim().min(1).max(2000), hashtags: z.array(z.string().trim().regex(/^#[\p{L}\p{N}_]+$/u)).max(5) });

/** The brief: which part of the script each shot films, what to film and how. The code makes the lengths add up. */
const shotsJsonSchema = {
  type: 'object',
  properties: {
    shots: {
      type: 'array', description: `Các cảnh quay theo thứ tự, không quá ${scriptLimits.maxShots} cảnh. Đoạn nào của kịch bản cũng có ít nhất một cảnh.`,
      items: {
        type: 'object', required: ['beat', 'seconds', 'description', 'camera', 'onScreen'], additionalProperties: false,
        properties: {
          beat: { type: 'integer', description: 'Số của đoạn kịch bản mà cảnh này quay, tính từ 1.' },
          seconds: { type: 'integer', description: 'Độ dài của cảnh. Các cảnh của một đoạn cộng lại bằng độ dài đoạn đó.' },
          description: { type: 'string', description: 'Việc đang diễn ra trong cảnh, một hai câu.' },
          camera: { type: 'string', description: 'Góc máy và cỡ cảnh: cận, trung hay toàn; ngang tầm mắt, từ trên xuống hay từ bên; giữ yên hay cầm tay.' },
          onScreen: { type: 'string', description: 'Chữ hiện trên hình, vài chữ, dưới 80 ký tự.' },
        },
      },
    },
    music: { type: 'string', description: 'Âm thanh dưới video: kiểu nhạc, nhịp, có lời hay không.' },
    extras: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Tối đa 3 cảnh phụ có thể cắt xen nếu cảnh chính ngắn.' },
    needs: { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'Những thứ cần chuẩn bị trước khi quay: đồ vật, người, nơi.' },
  },
  required: ['shots', 'music', 'extras', 'needs'],
  additionalProperties: false,
} as const;
/** The prompt numbers the parts and a model sometimes copies a number back, which is not part of what to film. */
const shot = line.transform((text) => text.replace(/^(?:-\s*)?Cảnh\s*\d{1,2}\s*[:.–-]\s*/iu, '')).pipe(line);
/** A shot as a writer gives it: what to film with its part of the script, or, in an older app's answer, just what to film. */
const shotIn = z.union([
  shot.transform((description) => ({ description })),
  z.object({
    description: shot, camera: line.optional(), beat: z.int().positive().optional(), seconds: z.int().positive().optional(),
    onScreen: z.string().trim().max(300).transform((text) => text || undefined).optional(),
  }),
]);
const shotsSchema = z.object({
  shots: z.array(shotIn).min(1).max(scriptLimits.maxShots),
  music: line.optional(), extras: z.array(line).max(3).optional(), needs: z.array(line).max(6).optional(),
});

const list = (title: string, items?: WritingItem[]) => items?.length ? [title, ...items.map((item) => `- ${item.text.replace(/\n/g, '\n  ')}`)].join('\n') : null;

/** What the rules in force say and the phrases they ban, for every task that writes. */
export const rulesBlock = ({ ruleTexts, bannedPhrases }: Pick<VideoKnowledge, 'ruleTexts' | 'bannedPhrases'>) => [
  ruleTexts?.length ? `Luật của đội:\n${ruleTexts.map((text) => `- ${text}`).join('\n')}` : null,
  bannedPhrases.some((phrase) => phrase !== healthClaimMarker) ? `Không dùng các cụm từ: ${bannedPhrases.filter((phrase) => phrase !== healthClaimMarker).map((phrase) => `«${phrase}»`).join(', ')}.` : null,
  bannedPhrases.includes(healthClaimMarker) ? healthClaimRule : null,
  shopClaimRule,
].filter(Boolean).join('\n\n') || null;

/**
 * The script prompt, built by `buildPrompt` from named blocks. The instructions come from the knowledge store
 * (`prompt.script_write`); `rules` and the `knowledge:` blocks are the same for every post read with these knowledge
 * versions and form the cached part. Nothing about the post goes there, or the cache misses on every call. What the team
 * knows is offered as suggestions: with none of it, the writer still has the limits and the brand's own data.
 */
export function scriptPrompt(context: VideoContext) {
  const { writing } = context.knowledge;
  return buildPrompt('script_write', context.knowledge.prompts?.[promptKeyOf('script_write')], {
    rules: rulesBlock(context.knowledge),
    'knowledge:script': [
      `Khung cho phép: từ ${scriptLimits.minBeats} đến ${scriptLimits.maxBeats} đoạn, tổng ${scriptLimits.minSeconds}–${scriptLimits.maxSeconds} giây, đoạn mở đầu không quá ${scriptLimits.openingSeconds} giây.`,
      `Kiểu bài: ${postFormats.map((kind) => `${kind} (${postFormatLabels[kind].toLowerCase()})`).join(', ')}.`,
    ].join('\n'),
    'knowledge:formulas': list('Các cách dựng bài đội từng dùng, chỉ để tham khảo; chọn một, ghép, hoặc làm khác:', writing?.formulas),
    // Read by the model only (plan 8.2); missing in snapshots from before 5b.
    'knowledge:principles': list('Nguyên tắc của đội, dùng khi hợp với bài:', writing?.principles),
    'knowledge:concepts': list('Các công thức concept đội hay dùng:', writing?.concepts),
    'knowledge:exemplars': list('Bài mẫu đội thấy tốt (học cách viết, không chép ý hay dữ kiện):', writing?.exemplars),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'words'),
    brand_strategy: strategyBlock(context.knowledge.strategy, 'words'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_voice: voiceBlock(context),
    brand_lessons: lessonsBlock(context),
    brand_facts: list('Điều đội đã ghi nhớ về thương hiệu (đã được xác nhận; tôn trọng điều cần tránh, chỉ nhắc điều khác khi hợp với bài):', context.knowledge.memory),
    post: postBlock(context),
    revision: revisionBlock(context, (now) => [
      ...(now.format ? [`Kiểu bài: ${now.format.kind}${now.format.name ? ` (${now.format.name})` : ''}`] : []),
      ...now.lines.map((text, index) => {
        const beat = now.beats?.[index];
        return beat ? `${beatLabel(beat.section)} (${beat.seconds} giây): ${text}` : `Đoạn ${index + 1}: ${text}`;
      }),
    ].join('\n')),
    retry: retryBlock(context),
  }, askOf(context, context.material ? 'Chọn kiểu bài hợp nhất rồi viết kịch bản. Chủ thương hiệu đã kể điều cần kể, nên để needs trống.'
    : 'Chọn kiểu bài hợp nhất rồi viết kịch bản. Chưa có câu chuyện nào cho bài này: ưu tiên kiểu bài viết được từ dữ liệu đang có.'));
}

/** The brand's confirmed lessons (plan 7.2). Each may be about the script, the caption or the shots, so every writer gets them all. */
const lessonsBlock = ({ knowledge }: VideoContext) => list('Bài học từ các bài trước của thương hiệu (đã được xác nhận; dùng khi hợp với bài này và phần bạn đang viết):', knowledge.lessons);

/** The shop's voice (plan 7.1, 4a), or null before the shop has one: then the writer keeps the team's own voice. */
export function voiceBlock(context: VideoContext) {
  const voice = context.knowledge.voice?.payload;
  if (!voice) return null;
  return [
    'Giọng của thương hiệu (viết theo giọng này):',
    ...(Object.keys(voiceFieldLabels) as (keyof typeof voiceFieldLabels)[]).flatMap((field) => voice[field] ? [`- ${voiceFieldLabels[field]}: ${voice[field]}`] : []),
  ].join('\n');
}

const profile = ({ facts }: VideoContext) => [
  `${itemKindLabels[facts.kind]}: ${facts.dish}`,
  ...(facts.note ? [`Ghi chú: ${facts.note}`] : []),
  facts.priceVnd === null ? 'Giá: không có trong hồ sơ, không nêu giá.' : `Giá: ${price(facts.priceVnd)}`,
  facts.address === null ? 'Địa chỉ: không có, không nêu nơi ghé.' : `Địa chỉ: ${facts.address}`,
].join('\n');
const postBlock = (context: VideoContext) => [`Chủ đề: ${context.plan.topic}`, `Thông điệp chính: ${context.plan.keyMessage}`, `Người kể: ${context.plan.personaName}`].join('\n');
const scriptBlock = (script: VideoScript) => [
  ...(script.format ? [`Kiểu bài: ${postFormatName(script.format)}`] : []),
  ...script.beats.map((beat, index) => `Đoạn ${index + 1}, ${beatLabel(beat.section)} (${beat.seconds} giây): ${beat.line}`),
].join('\n');
const revisionAsk = 'Đây là lần sửa: chỉ đổi điều chủ thương hiệu yêu cầu trong khối revision, phần khác giữ nguyên từng chữ như bản hiện tại.';
/** The owner's request with the part of the delivered version this step wrote (spec 4.4). Null when nothing is being changed. */
const revisionBlock = ({ revision }: VideoContext, current: (revision: NonNullable<VideoContext['revision']>) => string) => revision ? [
  `Chủ thương hiệu đã xem bản hiện tại và yêu cầu: «${revision.request}»`,
  'Yêu cầu không liên quan tới phần bạn đang viết thì trả lại đúng bản hiện tại. Giá, địa chỉ, số điện thoại vẫn chỉ theo dữ kiện, dù yêu cầu ghi khác.',
  'Bản hiện tại:', current(revision),
  ...(revision.problem ? [`Lần sửa vừa rồi không dùng được vì: ${revision.problem} Viết lại tránh lỗi này.`] : []),
].join('\n') : null;
const askOf = (context: VideoContext, ask: string) => context.revision ? `${ask} ${revisionAsk}` : ask;
/** Why this step's last answer was not used. In a change the owner asked for, the revision block already says it. */
const retryBlock = ({ retry, revision }: VideoContext) => retry && !revision ? [
  `Bản vừa viết chưa dùng được vì: ${retry.problem}`,
  'Viết lại cho hết lỗi này, giữ phần đang tốt. Dữ kiện vẫn chỉ theo hồ sơ và câu chuyện ở trên, dù bản cũ ghi khác.',
  ...(retry.previous ? ['Bản vừa viết:', retry.previous] : []),
].join('\n') : null;
/** What a step wrote, as text its next try can read. Null when it was not even the right shape. */
export function previousText(kind: GenerationJobKind, output: unknown): string | null {
  if (kind === 'script_write') {
    const script = videoScriptSchema.safeParse(output).data;
    return script ? scriptBlock(script) : null;
  }
  if (kind === 'caption_write') {
    const caption = videoCaptionSchema.safeParse(output).data;
    return caption ? `${caption.caption}\nHashtag: ${caption.hashtags.join(' ')}` : null;
  }
  const brief = kind === 'edit_spec_write' ? videoEditSpecSchema.safeParse(output).data : null;
  return brief ? brief.shots.map((shot, index) => `- Đoạn ${shot.beat ?? index + 1}, ${shot.seconds} giây, chữ trên hình «${shot.onScreen}»: ${shot.description}`).join('\n') : null;
}

/** The brand's own hashtags, when staff wrote a template for this very brand; those of wider templates suit no brand in particular. */
function brandTags(context: VideoContext): { tags: string[]; ref: KnowledgeRef } | null {
  const ref = context.knowledge.refs.find((row) => row.level === 'brand' && row.key === knowledgeSlots.storyScript);
  const tags = context.knowledge.template?.hashtags ?? [];
  return ref && tags.length ? { tags, ref } : null;
}

/** The caption prompt (plan 8.5): the script that passed, a few principles that suit a caption, the brand's facts. */
export function captionPrompt(context: VideoContext) {
  if (!context.script) throw new Error('Thiếu kịch bản để viết caption.');
  const own = brandTags(context);
  return buildPrompt('caption_write', context.knowledge.prompts?.[promptKeyOf('caption_write')], {
    rules: rulesBlock(context.knowledge),
    'knowledge:caption': own ? `Hashtag thương hiệu này hay dùng, thêm khi hợp với bài: ${own.tags.join(' ')}` : null,
    'knowledge:principles': list('Nguyên tắc của đội, dùng khi hợp với bài:', context.knowledge.writing?.caption),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'words'),
    brand_strategy: strategyBlock(context.knowledge.strategy, 'words'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_voice: voiceBlock(context),
    brand_lessons: lessonsBlock(context),
    post: postBlock(context),
    script: scriptBlock(context.script),
    revision: revisionBlock(context, (now) => `${now.caption}\nHashtag: ${now.hashtags.join(' ')}`),
    retry: retryBlock(context),
  }, askOf(context, 'Viết caption và chọn hashtag cho video này.'));
}

/** The brief prompt (plan 8.5): the shots for each part of the script; what is said and how long each part runs are fixed. */
export function editSpecPrompt(context: VideoContext) {
  const { script } = context;
  if (!script) throw new Error('Thiếu kịch bản để lên brief quay và dựng.');
  return buildPrompt('edit_spec_write', context.knowledge.prompts?.[promptKeyOf('edit_spec_write')], {
    rules: rulesBlock(context.knowledge),
    'knowledge:edit_spec': `Khung cho phép: mỗi đoạn của kịch bản có từ một cảnh, cả video không quá ${scriptLimits.maxShots} cảnh, mỗi cảnh từ 1 giây.`,
    'knowledge:principles': list('Nguyên tắc của đội, dùng khi hợp với bài:', context.knowledge.writing?.shoot),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'shoot'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_lessons: lessonsBlock(context),
    post: postBlock(context),
    script: scriptBlock(script),
    revision: revisionBlock(context, (now) => now.shots.map((text, index) => {
      const frame = now.frames?.[index];
      return frame ? `- Đoạn ${frame.beat ?? index + 1}, ${frame.seconds} giây, chữ trên hình «${frame.onScreen}»: ${text}` : `- ${text}`;
    }).join('\n')),
    retry: retryBlock(context),
  }, askOf(context, 'Chia cảnh quay cho từng đoạn và viết mô tả cho mỗi cảnh.'));
}

/** Steps a route can send to a model; the rest are always the template's. */
const modelSteps = new Set<GenerationJobKind>(['script_write', 'caption_write', 'edit_spec_write']);
/**
 * Whether a step may go to the model at all: a script with no story does, since only some formats need one, but not one
 * whose story the checks would stop; a caption and a brief need the script that passed.
 */
const wanted = (kind: GenerationJobKind, context: VideoContext) => modelSteps.has(kind) &&
  (kind === 'script_write' ? !storyStops(context) : Boolean(context.script));

type Built = ReturnType<typeof buildPrompt>;
/** What a writer is asked for one step: the built prompt and the JSON shape of the answer. A model call, or an outside app's answer. */
type Ask = (task: RoutableAiTask, built: Built, schema: Record<string, unknown>, maxTokens: number) => Promise<{ data: unknown; usage?: ModelUsage }>;
/** The JSON shape an answer must have, by step. */
export const answerSchemas: Partial<Record<GenerationJobKind, Record<string, unknown>>> = {
  script_write: scriptJsonSchema, caption_write: captionJsonSchema, edit_spec_write: shotsJsonSchema,
};
const prompts: Partial<Record<GenerationJobKind, (context: VideoContext) => Built>> = {
  script_write: scriptPrompt, caption_write: captionPrompt, edit_spec_write: editSpecPrompt,
};

/** The model writer (plan GĐ5a). Which model writes, if any, comes from `ai_routes` (plan 9b). */
@Injectable()
export class VideoWriter {
  private readonly logger = new Logger('VideoWriter');
  private readonly warnedNoKey = new Set<ModelProvider>();

  constructor(
    private readonly routes: AiRouteService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /**
   * The writer the pipeline and the trials call for a brand (`null`: the route for all brands). A post with a story
   * the checks stop (a price, a phone number, a banned phrase) is never sent to the model: the template answers at no cost. A route to a provider the server
   * has no key for falls back to the template.
   */
  /**
   * Whether a step of this brand waits for an outside app (plan 9.9): its route is on, sends it to `mcp`, and the step
   * would go to a model at all.
   */
  async waitsForApp(kind: GenerationJobKind, context: VideoContext, brandId: string) {
    if (!wanted(kind, context)) return false;
    return (await this.routeFor(kind, context, brandId))?.executor === 'mcp';
  }

  /**
   * The route of a step. While a delivered post is being changed, a caption or brief step with no model of its own uses
   * the script's: the template cannot read what the owner asked.
   */
  async routeFor(kind: GenerationJobKind, context: Pick<VideoContext, 'revision'>, brandId: string | null) {
    const own = await this.routes.routeOf(kind as RoutableAiTask, brandId);
    return own ?? (context.revision && kind !== 'script_write' ? await this.routes.routeOf('script_write', brandId) : null);
  }

  /** What an outside app reads for a step (plan 9.9): the same instructions and blocks a model gets, and the answer's shape. */
  brief(kind: GenerationJobKind, context: VideoContext) {
    const build = prompts[kind];
    const schema = answerSchemas[kind];
    if (!build || !schema || !wanted(kind, context)) throw new Error(`Bước ${kind} không giao cho app ngoài.`);
    const built = build(context);
    return { system: built.system, prompt: built.prompt, reads: built.reads, schema };
  }

  /** An outside app's answer, put together and refs recorded exactly as a model's would be; checked as `mcp`. */
  async fromApp(generator: VideoGenerator, kind: GenerationJobKind, context: VideoContext, data: unknown): Promise<Written> {
    const ask: Ask = async () => ({ data });
    const written = kind === 'script_write' ? await this.writeScript(context, ask)
      : kind === 'caption_write' ? await this.writeCaption(context, ask)
        : kind === 'edit_spec_write' ? await this.writeEditSpec(context, ask) : null;
    if (!written) throw new Error(`Bước ${kind} không giao cho app ngoài.`);
    return { ...written, writer: 'mcp' };
  }

  forBrand(generator: VideoGenerator, brandId: string | null): StepWriter {
    return async (kind, context) => {
      const route = wanted(kind, context) ? await this.routeFor(kind, context, brandId) : null;
      return this.write(generator, kind, context, brandId, route);
    };
  }

  ready(provider: ModelProvider) {
    return this.client.readyFor(provider);
  }

  /**
   * The same writer with one task on a route that is not saved yet, for a route trial (plan 9d); the other steps keep
   * what the scope uses. `null` or a disabled route is the template.
   */
  withRoute(generator: VideoGenerator, brandId: string | null, task: RoutableAiTask, route: AiRouteValue | null): StepWriter {
    const saved = this.forBrand(generator, brandId);
    const used = route?.enabled ? route : null;
    return (kind, context) => (kind === task ? this.write(generator, kind, context, brandId, wanted(kind, context) ? used : null) : saved(kind, context));
  }

  private async write(generator: VideoGenerator, kind: GenerationJobKind, context: VideoContext, brandId: string | null, route: AiRouteValue | null): Promise<Written> {
    // A step routed to an outside app is waited for by the pipeline; anywhere else, such as a trial, the template writes it.
    if (route && route.executor !== 'mcp' && wanted(kind, context)) {
      if (this.client.readyFor(route.provider)) {
        const ask: Ask = (task, built, schema, maxTokens) => this.client.complete({
          task, brandId, provider: route.provider, model: route.model, system: built.system, prompt: built.prompt,
          schema, maxTokens, effort: route.effort, promptVersion: built.promptVersion, contextReads: built.reads,
        });
        if (kind === 'script_write') return this.writeScript(context, ask);
        if (kind === 'caption_write') return this.writeCaption(context, ask);
        if (kind === 'edit_spec_write') return this.writeEditSpec(context, ask);
      }
      if (!this.warnedNoKey.has(route.provider)) {
        this.logger.warn(`Bước ${kind} đang chọn ${route.provider} nhưng máy chủ chưa có khoá; tạm viết theo khung.`);
        this.warnedNoKey.add(route.provider);
      }
    }
    return { generated: generator.generate(kind, context), writer: 'template' };
  }

  private async writeScript(context: VideoContext, ask: Ask): Promise<Written> {
    const built = scriptPrompt(context);
    const reply = await ask('script_write', built, scriptJsonSchema, 16_000);
    // What the model read beyond every run's knowledge: its instructions and the writing knowledge that made it into the prompt.
    const writing = context.knowledge.writing;
    const read = new Set(built.reads);
    const refs = [
      ...(built.promptRef ? [built.promptRef] : []),
      ...(read.has('knowledge:formulas') ? writing?.formulas ?? [] : []),
      ...(read.has('knowledge:principles') ? writing?.principles ?? [] : []),
      ...(read.has('knowledge:concepts') ? writing?.concepts ?? [] : []),
      ...(read.has('knowledge:exemplars') ? writing?.exemplars ?? [] : []),
      ...(read.has('brand_lessons') ? context.knowledge.lessons ?? [] : []),
      ...(read.has('brand_facts') ? context.knowledge.memory ?? [] : []),
      ...answersFor(context.knowledge.answers, 'words'),
      ...strategyFor(context.knowledge.strategy, 'words'),
    ].map((item) => 'ref' in item ? item.ref : item);
    const written = (generated: unknown): Written => ({ generated, writer: 'model', usage: reply.usage, refs });
    const base = {
      keyMessage: context.plan.keyMessage, personaName: context.plan.personaName, materialRefs: context.material ? [context.material.id] : [], facts: context.facts,
    };

    const lines = linesSchema.safeParse(reply.data).data;
    if (lines) {
      const beats = templateFor(context).beats.map((beat) => ({ section: beat.section, seconds: beat.seconds, line: lines[beat.section] }));
      return written({ ...base, beats } satisfies VideoScript);
    }
    const parsed = scriptSchema.safeParse(reply.data);
    if (!parsed.success) throw new ModelWriteError('Câu trả lời thiếu kiểu bài, hoặc một đoạn thiếu tên, độ dài hay lời.', reply.usage);
    const { needs, format, formatName, beats } = parsed.data;
    // Asked again with an answer already on file, the writer has to write with what there is.
    if (needs && !(context.material && beats.length)) {
      return written({ insufficient_material: { missing: ['story'], reason: 'Kiểu bài đã chọn cần thêm điều thật từ chủ thương hiệu.', question: needs } });
    }
    if (beats.length < scriptLimits.minBeats) throw new ModelWriteError(`Kịch bản cần từ ${scriptLimits.minBeats} đoạn.`, reply.usage);
    return written({ ...base, format: { kind: format, ...(format === 'other' && formatName ? { name: formatName } : {}) }, beats } satisfies VideoScript);
  }

  /** The caption from the model, with the hashtags it picked. */
  private async writeCaption(context: VideoContext, ask: Ask): Promise<Written> {
    const built = captionPrompt(context);
    const reply = await ask('caption_write', built, captionJsonSchema, 8_000);
    const parsed = captionSchema.safeParse(reply.data);
    if (!parsed.success) throw new ModelWriteError('Mô hình trả về caption hoặc hashtag không hợp lệ.', reply.usage);
    const seen = new Set<string>();
    const hashtags = parsed.data.hashtags.filter((tag) => !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()));
    const read = new Set(built.reads);
    const own = brandTags(context);
    const refs = [
      ...(built.promptRef ? [built.promptRef] : []), ...(own ? [own.ref] : []),
      ...(read.has('knowledge:principles') ? (context.knowledge.writing?.caption ?? []).map((row) => row.ref) : []),
      ...(context.knowledge.lessons ?? []).map((row) => row.ref),
      ...answersFor(context.knowledge.answers, 'words').map((row) => row.ref), ...strategyFor(context.knowledge.strategy, 'words').map((row) => row.ref),
    ];
    return { generated: { caption: parsed.data.caption, hashtags }, writer: 'model', usage: reply.usage, refs };
  }

  /** The brief from the model: its shots, laid over the script so that every part is filmed for as long as it runs. */
  private async writeEditSpec(context: VideoContext, ask: Ask): Promise<Written> {
    const built = editSpecPrompt(context);
    const reply = await ask('edit_spec_write', built, shotsJsonSchema, 8_000);
    const parsed = shotsSchema.safeParse(reply.data);
    if (!parsed.success) throw new ModelWriteError('Mô hình trả về thiếu mô tả cho một cảnh.', reply.usage);
    if (!context.script) throw new Error('Kịch bản phải được lưu trước khi lên brief quay và dựng.');
    const { shots, music, extras, needs } = parsed.data;
    const generated = briefOf(context, context.script, shots, { music, extras, needs });
    if (!generated) throw new ModelWriteError(`Các cảnh phải đi theo thứ tự và phủ đủ ${context.script.beats.length} đoạn của kịch bản, mỗi cảnh ít nhất 1 giây.`, reply.usage);
    const refs = [
      ...(built.promptRef ? [built.promptRef] : []), ...(built.reads.includes('knowledge:principles') ? (context.knowledge.writing?.shoot ?? []).map((row) => row.ref) : []),
      ...(context.knowledge.lessons ?? []).map((row) => row.ref),
      ...answersFor(context.knowledge.answers, 'shoot').map((row) => row.ref),
    ];
    return { generated, writer: 'model', usage: reply.usage, refs };
  }
}
