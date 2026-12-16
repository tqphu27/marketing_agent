import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  modelWriterStepSchema, writerSettingsSchema, type VideoScript, type Writer, type WriterSettingInput,
} from '@campaign/shared';
import type { GenerationJobKind, Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import type { StepWriter, VideoContext, VideoGenerator, Written } from '../assistant/video-generation';
import { MODEL_CLIENT, ModelWriteError, writerModel, type ModelClient } from './model-client';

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

/** Who writes each step, and the model writer itself (plan GĐ5a). */
@Injectable()
export class VideoWriter {
  private readonly logger = new Logger('VideoWriter');
  private warnedNoKey = false;

  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /** The brand's own setting wins over the one for all brands; with neither, the template writes. */
  async writerOf(step: GenerationJobKind, brandId: string | null): Promise<Writer> {
    if (!modelWriterStepSchema.safeParse(step).success) return 'template';
    const rows = await this.database.writerSetting.findMany({ where: { step, scopeKey: { in: brandId ? ['all', brandId] : ['all'] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    return row?.writer === 'model' ? 'model' : 'template';
  }

  /**
   * The writer the pipeline and the trials call for a brand (`null`: the setting for all brands). A post with no story
   * is never sent to the model: the template answers that it needs one, at no cost.
   */
  forBrand(generator: VideoGenerator, brandId: string | null): StepWriter {
    return async (kind, context) => {
      if (kind === 'script_write' && context.material && await this.writerOf(kind, brandId) === 'model') {
        if (this.client.readyFor('anthropic')) return this.writeScript(context, brandId);
        if (!this.warnedNoKey) this.logger.warn('Bước viết kịch bản đang chọn mô hình nhưng máy chủ chưa có khoá; tạm viết theo khung.');
        this.warnedNoKey = true;
      }
      return { generated: generator.generate(kind, context), writer: 'template' };
    };
  }

  private async writeScript(context: VideoContext, brandId: string | null): Promise<Written> {
    const template = context.knowledge.template;
    if (!template || !context.material) throw new Error('Thiếu khung hoặc câu chuyện để viết kịch bản.');
    const reply = await this.client.complete({
      task: 'script_write', brandId, provider: 'anthropic', model: writerModel, system: scriptSystem(context), prompt: scriptPrompt(context),
      schema: linesJsonSchema, maxTokens: 16_000, effort: 'medium',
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

  async settings() {
    const rows = await this.database.writerSetting.findMany({ orderBy: [{ step: 'asc' }, { scopeKey: 'asc' }] });
    const brandIds = rows.flatMap((row) => row.brandId ? [row.brandId] : []);
    const [brands, users] = await Promise.all([
      this.database.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, name: true } }),
      this.database.user.findMany({ where: { id: { in: rows.map((row) => row.updatedById) } }, select: { id: true, name: true } }),
    ]);
    return writerSettingsSchema.parse({
      modelReady: this.client.readyFor('anthropic'),
      data: rows.map((row) => ({
        step: row.step, brandId: row.brandId, brandName: brands.find((brand) => brand.id === row.brandId)?.name ?? null,
        writer: row.writer, updatedAt: row.updatedAt.toISOString(), updatedByName: users.find((user) => user.id === row.updatedById)?.name ?? null,
      })),
    });
  }

  async set(input: WriterSettingInput, actorId: string) {
    await this.database.$transaction(async (tx: Prisma.TransactionClient) => {
      if (input.brandId && !await tx.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) throw notFound();
      const scopeKey = input.brandId ?? 'all';
      const where = { step_scopeKey: { step: input.step, scopeKey } };
      const before = await tx.writerSetting.findUnique({ where });
      const reason = `${input.step} · ${input.brandId ? 'một quán' : 'mọi quán'}`;
      if (input.writer === null) {
        if (!before) return;
        await tx.writerSetting.delete({ where });
        await this.audit.record(tx, { entity: 'writer_setting', entityId: before.id, from: before.writer, to: 'inherit', actorId, reason });
        return;
      }
      const row = await tx.writerSetting.upsert({
        where, update: { writer: input.writer, updatedById: actorId },
        create: { step: input.step, scopeKey, brandId: input.brandId, writer: input.writer, updatedById: actorId },
      });
      await this.audit.record(tx, { entity: 'writer_setting', entityId: row.id, from: before?.writer ?? null, to: input.writer, actorId, reason });
    });
    return this.settings();
  }
}
