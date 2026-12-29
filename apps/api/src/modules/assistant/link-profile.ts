import { brandHealthClaim } from '../knowledge/health-claims';
import { Injectable } from '@nestjs/common';
import { brandAnswerLimit, brandFieldLabels, brandFields, cardBodySchemas, itemKindLabels, usualItemKind } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Database } from '../../core/database';
import { ruleViolation } from '../../core/domain-error';
import { JobsService, queues } from '../jobs/jobs.service';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { BrandExtractor, type LinkItem } from '../knowledge/brand-extractor';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { LinkReader } from '../knowledge/link-reader';
import { ProfileQuestions } from '../owner-chat/profile-questions';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { startOfVnDay, vnDate } from './week';

type Tx = Prisma.TransactionClient;
type Card = { id: string; brandId: string; payload: unknown };

const readsPerDay = 5;
/** A reading that has not ended by then died; the owner may send the links again. */
const readingMs = 10 * 60_000;
const reviewDays = 7;
const price = new Intl.NumberFormat('vi-VN');

/** Compared here: the database does not fold the case of accented Vietnamese letters ("ƯỚT" and "ướt"). */
export const foldName = (name: string) => name.normalize('NFC').toLocaleLowerCase('vi-VN').trim();

const isReading = { payload: { path: ['body', 'reading'], equals: true } };
export const readingCard = (db: Tx, brandId: string) => db.actionCard.findFirst({
  where: { brandId, kind: 'link_input', state: 'confirmed', confirmedAt: { gt: new Date(Date.now() - readingMs) }, ...isReading }, select: { id: true },
});

/**
 * "Dán link" (plan 14.7, 8e): opens the pages in the background, then puts everything found on one card where the owner
 * ticks what is right. The `link_input` card is the record of a reading; nothing reaches the profile without their yes.
 */
@Injectable()
export class LinkProfileService {
  constructor(
    private readonly database: Database, private readonly jobs: JobsService, private readonly reader: LinkReader, private readonly extractor: BrandExtractor,
    private readonly answers: BrandAnswerService, private readonly knowledge: KnowledgeService, private readonly questions: ProfileQuestions,
  ) {}

  /** From the profile page: the first card when it still waits, else a settled one of its own. Callers hold the lock. */
  async request(tx: Tx, brandId: string, links: string[], userId: string) {
    if (await readingCard(tx, brandId)) throw ruleViolation('LINKS_READING', 'Đội đang đọc link bạn gửi trước đó. Chờ một chút nhé.');
    const today = await tx.actionCard.count({ where: { brandId, kind: 'link_input', state: 'confirmed', confirmedAt: { gte: startOfVnDay(vnDate(new Date())) }, result: { path: ['action'], equals: 'primary' } } });
    if (today >= readsPerDay) throw ruleViolation('LINKS_LIMIT', `Mỗi ngày đội đọc được ${readsPerDay} lần. Mai bạn gửi tiếp nhé.`);
    const now = new Date();
    const card = await tx.actionCard.findFirst({ where: { brandId, kind: 'link_input', state: 'pending', expiresAt: { gt: now } } })
      ?? await createAssistantCard(tx, brandId, 'link_input', { title: 'Điền hồ sơ từ link' }, 'Đội đang đọc link bạn gửi ở Hồ sơ. Xong sẽ báo ngay ở đây.', now);
    await tx.actionCard.update({ where: { id: card.id }, data: { state: 'confirmed', confirmedAt: now, actedById: userId, result: { action: 'primary', note: null, data: { links } } } });
    await this.start(tx, card, links, userId);
  }

  /** The card is settled: keep the links, which are the owner's own words, and send the job. Callers hold the lock. */
  async start(tx: Tx, card: Card, links: string[], userId: string) {
    let text = '';
    for (const link of new Set(links)) if (text.length + link.length < brandAnswerLimit) text = text ? `${text}\n${link}` : link;
    await this.answers.fill(tx, card.brandId, [{ field: 'facts.links', text }], userId);
    await this.setReading(tx, card, true);
    await this.jobs.send(tx, queues.brandExtract, { cardId: card.id });
  }

  private async setReading(tx: Tx, card: Card, reading: boolean) {
    const payload = card.payload as CardPayload;
    await tx.actionCard.update({ where: { id: card.id }, data: { payload: { ...payload, body: { ...payload.body, reading } } as Prisma.InputJsonObject } });
  }

  async run(cardId: string) {
    const card = await this.database.actionCard.findFirst({ where: { id: cardId, kind: 'link_input', state: 'confirmed', ...isReading } });
    const links = (card?.result as { data?: { links?: string[] } } | null)?.data?.links;
    if (!card?.actedById || !links) return;
    const { brandId, actedById: userId } = card;
    const results = await Promise.all([...new Set(links)].map((link) => this.reader.read(link)));
    const pages = results.flatMap((row) => (row.page ? [row.page] : []));
    const brand = await this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true, industry: true } });
    const found = await this.extractor.find(brandId, pages, await this.open(this.database, brandId), usualItemKind(brand.channelType, brand.industry),
      () => this.knowledge.resolveFor(this.database, brandId, videoStream));

    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      // A retry after the result was already delivered.
      if (!await tx.actionCard.count({ where: { id: cardId, ...isReading } })) return;
      await this.setReading(tx, card, false);
      const open = new Set(await this.open(tx, brandId));
      const rows: { id: string; label: string; text: string; item?: LinkItem }[] = [];
      for (const { field, text } of found.answers) {
        // Answered while the pages were being read.
        if (!open.has(field)) continue;
        if (field !== 'facts.avoid' && await brandHealthClaim(tx, brandId, text)) continue;
        const made = await this.answers.propose(tx, brandId, field, text, 'link', userId);
        const id = made.id ?? (await tx.brandAnswer.findFirst({ where: { brandId, field, status: 'proposed' }, select: { id: true } }))?.id;
        if (id) rows.push({ id, label: brandFieldLabels[field], text });
      }
      const names = new Set((await tx.menuItem.findMany({ where: { brandId }, select: { name: true } })).map((row) => foldName(row.name)));
      for (const item of found.items) {
        if (!names.has(foldName(item.name)) && !await brandHealthClaim(tx, brandId, item.name)) rows.push({ id: randomUUID(), label: itemKindLabels[item.kind], text: item.priceVnd ? `${item.name} · ${price.format(item.priceVnd)} đ` : item.name, item });
      }
      const unread = [...new Set(results.filter((row) => !row.page).map((row) => row.host))];
      const missed = unread.length ? `Đội chưa mở được ${unread.join(', ')}, có thể trang cần đăng nhập.` : '';
      // Read by code only: say so, or the owner takes the short list for all their pages hold.
      const spent = found.spentOut ? `Phần dùng của gói đã hết nên đội ${rows.length ? 'mới đọc được vài thông tin cơ bản trên trang' : 'chưa đọc kỹ được link này'}. Bạn tự điền ở Hồ sơ được, hoặc xem gói ở Chi phí.` : '';
      if (rows.length) {
        await createAssistantCard(tx, brandId, 'link_review', { title: 'Điều đội đọc được từ link', body: { hosts: [...new Set(pages.map((page) => page.host))], found: rows } },
          ['Đội đọc xong rồi. Bạn bỏ tích điều nào chưa đúng rồi lưu nhé.', spent, missed].filter(Boolean).join(' '), new Date(Date.now() + reviewDays * 86_400_000));
        return;
      }
      const left = (await this.questions.askable(tx, brandId)).open.length;
      await tx.chatMessage.create({ data: {
        brandId, role: 'assistant', ...(left ? { action: { type: 'ask_next' } } : spent ? { action: { type: 'open_billing' } } : {}),
        text: [spent, missed || (spent ? '' : 'Đội đọc xong link nhưng không thấy điều gì mới cho hồ sơ.'), left ? 'Bạn trả lời giúp vài câu ngắn là đội đủ thông tin.' : ''].filter(Boolean).join(' '),
      } });
    });
  }

  /** Fields with no answer, and no other proposal waiting: a page never takes the place of what the owner said. */
  private async open(db: Tx, brandId: string) {
    const rows = await db.brandAnswer.findMany({ where: { brandId, OR: [{ status: 'confirmed' }, { status: 'proposed', source: { not: 'link' } }] }, select: { field: true } });
    return brandFields.filter((field) => !rows.some((row) => row.field === field));
  }

  /** The owner's pick. Returns what to say, or null for the usual line. Callers hold the lock. */
  async settle(tx: Tx, card: Card, keep: string[], userId: string) {
    const { found } = cardBodySchemas.link_review.parse((card.payload as CardPayload).body);
    let saved = 0;
    let newer = 0;
    for (const row of found) {
      const right = keep.includes(row.id);
      if (row.item) {
        if (right && await this.addItem(tx, card.brandId, row.item)) saved += 1;
        continue;
      }
      const answer = await tx.brandAnswer.findFirst({ where: { id: row.id, brandId: card.brandId, status: 'proposed' }, select: { field: true } });
      if (!answer) continue;
      // Answered since: their own words stay, and the find waits in the profile beside them.
      if (right && await tx.brandAnswer.count({ where: { brandId: card.brandId, field: answer.field, status: 'confirmed' } })) { newer += 1; continue; }
      await this.answers.settle(tx, card.brandId, row.id, right, userId);
      if (right) saved += 1;
    }
    if (!keep.length) return null;
    return [saved ? `Đội đã lưu ${saved} điều vào hồ sơ.` : 'Không có gì mới để lưu, hồ sơ giữ nguyên.', newer ? `${newer} mục bạn đã tự trả lời nên đội giữ lời của bạn.` : ''].filter(Boolean).join(' ');
  }

  private async addItem(tx: Tx, brandId: string, item: LinkItem) {
    const menu = await tx.menuItem.findMany({ where: { brandId }, select: { name: true } });
    if (menu.some((row) => foldName(row.name) === foldName(item.name))) return false;
    await tx.menuItem.create({ data: { brandId, name: item.name, kind: item.kind, priceVnd: item.priceVnd } });
    return true;
  }
}
