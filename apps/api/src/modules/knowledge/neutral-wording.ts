import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

/**
 * The questions and notes for everyone, reworded so they suit a spa, a shop or a person's channel as well as a restaurant.
 * Written by the team; the documents they were first imported from stay outside the repo. Only a text that still speaks
 * of one trade is replaced, so what staff already reworded is kept, and items for one industry are never touched.
 */
type Wording = { text?: string; example?: string; questions?: Record<string, { text: string; hint?: string }> };
const wordings: Record<string, Wording> = {
  'cos.01.ask-dont-invent': { text: 'Luôn để thương hiệu duyệt trước khi làm tiếp. Điều đã có trong hồ sơ thì không hỏi lại. Thiếu câu chuyện, trải nghiệm hay số liệu thì hỏi, không tự bịa.' },
  'cos.02.concept': { example: 'Người làm nghề tự tay làm mỗi sáng + góc làm việc quen thuộc + một dụng cụ gắn bó lâu năm + quay một mình → concept "một việc nhỏ trước giờ mở cửa".' },
  'cos.02.audience': { questions: {
    target: { text: 'Bạn muốn nói chuyện với ai nhất? Vì sao là họ?' },
    secondary: { text: 'Ngoài nhóm chính đó, còn ai có thể quan tâm và chia sẻ nội dung của bạn?' },
    pain: { text: 'Với điều bạn làm hoặc chia sẻ, họ đang vướng ở chỗ nào?' },
    wish: { text: 'Khi chọn bạn, hay một bên giống bạn, họ mong nhận được điều gì?' },
    interests: { text: 'Ngoài điều bạn làm, họ còn quan tâm tới những gì?' },
    competitors: { text: 'Những kênh hay thương hiệu nào đang nói với cùng nhóm người này?' },
    gap: { text: 'Điều gì những bên đó chưa làm tốt mà bạn làm được?' },
  } },
  'cos.02.resources': { questions: {
    time: { text: 'Bạn thường quay được vào lúc nào, mỗi lần khoảng bao lâu?' },
    setting: { text: 'Bạn có thể quay ở đâu: nơi làm việc, chỗ đón khách, ở nhà hay ngoài trời?' },
    spots: { text: 'Ở đó góc nào lên hình đẹp, chỗ nào đủ sáng?' },
    crew: { text: 'Ai quay và ai dựng video được?' },
    cast: { text: 'Ai có thể xuất hiện trước máy, và họ đã đồng ý lên hình chưa?' },
    gear: { text: 'Bạn đang có gì để quay: điện thoại, chân máy, micro, đèn?' },
    props: { text: 'Có dụng cụ hay đồ vật nào gắn với công việc của bạn và hay xuất hiện không?' },
    actions: { text: 'Mỗi ngày bạn và mọi người làm những việc gì mà người ngoài ít thấy?' },
    archive: { text: 'Bạn có sẵn ảnh, video cũ, cảnh hậu trường hay câu chuyện khách nào không?' },
    capacity: { text: 'Mỗi tháng bạn quay được mấy buổi và giữ đều được bao nhiêu video?' },
  } },
  'cos.02.usp': { questions: {
    products: { text: 'Bạn bán hoặc chia sẻ những gì? Đâu là thứ chính?' },
    usp: { text: 'Điều bạn làm khác chỗ khác ở đâu: cách làm, chất liệu, tay nghề hay cách phục vụ?' },
    price: { text: 'Thứ chính của bạn có giá bao nhiêu, và vì sao là mức đó? Không bán gì thì bỏ qua câu này.', hint: 'Đội dùng câu này để hiểu bạn; giá trong bài luôn lấy từ phần Dữ kiện.' },
    praise: { text: 'Mọi người hay khen bạn điều gì? Vì sao họ quay lại?' },
    problems: { text: 'Bạn đang gặp khó khăn gì? Có phần nào kể ra được không?' },
    people: { text: 'Bạn, người làm cùng hay khách quen có chuyện gì đáng kể?' },
    stance: { text: 'Có điều gì bạn nhất định không thay đổi? Vì sao?' },
    untold: { text: 'Có điều gì bạn làm tốt mà chưa từng kể cho ai biết?' },
  } },
  'cos.04.checklist.questions': { questions: { example: { text: 'Bạn có ví dụ hay trải nghiệm thật nào cho ý này không?' } } },
  'cos.04.realtime.questions': { questions: { before: { text: 'Bạn đã từng gặp chuyện này chưa?' } } },
  'cos.04.storytelling.questions': { questions: {
    when: { text: 'Chuyện xảy ra khi nào, lúc đó bạn đang ở hoàn cảnh nào?' },
    result: { text: 'Kết quả ra sao, và sau đó điều gì thay đổi với bạn?' },
  } },
};
/** Words of one trade. "Món đồ" and "món quà" are anyone's. */
const trade = /quán|bếp|thực đơn|ăn uống|đi ăn|món(?!\s+(?:đồ|quà))/iu;

/** The payload in words for every trade, or the same object when there is nothing to change. */
export function neutralWording(item: { level: string; key: string; payload: unknown }): unknown {
  const wording = item.level === 'system' ? wordings[item.key] : undefined;
  if (!wording || !item.payload || typeof item.payload !== 'object') return item.payload;
  const payload = item.payload as { text?: string; example?: string; questions?: { id: string; text: string; hint?: string }[] };
  const next = { ...payload };
  if (wording.text && trade.test(payload.text ?? '')) next.text = wording.text;
  if (wording.example && trade.test(payload.example ?? '')) next.example = wording.example;
  if (wording.questions && payload.questions) {
    next.questions = payload.questions.map((question) => {
      const own = wording.questions![question.id];
      if (!own || !trade.test(`${question.text} ${question.hint ?? ''}`)) return question;
      return { ...question, text: own.text, ...(question.hint && trade.test(question.hint) ? { hint: own.hint } : {}) };
    });
  }
  return JSON.stringify(next) === JSON.stringify(payload) ? item.payload : next;
}

const note = 'Đổi lời cho mọi ngành';

/**
 * Brings the reworded items to every database, once each: the one in use gets a new version and the old one is archived;
 * an open draft is reworded where it is. New imports pass through `neutralWording` before they are stored. After that
 * staff may word an item as they like: a key that has had its rewording is left alone.
 */
@Injectable()
export class NeutralWording implements OnModuleInit {
  private readonly logger = new Logger('NeutralWording');

  constructor(private readonly database: Database) {}

  async onModuleInit() {
    for (const key of Object.keys(wordings)) {
      try {
        await this.apply(key);
      } catch (error) {
        // Another instance did it first.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        this.logger.error(`Không đổi được lời của ${key}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async apply(key: string) {
    await this.database.$transaction(async (tx) => {
      const versions = await tx.knowledgeItem.findMany({ where: { scope: 'system', key }, orderBy: { version: 'desc' } });
      if (!versions.length || versions.some((row) => row.changeNote?.startsWith(note))) return;
      for (const row of versions.filter((item) => item.status !== 'archived')) {
        const payload = neutralWording(row);
        if (payload === row.payload) continue;
        const saved = payload as Prisma.InputJsonValue;
        if (row.status === 'draft') {
          await tx.knowledgeItem.update({ where: { id: row.id }, data: { payload: saved, changeNote: `${note}. ${row.changeNote ?? ''}`.trim().slice(0, 500) } });
          continue;
        }
        await tx.knowledgeItem.update({ where: { id: row.id }, data: { status: 'archived' } });
        await tx.knowledgeItem.create({ data: {
          scope: row.scope, level: row.level, scopeCode: row.scopeCode, kind: row.kind, key, version: versions[0].version + 1, title: row.title, payload: saved,
          mergePolicy: row.mergePolicy, channelTypes: row.channelTypes, streams: row.streams, source: row.source ?? undefined,
          status: 'published', publishedAt: new Date(), changeNote: `${note}, từ phiên bản ${row.version}.`,
        } });
      }
    });
  }
}
