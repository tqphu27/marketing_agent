import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AiRouteValue, VideoScript } from '@campaign/shared';
import { z } from 'zod';
import type { StepWriter, VideoContext, VideoGenerator, Written } from '../assistant/video-generation';
import { AiRouteService } from './ai-routes';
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

/**
 * The cached half of the prompt: everything that is the same for every post read with these knowledge versions.
 * Nothing about the post goes here, or the cache misses on every call.
 */
function scriptSystem(context: VideoContext) {
  const template = context.knowledge.template;
  if (!template) throw new Error('Chưa có khung kịch bản đã phát hành.');
  const banned = context.knowledge.bannedPhrases;
  return [
    'Bạn viết kịch bản video TikTok ngắn cho một quán ăn ở Việt Nam. Người xem là khách quanh quán.',
    `Kịch bản có đúng 3 nhịp, tổng ${template.duration.min}–${template.duration.max} giây:`,
    ...template.beats.map((beat) => `- ${beat.section} (${sectionNames[beat.section]}, ${beat.seconds} giây)`),
    '',
    'Luật bắt buộc:',
    '- Tên món, giá và địa chỉ chỉ được dùng đúng như trong dữ kiện. Không thêm món, khuyến mãi, giá hay số điện thoại khác.',
    '- Nhịp story kể lại câu chuyện thật được cung cấp, giữ tên người và chi tiết của câu chuyện, không bịa thêm sự việc.',
    '- Lời của người kể được nêu trong dữ kiện, xưng hô tự nhiên như người của quán.',
    '- Mỗi nhịp là lời nói thành tiếng, câu ngắn, vừa thời lượng của nhịp.',
    ...(banned.length ? [`- Không dùng các cụm từ: ${banned.map((phrase) => `«${phrase}»`).join(', ')}.`] : []),
    '',
    'Khung tham khảo của đội (các ô {…} là dữ kiện của bài). Có thể viết khác khung nhưng giữ ý của từng nhịp:',
    ...template.beats.map((beat) => `${beat.section}: ${beat.line}`),
  ].join('\n');
}

function scriptPrompt(context: VideoContext) {
  return [
    `Chủ đề: ${context.plan.topic}`,
    `Thông điệp chính: ${context.plan.keyMessage}`,
    `Người kể: ${context.plan.personaName}`,
    `Món: ${context.facts.dish}`,
    `Giá: ${price(context.facts.priceVnd)}`,
    `Địa chỉ: ${context.facts.address}`,
    `Câu chuyện thật của quán: ${context.material?.text ?? ''}`,
    '',
    'Viết lời cho 3 nhịp hook, story, visit.',
  ].join('\n');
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
   * The writer the pipeline and the trials call for a brand (`null`: the route for all brands). A post with no story
   * is never sent to the model: the template answers that it needs one, at no cost. A route to a provider the server
   * has no key for falls back to the template.
   */
  forBrand(generator: VideoGenerator, brandId: string | null): StepWriter {
    return async (kind, context) => {
      if (kind === 'script_write' && context.material) {
        const route = await this.routes.routeOf('script_write', brandId);
        if (route && this.client.readyFor(route.provider)) return this.writeScript(context, brandId, route);
        if (route && !this.warnedNoKey.has(route.provider)) {
          this.logger.warn(`Bước viết kịch bản đang chọn ${route.provider} nhưng máy chủ chưa có khoá; tạm viết theo khung.`);
          this.warnedNoKey.add(route.provider);
        }
      }
      return { generated: generator.generate(kind, context), writer: 'template' };
    };
  }

  private async writeScript(context: VideoContext, brandId: string | null, route: AiRouteValue): Promise<Written> {
    const template = context.knowledge.template;
    if (!template || !context.material) throw new Error('Thiếu khung hoặc câu chuyện để viết kịch bản.');
    const reply = await this.client.complete({
      task: 'script_write', brandId, provider: route.provider, model: route.model, system: scriptSystem(context), prompt: scriptPrompt(context),
      schema: linesJsonSchema, maxTokens: 16_000, effort: route.effort,
    });
    const lines = linesSchema.safeParse(reply.data);
    if (!lines.success) throw new ModelWriteError('Mô hình trả về thiếu lời cho một nhịp.', reply.usage);
    const [hook, story, visit] = template.beats.map((beat) => ({ section: beat.section, seconds: beat.seconds, line: lines.data[beat.section] }));
    const generated = {
      keyMessage: context.plan.keyMessage, personaName: context.plan.personaName,
      materialRefs: [context.material.id], facts: context.facts, beats: [hook, story, visit],
    } satisfies VideoScript;
    return { generated, writer: 'model', usage: reply.usage };
  }
}
