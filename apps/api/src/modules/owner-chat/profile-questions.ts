import { brandHealthClaim } from '../knowledge/health-claims';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  askedSections, brandFieldAdds, brandFieldLabels, brandFieldQuestion, brandFieldRequired, brandFields, cardBodySchemas, mainItemField, strategyQuestion, strategySectionLabels, type BrandField,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { strategyDrafting } from '../assistant/app-tasks';
import { createAssistantCard } from '../assistant/assistant-cards';
import { lockBrand } from '../assistant/credit-balance';
import { startOfVnDay, vnDate } from '../assistant/week';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { ProfileExtractor } from '../knowledge/profile-extractor';
import { StrategyStore } from '../knowledge/strategy';
import { ownerSaid } from './owner-words';

type Tx = Prisma.TransactionClient;
type Missing = { field: BrandField; question: string; hint: string | null };
/** What a question card is about: a part of the profile, of the strategy, something the team guessed, or how customers took a post. */
type About = { field: string } | { section: string } | { assumptionId: string } | { reactionTo: string };
type Question = { about: About; title: string; question: string; hint: string | null };

/** A question left to expire this many times is not brought up again by the team; "Trả lời tiếp" still offers it. */
const maxUnanswered = 2;
/** At most this many extra things picked out of one answer, so it never turns into a pile of cards. */
const maxExtras = 2;
/** A question about a post comes only while its numbers are this fresh. */
const reactionDays = 3;
const keyOf = (about: { field?: string; section?: string; assumptionId?: string; reactionTo?: string }) =>
  about.field ?? about.section ?? about.assumptionId ?? about.reactionTo ?? null;
/** Null for a post's own question (its story), which is not the team getting to know the brand. */
const bodyOf = (payload: unknown) => cardBodySchemas.question.safeParse((payload as { body?: unknown } | null)?.body).data;
const aboutOf = (payload: unknown) => {
  const body = bodyOf(payload);
  return body ? keyOf(body) : null;
};

/**
 * Asks for what the team still needs to know, one question at a time, on a card in the chat (plan 14.3, 8d; design 4):
 * first the profile, then the goal and what was tried, then what the strategy only guesses. Code picks the question, model
 * or not. The team brings one up at most once a day whatever it is about, and never while another question is waiting.
 */
@Injectable()
export class ProfileQuestions {
  private readonly logger = new Logger('ProfileQuestions');

  constructor(
    private readonly database: Database, private readonly knowledge: KnowledgeService, private readonly answers: BrandAnswerService,
    private readonly extractor: ProfileExtractor, private readonly strategy: StrategyStore, @Inject(CONFIG) private readonly config: Config,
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

  /** What the chat may still ask, in order: one the owner skipped is left to the pages. */
  async askable(db: Tx, brandId: string) {
    const [missing, cards] = await Promise.all([this.missing(db, brandId), this.cards(db, brandId)]);
    const skipped = new Set(cards.filter((card) => (card.result as { action?: string } | null)?.action === 'secondary').map((card) => aboutOf(card.payload)));
    const all: Question[] = [
      ...missing.map(({ field, question, hint }) => ({ about: { field }, title: brandFieldLabels[field], question, hint })),
      ...(missing.length ? [] : await this.aboutStrategy(db, brandId)), ...await this.guesses(db, brandId),
    ];
    return { open: all.filter((row) => !skipped.has(keyOf(row.about))), cards };
  }

  /** The goal and what was tried, once the profile is complete, while the strategy says nothing on them and no draft is on its way. */
  private async aboutStrategy(db: Tx, brandId: string): Promise<Question[]> {
    if (await strategyDrafting(db, brandId)) return [];
    const [{ channelType }, confirmed, waiting, asked] = await Promise.all([
      db.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true } }),
      db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' }, select: { section: true } }), this.strategy.waiting(db, brandId),
      this.knowledge.profileQuestions(db, brandId),
    ]);
    const has = new Set([...confirmed, ...waiting].map((row) => row.section));
    return askedSections.filter((section) => !has.has(section)).map((section) => ({
      about: { section }, title: strategySectionLabels[section], question: asked.get(section)?.text ?? strategyQuestion(section, channelType), hint: asked.get(section)?.hint ?? null,
    }));
  }

  /** What the strategy still leaves open. A gap is no longer one when its section is in use; the goal and what was tried have questions of their own. */
  private async guesses(db: Tx, brandId: string): Promise<Question[]> {
    const items = (await this.strategy.assumptions(db, brandId))?.items.filter((item) => item.status === 'open') ?? [];
    if (!items.length) return [];
    const confirmed = new Set((await db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' }, select: { section: true } })).map((row) => row.section));
    return items.filter((item) => item.kind === 'guess' || !item.section || !(confirmed.has(item.section) || (askedSections as readonly string[]).includes(item.section)))
      .map((item) => ({ about: { assumptionId: item.id }, title: 'Đội hỏi lại cho chắc', question: item.question, hint: null }));
  }

  /** How customers took a post whose numbers just came in, once per post. */
  private async reaction(db: Tx, brandId: string, cards: { payload: unknown }[], contentId?: string): Promise<Question | null> {
    const row = await db.contentMetric.findFirst({
      where: { brandId, contentId: contentId ?? { notIn: cards.flatMap((card) => bodyOf(card.payload)?.reactionTo ?? []) }, source: 'manual', updatedAt: { gt: new Date(Date.now() - reactionDays * 86_400_000) }, content: { status: 'posted' } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], select: { contentId: true, content: { select: { planItem: { select: { topic: true } } } } },
    });
    if (!row || cards.some((card) => aboutOf(card.payload) === row.contentId)) return null;
    const { topic } = row.content.planItem;
    return { about: { reactionTo: row.contentId }, title: 'Khách phản ứng thế nào', question: `Bài «${topic.length > 120 ? `${topic.slice(0, 119)}…` : topic}» khách phản ứng thế nào, có ai nhắc tới không?`, hint: null };
  }

  /** The owner just gave a post's numbers: ask about it now, unless today's question was already asked. Callers hold the lock. */
  async askAfterFigures(tx: Tx, brandId: string, contentId: string) {
    const cards = await this.cards(tx, brandId);
    if (await this.waiting(tx, brandId) || cards.some((card) => card.createdAt >= startOfVnDay(vnDate(new Date())))) return;
    const question = await this.reaction(tx, brandId, cards, contentId);
    if (question) await this.ask(tx, brandId, question);
  }

  private async cards(db: Tx, brandId: string) {
    const rows = await db.actionCard.findMany({ where: { brandId, kind: 'question' }, select: { id: true, state: true, payload: true, result: true, createdAt: true, expiresAt: true } });
    return rows.filter((card) => aboutOf(card.payload));
  }

  private waiting(db: Tx, brandId: string) {
    return db.actionCard.findFirst({ where: { brandId, kind: 'question', state: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  }

  /** "Trả lời tiếp": the next question now. One still waiting is handed back instead of asking another. Callers hold the lock. */
  async askNext(tx: Tx, brandId: string): Promise<{ cardId: string; question: string | null } | null> {
    const waiting = await this.waiting(tx, brandId);
    if (waiting) return { cardId: waiting.id, question: null };
    const { open, cards } = await this.askable(tx, brandId);
    const next = open[0] ?? await this.reaction(tx, brandId, cards);
    return next ? { cardId: await this.ask(tx, brandId, next), question: next.question } : null;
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

  private async dueToday(db: Tx, brandId: string): Promise<Question | null> {
    const today = startOfVnDay(vnDate(new Date()));
    if (!await db.chatMessage.findFirst({ where: { brandId, createdAt: { lt: today } }, select: { id: true } })) return null;
    if (await this.waiting(db, brandId)) return null;
    const { open, cards } = await this.askable(db, brandId);
    if (cards.some((card) => card.createdAt >= today)) return null;
    // A post is asked about while it is fresh; everything else can wait a day.
    return await this.reaction(db, brandId, cards) ?? open.find((row) => cards.filter((card) => aboutOf(card.payload) === keyOf(row.about)).length < maxUnanswered) ?? null;
  }

  private async ask(tx: Tx, brandId: string, { about, title, question, hint }: Question) {
    const card = await createAssistantCard(tx, brandId, 'question', {
      title, body: { ...about, question, options: [], ...('field' in about ? {} : { long: true }), ...(hint ? { hint } : {}) },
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
          // One promise must not lose the other things they said.
          if (row.field !== 'facts.avoid' && await brandHealthClaim(tx, brandId, row.text)) continue;
          await this.propose(tx, brandId, row.field, row.text, userId);
        }
      });
    } catch (error) {
      this.logger.warn(`Không đọc thêm được câu trả lời của ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
