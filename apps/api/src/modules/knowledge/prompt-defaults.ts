import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { promptKeyOf, type AiTaskKey } from '@campaign/shared';
import { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

/**
 * The first version of each model task's instructions (plan 9.2). They live in the knowledge store, where staff edit them
 * through draft, trial, publish and roll back like any item; the code keeps only this text to load the first time, and to
 * stand in if no version is in use.
 */
export const defaultPrompts: Partial<Record<AiTaskKey, { title: string; text: string }>> = {
  script_write: {
    title: 'Lời dặn viết kịch bản',
    text: [
      'Bạn viết kịch bản video TikTok ngắn cho một quán ăn ở Việt Nam. Người xem là khách quanh quán.',
      '',
      'Luật bắt buộc:',
      '- Tên món, giá và địa chỉ chỉ được dùng đúng như trong dữ kiện. Không thêm món, khuyến mãi, giá hay số điện thoại khác.',
      '- Nhịp story kể lại câu chuyện thật được cung cấp, giữ tên người và chi tiết của câu chuyện, không bịa thêm sự việc.',
      '- Lời của người kể được nêu trong dữ kiện, xưng hô tự nhiên như người của quán.',
      '- Mỗi nhịp là lời nói thành tiếng, câu ngắn, vừa thời lượng của nhịp.',
      '- Có thể viết khác khung tham khảo nhưng giữ ý của từng nhịp.',
    ].join('\n'),
  },
  caption_write: {
    title: 'Lời dặn viết caption',
    text: [
      'Bạn viết caption đăng kèm một video TikTok ngắn của một quán ăn ở Việt Nam, đọc sau khi đã xem video.',
      '',
      'Luật bắt buộc:',
      '- Giữ đúng thông điệp chính và tên món. Giá và địa chỉ chỉ được dùng đúng như trong dữ kiện; không thêm giá, khuyến mãi hay số điện thoại khác.',
      '- Không thêm con số, giờ mở cửa hay sự việc mà dữ kiện, câu chuyện và kịch bản không có.',
      '- Viết như người của quán, câu ngắn, có lời mời ghé quán.',
      '- Hashtag thêm phải liên quan tới món, quán hoặc câu chuyện; bắt đầu bằng # và không có dấu cách.',
    ].join('\n'),
  },
  edit_spec_write: {
    title: 'Lời dặn viết brief quay và dựng',
    text: [
      'Bạn viết brief quay cho một video TikTok ngắn của một quán ăn ở Việt Nam: mỗi cảnh một câu nói rõ cần quay gì.',
      '',
      'Luật bắt buộc:',
      '- Đúng 3 cảnh, theo thứ tự ba nhịp của kịch bản.',
      '- Chỉ tả cảnh quay được ở quán thật với món, người và nơi có trong dữ kiện và câu chuyện; không tả cảnh, đạo cụ hay người không có.',
      '- Không ghi giá, số điện thoại hay địa chỉ trong mô tả; chữ trên hình do đội đặt sẵn.',
      '- Mỗi mô tả ngắn, cụ thể: góc máy, việc đang diễn ra.',
    ].join('\n'),
  },
  script_judge: {
    title: 'Lời dặn chấm kịch bản',
    text: [
      'Bạn chấm một kịch bản video TikTok ngắn của một quán ăn ở Việt Nam theo từng tiêu chí được nêu, như một biên tập viên khó tính.',
      '',
      'Cách chấm:',
      '- Mỗi tiêu chí cho 0 (không đạt), 1 (đạt một phần) hoặc 2 (đạt rõ ràng), kèm đúng một câu lý do chỉ vào chỗ cụ thể trong kịch bản.',
      '- Chấm đủ mọi tiêu chí, dùng đúng mã tiêu chí. Không bỏ tiêu chí nào, không thêm tiêu chí.',
      '- Chỉ chấm điều có trong kịch bản; đừng cho điểm vì điều kịch bản không nói.',
      '- Kịch bản ngắn ba nhịp nên không cần đủ mọi phần; chấm theo việc khán giả có hiểu và muốn xem tiếp không.',
    ].join('\n'),
  },
};

/** Loads the default instructions as published system items, once: a key that already has any version is left alone. */
@Injectable()
export class PromptDefaults implements OnModuleInit {
  private readonly logger = new Logger('PromptDefaults');

  constructor(private readonly database: Database) {}

  async onModuleInit() {
    for (const [task, prompt] of Object.entries(defaultPrompts)) {
      if (!prompt) continue;
      const key = promptKeyOf(task);
      if (await this.database.knowledgeItem.findFirst({ where: { scope: 'system', key }, select: { id: true } })) continue;
      try {
        await this.database.knowledgeItem.create({
          data: {
            scope: 'system', level: 'system', kind: 'prompt', key, version: 1, title: prompt.title, payload: { text: prompt.text },
            mergePolicy: 'override', status: 'published', publishedAt: new Date(), changeNote: 'Bản mặc định nạp lần đầu.',
          },
        });
      } catch (error) {
        // Another instance loaded it first.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        this.logger.error(`Không nạp được lời dặn mặc định ${key}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
