import { Inject, Injectable, Logger } from '@nestjs/common';
import { brandFieldAdds, brandFieldLabels, brandFieldQuestion, brandFieldRequired, brandFieldSchema, brandFields, mainItemField, type BrandField } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { createAssistantCard } from '../assistant/assistant-cards';
import { lockBrand } from '../assistant/credit-balance';
import { startOfVnDay, vnDate } from '../assistant/week';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { ProfileExtractor } from '../knowledge/profile-extractor';
import { ownerSaid } from './owner-words';

type Tx = Prisma.TransactionClient;
type Missing = { field: BrandField; question: string; hint: string | null };

/** A question left to expire this many times is not brought up again by the team; "Trả lời tiếp" still offers it. */
const maxUnanswered = 2;
/** At most this many extra things picked out of one answer, so it never turns into a pile of cards. */
const maxExtras = 2;
const fieldOf = (payload: unknown) => brandFieldSchema.safeParse((payload as { body?: { field?: unknown } } | null)?.body?.field).data ?? null;

/**
 * Asks for what the profile still needs, one question at a time, on a card in the chat (plan 14.3, 8d). Code picks the
 * question, model or not. The team brings one up at most once a day, and never while another question is waiting.
 */
@Injectable()
export class ProfileQuestions {
  private readonly logger = new Logger('ProfileQuestions');

  constructor(
    private readonly database: Database, private readonly knowledge: KnowledgeService, private readonly answers: BrandAnswerService,
    private readonly extractor: ProfileExtractor, @Inject(CONFIG) private readonly config: Config,
  ) {}

  private expiry = () => new Date(Date.now() + this.config.CARD_TTL_HOURS * 3_600_000);

  /** Needed fields with neither an answer nor one waiting for the owner's yes, in the order they are asked. */
  async missing(db: Tx, brandId: string): Promise<Missing[]> {
    const [{ channelType }, rows, asked] = await Promise.all([
      db.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true } }),
      db.brandAnswer.findMany({ where: { brandId, status: { in: ['confirmed', 'proposed'] } }, select: { field: true } }),
      this.knowledge.profileQuestions(db, brandId),
    ]);
    const has = new Set(rows.map((row) => row.field));
    const first: BrandField[] = ['goals.goal', mainItemField(channelType), 'usp.usp', 'audience.target', 'resources.setting', 'resources.crew', 'resources.cast', 'resources.capacity'];
    return [...new Set([...first, ...brandFields])]
      .filter((field) => !has.has(field) && (asked.get(field)?.required ?? brandFieldRequired(field, channelType)))
      .map((field) => ({ field, question: asked.get(field)?.text ?? brandFieldQuestion(field), hint: asked.get(field)?.hint ?? null }));
  }

  /** The missing fields the chat may still ask about: one the owner skipped is left to the profile page. */
  async askable(db: Tx, brandId: string) {
    const [missing, cards] = await Promise.all([this.missing(db, brandId), this.cards(db, brandId)]);
    const skipped = new Set(cards.filter((card) => (card.result as { action?: string } | null)?.action === 'secondary').map((card) => fieldOf(card.payload)));
    return { open: missing.filter((row) => !skipped.has(row.field)), cards };
  }

  private async cards(db: Tx, brandId: string) {
    const rows = await db.actionCard.findMany({ where: { brandId, kind: 'question' }, select: { id: true, state: true, payload: true, result: true, createdAt: true, expiresAt: true } });
    return rows.filter((card) => fieldOf(card.payload));
  }

  private waiting(db: Tx, brandId: string) {
    return db.actionCard.findFirst({ where: { brandId, kind: 'question', state: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  }

  /** "Trả lời tiếp": the next question now. One still waiting is handed back instead of asking another. Callers hold the lock. */
  async askNext(tx: Tx, brandId: string): Promise<{ cardId: string; question: string | null } | null> {
    const waiting = await this.waiting(tx, brandId);
    if (waiting) return { cardId: waiting.id, question: null };
    const { open } = await this.askable(tx, brandId);
    return open[0] ? { cardId: await this.ask(tx, brandId, open[0]), question: open[0].question } : null;
  }

  next(brandId: string) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      return this.askNext(tx, brandId);
    });
  }

  /** When a member opens the chat. Never on the brand's first day: the greeting and the survey already asked enough. */
  async askToday(brandId: string) {
    try {
      if (!await this.dueToday(this.database, brandId)) return;
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const due = await this.dueToday(tx, brandId);
        if (due) await this.ask(tx, brandId, due);
      });
    } catch (error) {
      this.logger.error(`Không hỏi được câu hồ sơ của ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async dueToday(db: Tx, brandId: string): Promise<Missing | null> {
    const today = startOfVnDay(vnDate(new Date()));
    if (!await db.chatMessage.findFirst({ where: { brandId, createdAt: { lt: today } }, select: { id: true } })) return null;
    if (await this.waiting(db, brandId)) return null;
    const { open, cards } = await this.askable(db, brandId);
    if (cards.some((card) => card.createdAt >= today)) return null;
    return open.find((row) => cards.filter((card) => fieldOf(card.payload) === row.field).length < maxUnanswered) ?? null;
  }

  private async ask(tx: Tx, brandId: string, { field, question, hint }: Missing) {
    const card = await createAssistantCard(tx, brandId, 'question', {
      title: brandFieldLabels[field], body: { field, question, options: [], ...(hint ? { hint } : {}) },
    }, 'Đội hỏi thêm một câu để làm bài đúng ý bạn hơn nhé.', this.expiry());
    return card.id;
  }

  /** An answer waiting for the owner's yes, with its card. */
  async propose(tx: Tx, brandId: string, field: BrandField, text: string, userId: string, messageId?: string) {
    const current = brandFieldAdds(field) ? null : await tx.brandAnswer.findFirst({ where: { brandId, field, status: 'confirmed' }, select: { text: true } });
    const made = await this.answers.propose(tx, brandId, field, text, 'chat', userId, messageId);
    if (!made.known) {
      await createAssistantCard(tx, brandId, 'fact_review', { title: `Ghi vào hồ sơ: ${brandFieldLabels[field].toLowerCase()}`, body: { answerId: made.id, text } },
        // A yes takes the place of what is on file, so the owner sees what that is.
        current ? `Đội sửa mục này trong hồ sơ, phải không bạn? Đang ghi: «${current.text}»` : 'Đội ghi điều này vào hồ sơ để làm bài cho đúng, phải không bạn?', this.expiry());
    }
    return made;
  }

  /** After an answer is saved: anything else in it that fills an empty field, put to the owner. Losing it loses nothing said. */
  async readMore(brandId: string, question: string, answer: string, userId: string) {
    try {
      const rows = await this.database.brandAnswer.findMany({ where: { brandId, status: { in: ['confirmed', 'proposed'] } }, select: { field: true } });
      const open = brandFields.filter((field) => !rows.some((row) => row.field === field));
      const found = await this.extractor.find(brandId, { question, answer }, open, () => this.knowledge.resolveFor(this.database, brandId, videoStream));
      const kept = found.filter((row, index) => row.text.length <= 300 && ownerSaid(row.quote, [answer]) && found.findIndex((other) => other.field === row.field) === index).slice(0, maxExtras);
      if (!kept.length) return;
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        for (const row of kept) {
          // Answered while the model was reading.
          if (await tx.brandAnswer.count({ where: { brandId, field: row.field, status: { in: ['confirmed', 'proposed'] } } })) continue;
          await this.propose(tx, brandId, row.field, row.text, userId);
        }
      });
    } catch (error) {
      this.logger.warn(`Không đọc thêm được câu trả lời của ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
