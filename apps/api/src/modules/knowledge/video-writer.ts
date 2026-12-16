import { Inject, Injectable, Logger } from '@nestjs/common';
import { promptKeyOf, type AiRouteValue, type VideoScript } from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';
import { z } from 'zod';
import { storyStops, type StepWriter, type VideoContext, type VideoGenerator, type WritingItem, type Written } from '../assistant/video-generation';
import { AiRouteService } from './ai-routes';
import { buildPrompt } from './context-builder';
import { MODEL_CLIENT, ModelWriteError, type ModelClient, type ModelProvider } from './model-client';

/** The model writes only the three spoken lines; the code puts them into the template's beats with the plan's facts. */
const linesJsonSchema = {
  type: 'object',
  properties: {
    hook: { type: 'string', description: 'Câu mở đầu, nói trong nhịp hook.' },
    story: { type: 'string', description: 'Lời kể câu chuyện thật của quán, nói trong nhịp story.' },
    visit: { type: 'string', description: 'Lời mời ghé quán, nói trong nhịp visit.' },
  },
  required: ['hook', 'story', 'visit'],
  additionalProperties: false,
} as const;
const line = z.string().trim().min(1).max(1200);
const linesSchema = z.object({ hook: line, story: line, visit: line });

const sectionNames = { hook: 'mở đầu', story: 'câu chuyện', visit: 'mời ghé quán' } as const;
const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;

const list = (title: string, items?: WritingItem[]) => items?.length ? [title, ...items.map((item) => `- ${item.text.replace(/\n/g, '\n  ')}`)].join('\n') : null;

/**
 * The script prompt, built by `buildPrompt` from named blocks. The instructions come from the knowledge store
 * (`prompt.script_write`); `rules` and `knowledge:script` are the same for every post read with these knowledge
 * versions and form the cached part. Nothing about the post goes there, or the cache misses on every call.
 */
export function scriptPrompt(context: VideoContext) {
  const template = context.knowledge.template;
  if (!template) throw new Error('Chưa có khung kịch bản đã phát hành.');
  const banned = context.knowledge.bannedPhrases;
  const writing = context.knowledge.writing;
  return buildPrompt('script_write', context.knowledge.prompts?.[promptKeyOf('script_write')], {
    rules: banned.length ? `Không dùng các cụm từ: ${banned.map((phrase) => `«${phrase}»`).join(', ')}.` : null,
    'knowledge:script': [
      `Kịch bản có đúng 3 nhịp, tổng ${template.duration.min}–${template.duration.max} giây:`,
      ...template.beats.map((beat) => `- ${beat.section} (${sectionNames[beat.section]}, ${beat.seconds} giây)`),
      '',
      'Khung tham khảo của đội (các ô {…} là dữ kiện của bài):',
      ...template.beats.map((beat) => `${beat.section}: ${beat.line}`),
    ].join('\n'),
    // Read by the model only (plan 8.2); missing in snapshots from before 5b.
    'knowledge:principles': list('Nguyên tắc viết kịch bản của đội:', writing?.principles),
    'knowledge:concepts': list('Các công thức concept đội hay dùng:', writing?.concepts),
    'knowledge:exemplars': list('Bài mẫu đội thấy tốt (học cách viết, không chép ý hay dữ kiện):', writing?.exemplars),
    brand_profile: [`Món: ${context.facts.dish}`, `Giá: ${price(context.facts.priceVnd)}`, `Địa chỉ: ${context.facts.address}`].join('\n'),
    brand_story: context.material ? `Câu chuyện thật của quán: ${context.material.text}` : null,
    post: [`Chủ đề: ${context.plan.topic}`, `Thông điệp chính: ${context.plan.keyMessage}`, `Người kể: ${context.plan.personaName}`].join('\n'),
  }, 'Viết lời cho 3 nhịp hook, story, visit.');
}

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
  forBrand(generator: VideoGenerator, brandId: string | null): StepWriter {
    return async (kind, context) => {
      const route = kind === 'script_write' && context.material ? await this.routes.routeOf('script_write', brandId) : null;
      return this.write(generator, kind, context, brandId, route);
    };
  }

  ready(provider: ModelProvider) {
    return this.client.readyFor(provider);
  }

  /** The same writer on a route that is not saved yet, for a route trial (plan 9d). `null` is the template. */
  withRoute(generator: VideoGenerator, brandId: string | null, route: AiRouteValue | null): StepWriter {
    const used = route?.enabled ? route : null;
    return (kind, context) => this.write(generator, kind, context, brandId, used);
  }

  private async write(generator: VideoGenerator, kind: GenerationJobKind, context: VideoContext, brandId: string | null, route: AiRouteValue | null): Promise<Written> {
    if (kind === 'script_write' && context.material && route && !storyStops(context)) {
      if (this.client.readyFor(route.provider)) return this.writeScript(context, brandId, route);
      if (!this.warnedNoKey.has(route.provider)) {
        this.logger.warn(`Bước viết kịch bản đang chọn ${route.provider} nhưng máy chủ chưa có khoá; tạm viết theo khung.`);
        this.warnedNoKey.add(route.provider);
      }
    }
    return { generated: generator.generate(kind, context), writer: 'template' };
  }

  private async writeScript(context: VideoContext, brandId: string | null, route: AiRouteValue): Promise<Written> {
    const template = context.knowledge.template;
    if (!template || !context.material) throw new Error('Thiếu khung hoặc câu chuyện để viết kịch bản.');
    const built = scriptPrompt(context);
    const reply = await this.client.complete({
      task: 'script_write', brandId, provider: route.provider, model: route.model, system: built.system, prompt: built.prompt,
      schema: linesJsonSchema, maxTokens: 16_000, effort: route.effort, promptVersion: built.promptVersion, contextReads: built.reads,
    });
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
    ].map((item) => 'ref' in item ? item.ref : item);
    return { generated, writer: 'model', usage: reply.usage, refs };
  }
}
