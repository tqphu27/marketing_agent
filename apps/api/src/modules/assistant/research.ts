import { Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Param, Post, Req } from '@nestjs/common';
import {
  appTaskWaitDays, brandResearchListSchema, cardBodySchemas, researchFreshDays, researchInputSchema, researchKindLabels, researchKinds, researchKindSchema, type ResearchKind, type SessionUser,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { BrandResearcher, findingsOf, type ResearchAnswer, type ResearchFacts } from '../knowledge/brand-researcher';
import { KnowledgeService, videoStream, type ResolvedKnowledge } from '../knowledge/knowledge.service';
import { remainingModelAllowance } from '../knowledge/model-allowance';
import { ModelWriteError } from '../knowledge/model-client';
import { SettingsService } from '../settings/settings.service';
import { AnswerRefused, AppTasks, type AppWork } from './app-tasks';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';

type Tx = Prisma.TransactionClient;
type Context = { kind: ResearchKind; facts: ResearchFacts; known: string[]; knowledge: ResolvedKnowledge };
const day = 86_400_000;
/** How long the owner has to say which finds are right. */
const reviewDays = 7;
/** An offer to look is about the plan being made now. */
const offerDays = 2;

/**
 * "Tìm hiểu thêm" (design section 5, tier B): a member asks, an outside app or the server searches, code checks every quote against
 * its page, and the owner says what is right on one card. Nothing starts by itself, and nothing is read before their yes.
 */
@Injectable()
export class BrandResearchService implements AppWork {
  private readonly logger = new Logger('BrandResearch');

  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly jobs: JobsService, private readonly settings: SettingsService,
    private readonly knowledge: KnowledgeService, private readonly researcher: BrandResearcher, private readonly answers: BrandAnswerService, private readonly apps: AppTasks,
  ) {}

  /** What can be asked for: nothing while nobody does it, and the area only for a brand with an address. */
  async kinds(db: Tx, brandId: string): Promise<ResearchKind[]> {
    if (!await this.researcher.by(brandId)) return [];
    const placed = await db.branch.count({ where: { brandId, archivedAt: null } }) > 0;
    return researchKinds.filter((kind) => kind !== 'local_area' || placed);
  }

  /** The card of each record that still waits for an answer, by record. */
  private async cards(db: Tx, brandId: string) {
    const rows = await db.actionCard.findMany({ where: { brandId, kind: 'research_review', state: 'pending', expiresAt: { gt: new Date() } }, select: { id: true, payload: true } });
    return new Map(rows.map((row) => [(row.payload as { body?: { researchId?: string } }).body?.researchId, row.id]));
  }

  /** Starts a look into each kind; one already on its way or waiting for the owner is not started twice. Callers hold the lock. */
  async request(tx: Tx, brandId: string, kinds: ResearchKind[], userId: string, weekDraftId?: string) {
    const open = await this.kinds(tx, brandId);
    if (!open.length) throw ruleViolation('RESEARCH_OFF', 'Đội chưa nhận tìm hiểu thêm lúc này. Bạn cứ soạn kế hoạch như bình thường nhé.');
    if (kinds.some((kind) => !open.includes(kind))) throw ruleViolation('NO_ADDRESS', 'Bạn thêm địa chỉ vào Hồ sơ thì đội mới tìm hiểu quanh đó được.');
    const byApp = await this.researcher.by(brandId) === 'app';
    // An app costs the plan nothing. The gateway still checks that what is left covers the whole run.
    if (!byApp && await remainingModelAllowance(this.database, brandId) <= 0) throw ruleViolation('ALLOWANCE_SPENT', 'Hạn mức của gói đã hết nên đội chưa tìm hiểu thêm được. Bạn cứ soạn kế hoạch như bình thường nhé.');
    const cards = await this.cards(tx, brandId);
    for (const kind of new Set(kinds)) {
      const live = await tx.brandResearch.findMany({ where: { brandId, kind, status: { in: ['running', 'proposed'] } }, orderBy: { createdAt: 'desc' } });
      const going = live.find((row) => row.status === 'running' || cards.has(row.id));
      if (going) {
        if (weekDraftId) await tx.brandResearch.update({ where: { id: going.id }, data: { weekDraftId } });
        continue;
      }
      await tx.brandResearch.updateMany({ where: { id: { in: live.map((row) => row.id) } }, data: { status: 'expired' } });
      const row = await tx.brandResearch.create({ data: { brandId, kind, question: researchKindLabels[kind], requestedById: userId, weekDraftId } });
      if (byApp) await this.wait(tx, brandId, row.id);
      else await this.queue(tx, row.id);
    }
  }

  /**
   * With a week asked for in the chat (design 5.5): one card asking whether to look into the market. Only while somebody
   * can do it and nothing found is still fresh, on its way or waiting. The week is not held back. Callers hold the lock.
   */
  async offer(tx: Tx, brandId: string) {
    const kinds = await this.kinds(tx, brandId);
    if (!kinds.length) return;
    const byApp = await this.researcher.by(brandId) === 'app';
    if (!byApp && await remainingModelAllowance(this.database, brandId) <= 0) return;
    const now = new Date();
    if (await tx.brandResearch.count({ where: { brandId, OR: [{ status: 'running' }, { status: 'confirmed', expiresAt: { gt: now } }] } })) return;
    if (await tx.actionCard.count({ where: { brandId, kind: { in: ['research_offer', 'research_review'] }, state: 'pending', expiresAt: { gt: now } } })) return;
    const old = await tx.brandResearch.count({ where: { brandId, status: 'confirmed' } }) > 0;
    const body = cardBodySchemas.research_offer.parse({
      kinds, reason: old ? 'Lần tìm hiểu trước đã cũ, đội không dùng nữa.' : 'Biết thêm những điều này, đội chọn bài sát với bạn hơn.',
      cost: byApp ? `Không trừ credit. Đội báo lại chậm nhất sau ${appTaskWaitDays} ngày.` : 'Không trừ credit, có dùng một phần hạn mức của gói.',
    });
    await createAssistantCard(tx, brandId, 'research_offer', { title: 'Tìm hiểu thêm trên mạng?', body }, 'Bạn có muốn đội tìm hiểu thêm không? Kế hoạch vẫn được soạn, không phải chờ.', new Date(now.getTime() + offerDays * day));
  }

  /** "Tìm hiểu" on that card. What can be looked into may have changed since it was sent. Callers hold the lock. */
  async accept(tx: Tx, card: { brandId: string; payload: unknown }, userId: string) {
    const open = await this.kinds(tx, card.brandId);
    const kinds = cardBodySchemas.research_offer.parse((card.payload as CardPayload).body).kinds.filter((kind) => open.includes(kind));
    if (!kinds.length) throw ruleViolation('RESEARCH_OFF', 'Đội chưa nhận tìm hiểu thêm lúc này. Bạn cứ soạn kế hoạch như bình thường nhé.');
    await this.request(tx, card.brandId, kinds, userId);
    return 'Đội bắt đầu tìm hiểu. Xong đội gửi thẻ kèm nguồn ở đây để bạn xác nhận.';
  }

  private wait(tx: Tx, brandId: string, id: string) {
    return this.apps.open(tx, { task: 'research', brandId, subjectId: id, waitUntil: new Date(Date.now() + appTaskWaitDays * day) });
  }

  private async queue(tx: Tx, researchId: string) {
    if (!await this.jobs.send(tx, queues.research, { researchId })) throw new Error('Không thể xếp lịch tìm hiểu.');
  }

  async ask(brandId: string, kinds: ResearchKind[], user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.request(tx, brandId, kinds, user.id);
    });
    return this.list(brandId, user);
  }

  async list(brandId: string, user: SessionUser) {
    const { member } = await this.brands.access(user, brandId);
    const [kinds, cards, rows] = await Promise.all([
      this.kinds(this.database, brandId), this.cards(this.database, brandId), this.database.brandResearch.findMany({ where: { brandId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 20 }),
    ]);
    return brandResearchListSchema.parse({ canEdit: member, kinds, data: rows.map((row) => ({
      id: row.id, kind: row.kind, status: row.status === 'proposed' && !cards.has(row.id) ? 'expired' : row.status, findings: findingsOf(row.findings), at: (row.finishedAt ?? row.createdAt).toISOString(),
      old: row.status === 'confirmed' && Boolean(row.expiresAt && row.expiresAt <= new Date()), cardId: cards.get(row.id) ?? null, isDemo: row.isDemo,
    })) });
  }

  /** The owner takes a record away: nothing reads it after this, and what still waits from it goes too. */
  async remove(id: string, user: SessionUser) {
    const row = await this.database.brandResearch.findUnique({ where: { id }, select: { brandId: true } });
    if (!row) throw notFound('Không tìm thấy lần tìm hiểu này.');
    await this.brands.requireMember(user, row.brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, row.brandId);
      const card = (await this.cards(tx, row.brandId)).get(id);
      if (card) {
        const { payload } = await tx.actionCard.findUniqueOrThrow({ where: { id: card } });
        for (const answer of cardBodySchemas.research_review.parse((payload as CardPayload).body).answers) await this.settleAnswer(tx, row.brandId, answer.id, false, user.id);
        await tx.actionCard.update({ where: { id: card }, data: { state: 'expired' } });
      }
      const gone = await tx.brandResearch.findUnique({ where: { id }, select: { weekDraftId: true } });
      await tx.brandResearch.deleteMany({ where: { id } });
      await this.releaseWeek(tx, gone?.weekDraftId);
    });
    return this.list(row.brandId, user);
  }

  async prepare(id: string): Promise<Context | null> {
    const row = await this.database.brandResearch.findUnique({ where: { id } });
    if (row?.status !== 'running') return null;
    const { brandId } = row;
    const [brand, menu, branches, last, draft, knowledge] = await Promise.all([
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, name: true, channelType: true, industry: true } }),
      this.database.menuItem.findMany({ where: { brandId, archivedAt: null }, orderBy: { name: 'asc' }, take: 30, select: { name: true } }),
      this.database.branch.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 5, select: { address: true } }),
      this.database.brandResearch.findFirst({ where: { brandId, kind: row.kind, status: 'confirmed' }, orderBy: { confirmedAt: 'desc' }, select: { findings: true } }),
      row.weekDraftId ? this.database.weekDraft.findUnique({ where: { id: row.weekDraftId }, select: { note: true } }) : null,
      this.knowledge.resolveFor(this.database, brandId, videoStream),
    ]);
    return {
      kind: researchKindSchema.parse(row.kind), known: findingsOf(last?.findings).map((item) => item.claim), knowledge,
      facts: { brand, dishes: menu.map((item) => item.name), areas: branches.map((item) => item.address), note: draft?.note ?? null },
    };
  }

  question(context: object) {
    const { kind, facts, known, knowledge } = context as Context;
    return this.researcher.request(kind, facts, known, knowledge);
  }

  /** `result`: what the app sent, or null when nobody looked. The pages are opened before the lock, because that takes a while. */
  async finish(id: string, context: object, result: unknown): Promise<string | null> {
    const row = await this.database.brandResearch.findUnique({ where: { id } });
    if (!row) return null;
    const { brandId, requestedById: userId } = row;
    const kind = researchKindSchema.parse(row.kind);
    const answer = result as ResearchAnswer | null;
    const { meta } = await this.settings.get();
    const checked = answer?.findings.length ? await this.researcher.check(kind, answer, meta.researchBlockedDomains, (context as Context).knowledge.bannedPhrases) : null;
    const dropped = checked?.dropped.length ? ` Đã bỏ: ${checked.dropped.join(' ')}` : '';
    if (checked && !checked.findings.length) throw new AnswerRefused(`Không nhận định nào qua được kiểm tra nguồn.${dropped}`);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandResearch.count({ where: { id, status: 'running' } })) return null;
      const label = researchKindLabels[kind].toLowerCase();
      if (!checked) {
        await tx.brandResearch.update({ where: { id }, data: { status: 'failed', finishedAt: new Date() } });
        await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: `Đội chưa tìm được điều gì đủ chắc về ${label}.${await this.releaseWeek(tx, row.weekDraftId) ? ' Đội soạn kế hoạch tuần với những gì đã có.' : ''}` } });
        return 'Ghi nhận là không tìm được gì đủ chắc.';
      }
      const answers = [];
      for (const { field, text } of checked.answers) {
        // What the owner said in the chat or a link they sent is answered first.
        if (await tx.brandAnswer.count({ where: { brandId, field, status: 'proposed', source: { not: 'research' } } })) continue;
        const made = await this.answers.propose(tx, brandId, field, text, 'research', userId);
        const answerId = made.id ?? (made.known === 'proposed' ? (await tx.brandAnswer.findFirst({ where: { brandId, field, status: 'proposed' }, select: { id: true } }))?.id : undefined);
        if (answerId) answers.push({ id: answerId, field, text });
      }
      await tx.brandResearch.update({ where: { id }, data: { status: 'proposed', findings: checked.findings, finishedAt: new Date() } });
      const waits = row.weekDraftId ? await tx.weekDraft.count({ where: { id: row.weekDraftId, researchUntil: { not: null } } }) : 0;
      const body = cardBodySchemas.research_review.parse({ researchId: id, kind, findings: checked.findings, answers });
      await createAssistantCard(tx, brandId, 'research_review', { title: `Điều đội tìm được: ${label}`, body },
        `Đội tìm hiểu xong về ${label}. Bạn bỏ tích điều nào thấy chưa đúng rồi xác nhận nhé.${waits ? ' Xác nhận xong đội soạn kế hoạch tuần.' : ''}`, new Date(Date.now() + reviewDays * day));
      return `Giữ ${checked.findings.length} nhận định, đề xuất điền ${answers.length} mục hồ sơ, chờ chủ thương hiệu xác nhận trên thẻ.${dropped}`;
    });
  }

  giveUp(id: string) {
    return this.finish(id, {}, null);
  }

  /** Its route left the outside app: the server's own search takes it, when there is one. */
  async run(id: string) {
    const row = await this.database.brandResearch.findUnique({ where: { id }, select: { brandId: true } });
    if (!row || await this.researcher.by(row.brandId) !== 'server') return this.finish(id, {}, null);
    await this.database.$transaction((tx) => this.queue(tx, id));
    return null;
  }

  /** The background job (design 6.2). The provider searches once; a search that fails or finds nothing that holds is not paid for again. */
  async search(id: string) {
    const row = await this.database.brandResearch.findUnique({ where: { id }, select: { brandId: true } });
    const context = await this.prepare(id);
    if (!row || !context) return;
    const by = await this.researcher.by(row.brandId);
    if (by === 'app') {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, row.brandId);
        await this.wait(tx, row.brandId, id);
      });
      return;
    }
    let answer: ResearchAnswer | null = null;
    if (by === 'server') {
      let cost = 0;
      const { meta } = await this.settings.get();
      try {
        ({ answer, cost } = await this.researcher.search(row.brandId, this.question(context), meta.researchBlockedDomains));
      } catch (error) {
        if (!(error instanceof ModelWriteError)) throw error;
        cost = error.usage?.costMicroUsd ?? 0;
        this.logger.warn(`Tìm hiểu ${id} không xong: ${error.message}`);
      }
      await this.database.brandResearch.updateMany({ where: { id }, data: { costMicroUsd: cost } });
    }
    try {
      await this.finish(id, context, answer);
    } catch (error) {
      if (!(error instanceof AnswerRefused)) throw error;
      this.logger.warn(`Tìm hiểu ${id}: ${error.message}`);
      await this.finish(id, context, null);
    }
  }

  private async settleAnswer(tx: Tx, brandId: string, id: string, right: boolean, userId: string) {
    const answer = await tx.brandAnswer.findFirst({ where: { id, brandId, status: 'proposed' }, select: { field: true, createdAt: true } });
    if (!answer) return;
    // Answered in their own words since: those stay.
    const newer = right && await tx.brandAnswer.count({ where: { brandId, field: answer.field, status: 'confirmed', confirmedAt: { gt: answer.createdAt } } });
    await this.answers.settle(tx, brandId, id, right && !newer, userId);
  }

  /** The owner's pick on the card. Returns what to say. Callers hold the lock. */
  async settle(tx: Tx, card: { brandId: string; payload: unknown }, keep: string[], userId: string) {
    const { researchId, kind, findings, answers } = cardBodySchemas.research_review.parse((card.payload as CardPayload).body);
    for (const row of answers) await this.settleAnswer(tx, card.brandId, row.id, keep.includes(row.id), userId);
    const kept = findings.filter((row) => keep.includes(row.id));
    const now = new Date();
    const row = await tx.brandResearch.findUnique({ where: { id: researchId } });
    if (row?.status === 'proposed') await tx.brandResearch.update({ where: { id: researchId }, data: kept.length
      ? { status: 'confirmed', findings: kept, confirmedAt: now, confirmedById: userId, expiresAt: new Date(now.getTime() + researchFreshDays[kind] * day) } : { status: 'rejected' } });
    const started = await this.releaseWeek(tx, row?.weekDraftId);
    return [keep.length ? 'Cảm ơn bạn, đội sẽ dùng những điều này khi lên kế hoạch.' : 'Được, đội bỏ hết những điều đó.', started ? 'Đội bắt đầu soạn kế hoạch tuần.' : ''].filter(Boolean).join(' ');
  }

  /** Starts a week that waited for research, once all of it is answered. True when it started now. Callers hold the lock. */
  private async releaseWeek(tx: Tx, draftId: string | null | undefined, late = false) {
    if (!draftId) return false;
    if (!late && await tx.brandResearch.count({ where: { weekDraftId: draftId, status: { in: ['running', 'proposed'] } } })) return false;
    const started = await tx.weekDraft.updateMany({ where: { id: draftId, status: 'drafting', researchUntil: { not: null } }, data: { researchUntil: null, startedAt: new Date() } });
    if (!started.count) return false;
    if (!await this.jobs.send(tx, queues.weekDraft, { draftId })) throw new Error('Không thể xếp lịch soạn kế hoạch tuần.');
    return true;
  }

  /** Every minute: a week that waited long enough is drafted with what the team has. */
  async settleWeeks() {
    const late = await this.database.weekDraft.findMany({ where: { status: 'drafting', researchUntil: { lte: new Date() } }, select: { id: true, brandId: true }, take: 100 });
    for (const { id, brandId } of late) await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.releaseWeek(tx, id, true);
    });
  }
}

const uuid = new ZodBody(z.uuid());

@Roles('brand_owner', 'brand_member', 'ops', 'admin')
@Controller()
export class BrandResearchController {
  constructor(private readonly research: BrandResearchService) {}

  @Get('brands/:id/research')
  list(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.research.list(id, request.session.user);
  }

  @Post('brands/:id/research')
  @HttpCode(200)
  ask(@Param('id', uuid) id: string, @Body(new ZodBody(researchInputSchema)) body: z.infer<typeof researchInputSchema>, @Req() request: AuthenticatedRequest) {
    return this.research.ask(id, body.kinds, request.session.user);
  }

  @Delete('research/:id')
  remove(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.research.remove(id, request.session.user);
  }
}
