import { Inject, Injectable, Logger } from '@nestjs/common';
import { itemKindLabels, promptKeyOf, voiceFieldLabels, type AiRouteValue, type RoutableAiTask, type VideoCaption, type VideoScript } from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import { z } from 'zod';
import { briefOf, storyStops, templateFor, type StepWriter, type VideoContext, type VideoGenerator, type WritingItem, type Written } from '../assistant/video-generation';
import { AiRouteService } from './ai-routes';
import { answersBlock, answersFor } from './brand-answers';
import { buildPrompt } from './context-builder';
import { strategyBlock, strategyFor } from './strategy';
import { MODEL_CLIENT, ModelWriteError, type ModelClient, type ModelProvider, type ModelUsage } from './model-client';

/** The model writes only the three spoken lines; the code puts them into the template's beats with the plan's facts. */
const linesJsonSchema = {
  type: 'object',
  properties: {
    hook: { type: 'string', description: 'Câu mở đầu, nói trong nhịp hook.' },
    story: { type: 'string', description: 'Lời kể câu chuyện thật của thương hiệu, nói trong nhịp story.' },
    visit: { type: 'string', description: 'Lời kết: mời ghé nếu dữ kiện có địa chỉ, không thì mời hỏi thêm; nói trong nhịp visit.' },
  },
  required: ['hook', 'story', 'visit'],
  additionalProperties: false,
} as const;
const line = z.string().trim().min(1).max(1200);
const linesSchema = z.object({ hook: line, story: line, visit: line });

const sectionNames = { hook: 'mở đầu', story: 'câu chuyện', visit: 'lời kết' } as const;
const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;

/** The caption: its text and any hashtags beyond the team's own, which the code always keeps. */
const captionJsonSchema = {
  type: 'object',
  properties: {
    caption: { type: 'string', description: 'Caption đăng kèm video.' },
    hashtags: { type: 'array', items: { type: 'string' }, description: 'Hashtag thêm, mỗi cái bắt đầu bằng # và không có dấu cách.' },
  },
  required: ['caption', 'hashtags'],
  additionalProperties: false,
} as const;
const captionSchema = z.object({ caption: z.string().trim().min(1).max(2000), hashtags: z.array(z.string().trim().regex(/^#[\p{L}\p{N}_]+$/u)).max(5) });

/** The brief: what to film in each of the three shots; the code keeps their timing and the words on screen. */
const shotsJsonSchema = {
  type: 'object',
  properties: {
    shots: {
      type: 'array', description: 'Đúng 3 cảnh quay, theo thứ tự.',
      items: {
        type: 'object', required: ['description', 'camera'], additionalProperties: false,
        properties: {
          description: { type: 'string', description: 'Việc đang diễn ra trong cảnh, một hai câu.' },
          camera: { type: 'string', description: 'Góc máy và cỡ cảnh: cận, trung hay toàn; ngang tầm mắt, từ trên xuống hay từ bên; giữ yên hay cầm tay.' },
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
/** The prompt numbers the shots and a model sometimes copies the number back, which is not part of what to film. */
const shot = line.transform((text) => text.replace(/^(?:-\s*)?Cảnh\s*[1-3]\s*[:.–-]\s*/iu, '')).pipe(line);
/** A shot as a writer gives it: just what to film (an older app's answer), or what to film with its camera. */
const shotIn = z.union([shot.transform((description) => ({ description, camera: undefined as string | undefined })), z.object({ description: shot, camera: line })]);
const shotsSchema = z.object({
  shots: z.tuple([shotIn, shotIn, shotIn]),
  music: line.optional(), extras: z.array(line).max(3).optional(), needs: z.array(line).max(6).optional(),
});

const onScreenNames = { dish: 'tên của điều được nhắc tới', persona: 'người kể', address: 'địa chỉ' } as const;

const list = (title: string, items?: WritingItem[]) => items?.length ? [title, ...items.map((item) => `- ${item.text.replace(/\n/g, '\n  ')}`)].join('\n') : null;

/**
 * The script prompt, built by `buildPrompt` from named blocks. The instructions come from the knowledge store
 * (`prompt.script_write`); `rules` and `knowledge:script` are the same for every post read with these knowledge
 * versions and form the cached part. Nothing about the post goes there, or the cache misses on every call.
 */
export function scriptPrompt(context: VideoContext) {
  const template = templateFor(context);
  if (!template) throw new Error('Chưa có khung kịch bản đã phát hành.');
  const banned = context.knowledge.bannedPhrases;
  const writing = context.knowledge.writing;
  return buildPrompt('script_write', context.knowledge.prompts?.[promptKeyOf('script_write')], {
    rules: banned.length ? `Không dùng các cụm từ: ${banned.map((phrase) => `«${phrase}»`).join(', ')}.` : null,
    'knowledge:script': [
      `Kịch bản có đúng 3 nhịp, tổng ${template.duration.min}–${template.duration.max} giây:`,
      ...template.beats.map((beat) => `- ${beat.section} (${sectionNames[beat.section]}, ${beat.seconds} giây)`),
      '',
      'Khung tham khảo của đội (các ô {…} là dữ kiện của bài; phần trong [[…]] chỉ nói khi có dữ kiện đó):',
      ...template.beats.map((beat) => `${beat.section}: ${beat.line}`),
    ].join('\n'),
    // Read by the model only (plan 8.2); missing in snapshots from before 5b.
    'knowledge:principles': list('Nguyên tắc viết kịch bản của đội:', writing?.principles),
    'knowledge:concepts': list('Các công thức concept đội hay dùng:', writing?.concepts),
    'knowledge:exemplars': list('Bài mẫu đội thấy tốt (học cách viết, không chép ý hay dữ kiện):', writing?.exemplars),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'words'),
    brand_strategy: strategyBlock(context.knowledge.strategy, 'words'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_voice: voiceBlock(context),
    brand_lessons: list('Bài học từ các bài trước của thương hiệu (đã được xác nhận; dùng khi hợp với bài này):', context.knowledge.lessons),
    brand_facts: list('Điều đội đã ghi nhớ về thương hiệu (đã được xác nhận; tôn trọng điều cần tránh, chỉ nhắc điều khác khi hợp với bài):', context.knowledge.memory),
    post: [`Chủ đề: ${context.plan.topic}`, `Thông điệp chính: ${context.plan.keyMessage}`, `Người kể: ${context.plan.personaName}`].join('\n'),
    revision: revisionBlock(context, (now) => now.lines.map((text, index) => `${template.beats[index]?.section}: ${text}`).join('\n')),
  }, askOf(context, 'Viết lời cho 3 nhịp hook, story, visit.'));
}

/** The shop's voice (plan 7.1, 4a), or null before the shop has one: then the writer keeps the team's own voice. */
export function voiceBlock(context: VideoContext) {
  const voice = context.knowledge.voice?.payload;
  if (!voice) return null;
  return [
    'Giọng của thương hiệu (viết theo giọng này; {greeting} trong khung là lời chào, {pronoun} là cách thương hiệu tự xưng):',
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
const scriptBlock = (script: VideoScript) => script.beats.map((beat) => `${beat.section} (${beat.seconds} giây): ${beat.line}`).join('\n');
const revisionAsk = 'Đây là lần sửa: chỉ đổi điều chủ thương hiệu yêu cầu trong khối revision, phần khác giữ nguyên từng chữ như bản hiện tại.';
/** The owner's request with the part of the delivered version this step wrote (spec 4.4). Null when nothing is being changed. */
const revisionBlock = ({ revision }: VideoContext, current: (revision: NonNullable<VideoContext['revision']>) => string) => revision ? [
  `Chủ thương hiệu đã xem bản hiện tại và yêu cầu: «${revision.request}»`,
  'Yêu cầu không liên quan tới phần bạn đang viết thì trả lại đúng bản hiện tại. Giá, địa chỉ, số điện thoại vẫn chỉ theo dữ kiện, dù yêu cầu ghi khác.',
  'Bản hiện tại:', current(revision),
  ...(revision.problem ? [`Lần sửa vừa rồi không dùng được vì: ${revision.problem} Viết lại tránh lỗi này.`] : []),
].join('\n') : null;
const askOf = (context: VideoContext, ask: string) => context.revision ? `${ask} ${revisionAsk}` : ask;
const bannedBlock = (context: VideoContext) => context.knowledge.bannedPhrases.length
  ? `Không dùng các cụm từ: ${context.knowledge.bannedPhrases.map((phrase) => `«${phrase}»`).join(', ')}.` : null;

/** The caption prompt (plan 8.5): the script that passed, the team's hashtags and sample caption, the shop's facts. */
export function captionPrompt(context: VideoContext) {
  const template = templateFor(context);
  if (!template || !context.script) throw new Error('Thiếu khung hoặc kịch bản để viết caption.');
  return buildPrompt('caption_write', context.knowledge.prompts?.[promptKeyOf('caption_write')], {
    rules: bannedBlock(context),
    'knowledge:caption': [
      `Hashtag của đội, luôn được giữ: ${template.hashtags.join(' ') || '(không có)'}. Thêm tối đa ${Math.max(0, 5 - template.hashtags.length)} hashtag.`,
      'Caption tham khảo của đội (các ô {…} là dữ kiện của bài; phần trong [[…]] chỉ nói khi có dữ kiện đó):',
      template.caption,
    ].join('\n'),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'words'),
    brand_strategy: strategyBlock(context.knowledge.strategy, 'words'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    brand_voice: voiceBlock(context),
    post: postBlock(context),
    script: scriptBlock(context.script),
    revision: revisionBlock(context, (now) => `${now.caption}\nHashtag: ${now.hashtags.join(' ')}`),
  }, askOf(context, 'Viết caption và hashtag thêm cho video này.'));
}

/** The brief prompt (plan 8.5): one description per shot, from the script and the story; timing and on-screen words are fixed. */
export function editSpecPrompt(context: VideoContext) {
  const template = templateFor(context);
  if (!template || !context.script) throw new Error('Thiếu khung hoặc kịch bản để lên brief quay và dựng.');
  const script = context.script;
  return buildPrompt('edit_spec_write', context.knowledge.prompts?.[promptKeyOf('edit_spec_write')], {
    rules: bannedBlock(context),
    'knowledge:edit_spec': [
      'Ba cảnh quay, theo đúng ba nhịp của kịch bản. Chữ trên hình mỗi cảnh do đội đặt sẵn:',
      ...template.shots.map((shot, index) => `- Cảnh ${index + 1}: chữ trên hình là ${onScreenNames[shot.onScreen]}; gợi ý của đội: ${shot.description}`),
    ].join('\n'),
    brand_profile: profile(context),
    brand_answers: answersBlock(context.knowledge.answers, 'shoot'),
    brand_story: context.material ? `Câu chuyện thật của thương hiệu: ${context.material.text}` : null,
    post: postBlock(context),
    script: script.beats.map((beat, index) => `Cảnh ${index + 1} (${beat.seconds} giây): ${beat.line}`).join('\n'),
    revision: revisionBlock(context, (now) => now.shots.map((text) => `- ${text}`).join('\n')),
  }, askOf(context, 'Viết mô tả cho từng cảnh quay.'));
}

/** Steps a route can send to a model; the rest are always the template's. */
const modelSteps = new Set<GenerationJobKind>(['script_write', 'caption_write', 'edit_spec_write']);
/**
 * Whether a step may go to the model at all: a script needs a story the checks would not stop; a caption and a brief
 * need the script that passed.
 */
const wanted = (kind: GenerationJobKind, context: VideoContext) => modelSteps.has(kind) &&
  (kind === 'script_write' ? Boolean(context.material) && !storyStops(context) : Boolean(context.script));

type Built = ReturnType<typeof buildPrompt>;
/** What a writer is asked for one step: the built prompt and the JSON shape of the answer. A model call, or an outside app's answer. */
type Ask = (task: RoutableAiTask, built: Built, schema: Record<string, unknown>, maxTokens: number) => Promise<{ data: unknown; usage?: ModelUsage }>;
/** The JSON shape an answer must have, by step. */
export const answerSchemas: Partial<Record<GenerationJobKind, Record<string, unknown>>> = {
  script_write: linesJsonSchema, caption_write: captionJsonSchema, edit_spec_write: shotsJsonSchema,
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
   * The writer the pipeline and the trials call for a brand (`null`: the route for all brands). A post with no story,
   * or with a story the checks stop (a price, a phone number, a banned phrase), is never sent to the model: the template
   * answers at no cost. A route to a provider the server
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
  private async routeFor(kind: GenerationJobKind, context: VideoContext, brandId: string | null) {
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
      : kind === 'caption_write' ? await this.writeCaption(generator, context, ask)
        : kind === 'edit_spec_write' ? await this.writeEditSpec(generator, context, ask) : null;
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
        if (kind === 'caption_write') return this.writeCaption(generator, context, ask);
        if (kind === 'edit_spec_write') return this.writeEditSpec(generator, context, ask);
      }
      if (!this.warnedNoKey.has(route.provider)) {
        this.logger.warn(`Bước ${kind} đang chọn ${route.provider} nhưng máy chủ chưa có khoá; tạm viết theo khung.`);
        this.warnedNoKey.add(route.provider);
      }
    }
    return { generated: generator.generate(kind, context), writer: 'template' };
  }

  private async writeScript(context: VideoContext, ask: Ask): Promise<Written> {
    const template = templateFor(context);
    if (!template || !context.material) throw new Error('Thiếu khung hoặc câu chuyện để viết kịch bản.');
    const built = scriptPrompt(context);
    const reply = await ask('script_write', built, linesJsonSchema, 16_000);
    const lines = linesSchema.safeParse(reply.data);
    if (!lines.success) throw new ModelWriteError('Mô hình trả về thiếu lời cho một nhịp.', reply.usage);
    const [hook, story, visit] = template.beats.map((beat) => ({ section: beat.section, seconds: beat.seconds, line: lines.data[beat.section] }));
    const generated = {
      keyMessage: context.plan.keyMessage, personaName: context.plan.personaName,
      materialRefs: [context.material.id], facts: context.facts, beats: [hook, story, visit],
    } satisfies VideoScript;
    // What the model read beyond every run's knowledge: its instructions and the writing knowledge that made it into the prompt.
    const writing = context.knowledge.writing;
    const read = new Set(built.reads);
    const refs = [
      ...(built.promptRef ? [built.promptRef] : []),
      ...(read.has('knowledge:principles') ? writing?.principles ?? [] : []),
      ...(read.has('knowledge:concepts') ? writing?.concepts ?? [] : []),
      ...(read.has('knowledge:exemplars') ? writing?.exemplars ?? [] : []),
      ...(read.has('brand_lessons') ? context.knowledge.lessons ?? [] : []),
      ...(read.has('brand_facts') ? context.knowledge.memory ?? [] : []),
      ...answersFor(context.knowledge.answers, 'words'),
      ...strategyFor(context.knowledge.strategy, 'words'),
    ].map((item) => 'ref' in item ? item.ref : item);
    return { generated, writer: 'model', usage: reply.usage, refs };
  }

  /** The caption from the model; the team's hashtags always lead, the model's follow up to five in all. */
  private async writeCaption(generator: VideoGenerator, context: VideoContext, ask: Ask): Promise<Written> {
    const built = captionPrompt(context);
    const reply = await ask('caption_write', built, captionJsonSchema, 8_000);
    const parsed = captionSchema.safeParse(reply.data);
    if (!parsed.success) throw new ModelWriteError('Mô hình trả về caption hoặc hashtag không hợp lệ.', reply.usage);
    const team = (generator.generate('caption_write', context) as VideoCaption).hashtags;
    const seen = new Set<string>();
    const hashtags = [...team, ...parsed.data.hashtags].filter((tag) => !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase())).slice(0, 5);
    const generated = { caption: parsed.data.caption, hashtags } satisfies VideoCaption;
    return { generated, writer: 'model', usage: reply.usage, refs: [...(built.promptRef ? [built.promptRef] : []), ...answersFor(context.knowledge.answers, 'words').map((row) => row.ref), ...strategyFor(context.knowledge.strategy, 'words').map((row) => row.ref)] };
  }

  /** The brief from the model: only what to film; each shot keeps the template's on-screen words and the script's timing. */
  private async writeEditSpec(generator: VideoGenerator, context: VideoContext, ask: Ask): Promise<Written> {
    const built = editSpecPrompt(context);
    const reply = await ask('edit_spec_write', built, shotsJsonSchema, 8_000);
    const parsed = shotsSchema.safeParse(reply.data);
    if (!parsed.success) throw new ModelWriteError('Mô hình trả về thiếu mô tả cho một cảnh.', reply.usage);
    if (!context.script) throw new Error('Kịch bản phải được lưu trước khi lên brief quay và dựng.');
    const { shots, music, extras, needs } = parsed.data;
    const generated = briefOf(context, context.script, shots.map((item) => item.description), shots.map((item) => item.camera), { music, extras, needs });
    return { generated, writer: 'model', usage: reply.usage, refs: [...(built.promptRef ? [built.promptRef] : []), ...answersFor(context.knowledge.answers, 'shoot').map((row) => row.ref)] };
  }
}
