import { brandHealthClaim } from '../knowledge/health-claims';
import { Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Param, Post, Req } from '@nestjs/common';
import {
  appTaskWaitDays, brandResearchListSchema, cardBodySchemas, researchFields, researchFreshDays, researchInputSchema, researchKindLabels, researchKinds, researchKindSchema, type ResearchKind, type SessionUser,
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
import { BrandResearcher, findingsOf, withoutPeople, type ResearchAnswer, type ResearchFacts } from '../knowledge/brand-researcher';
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
/** A card goes out once every angle asked for is in; one that takes this long is not waited for. */
const gatherMs = 2 * 3_600_000;
/** How long the owner has to take finds out on the card. */
const reviewDays = 7;
/** An offer to look is about the plan being made now. */
const offerDays = 2;

/**
 * "Tìm hiểu thêm" (design section 5, tier B): a member asks, an outside app or the server searches, code checks every quote against
 * its page. Nothing starts by itself. What passes is in use at once; one card lets the owner take out what is wrong. Only the
 * lines for their profile wait for a yes.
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

  /** Every research card of a brand, its body read. */
  private async reviews(db: Tx, brandId: string) {
    const rows = await db.actionCard.findMany({ where: { brandId, kind: 'research_review' }, select: { id: true, state: true, expiresAt: true, payload: true } });
    return rows.flatMap((row) => {
      const body = cardBodySchemas.research_review.safeParse((row.payload as CardPayload).body).data;
      return body ? [{ ...row, body, open: row.state === 'pending' && Boolean(row.expiresAt && row.expiresAt > new Date()) }] : [];
    });
  }

  /** The card of each record the owner can still answer, by record. */
  private async cards(db: Tx, brandId: string) {
    return new Map((await this.reviews(db, brandId)).filter((card) => card.open).flatMap((card) => card.body.sections.map((section) => [section.researchId, card.id] as const)));
  }

  /**
   * Puts on one card everything found that no card has shown yet. It waits while an angle is still being searched, unless `late`.
   * Callers hold the lock.
   */
  private async gather(tx: Tx, brandId: string, late = false) {
    if (!late && await tx.brandResearch.count({ where: { brandId, status: 'running' } })) return false;
    const cards = await this.reviews(tx, brandId);
    const shown = new Set(cards.flatMap((card) => card.body.sections.map((section) => section.researchId)));
    const fresh = (await tx.brandResearch.findMany({ where: { brandId, status: 'confirmed', confirmedById: null, expiresAt: { gt: new Date() } }, orderBy: [{ finishedAt: 'desc' }, { id: 'asc' }] }))
      .filter((row) => !shown.has(row.id));
    const sections = researchKinds.flatMap((kind) => {
      const row = fresh.find((item) => item.kind === kind);
      const findings = findingsOf(row?.findings);
      return row && findings.length ? [{ researchId: row.id, kind, findings }] : [];
    });
    if (!sections.length) return false;
    const asked = new Set(cards.filter((card) => card.open).flatMap((card) => card.body.answers.map((row) => row.id)));
    const answers = (await tx.brandAnswer.findMany({ where: { brandId, status: 'proposed', source: 'research', field: { in: [...researchFields] } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }))
      .filter((row, index, all) => !asked.has(row.id) && all.findIndex((other) => other.field === row.field) === index).map(({ id, field, text }) => ({ id, field, text }));
    const body = cardBodySchemas.research_review.parse({ sections, answers });
    await createAssistantCard(tx, brandId, 'research_review', { title: 'Điều đội tìm được', body },
      `Đội tìm hiểu xong và dùng luôn những điều này, bạn không cần làm gì thêm. Thấy điều nào sai thì bỏ tích rồi xác nhận.${answers.length ? ' Phần điền vào Hồ sơ chỉ được ghi khi bạn xác nhận.' : ''}`, new Date(Date.now() + reviewDays * day));
    return true;
  }

  /** Starts a look into each kind; one already on its way or waiting for the owner is not started twice. Callers hold the lock. */
  async request(tx: Tx, brandId: string, asked: ResearchKind[] | undefined, userId: string, weekDraftId?: string, pasted?: string) {
    const open = await this.kinds(tx, brandId);
    if (!open.length) throw ruleViolation('RESEARCH_OFF', 'Đội chưa nhận tìm hiểu thêm lúc này. Bạn cứ soạn kế hoạch như bình thường nhé.');
    const kinds = asked ?? open;
    const material = pasted ? withoutPeople(pasted) || null : null;
    if (kinds.some((kind) => !open.includes(kind))) throw ruleViolation('NO_ADDRESS', 'Bạn thêm địa chỉ vào Hồ sơ thì đội mới tìm hiểu quanh đó được.');
    const byApp = await this.researcher.by(brandId) === 'app';
    // An app costs the plan nothing. The gateway still checks that what is left covers the whole run.
    if (!byApp && await remainingModelAllowance(this.database, brandId) <= 0) throw ruleViolation('ALLOWANCE_SPENT', 'Hạn mức của gói đã hết nên đội chưa tìm hiểu thêm được. Bạn cứ soạn kế hoạch như bình thường nhé.');
    const cards = await this.cards(tx, brandId);
    for (const kind of new Set(kinds)) {
      // Pasted words tell what viewers ask and watch, not what is around the address.
      const given = kind === 'local_area' ? null : material;
      const live = await tx.brandResearch.findMany({ where: { brandId, kind, status: { in: ['running', 'proposed'] } }, orderBy: { createdAt: 'desc' } });
      const going = live.find((row) => row.status === 'running' || cards.has(row.id));
      if (going) {
        if (weekDraftId || (given && going.status === 'running')) await tx.brandResearch.update({ where: { id: going.id }, data: { weekDraftId, material: given ?? undefined } });
        continue;
      }
      await tx.brandResearch.updateMany({ where: { id: { in: live.map((row) => row.id) } }, data: { status: 'expired' } });
      const row = await tx.brandResearch.create({ data: { brandId, kind, question: researchKindLabels[kind], material: given, requestedById: userId, weekDraftId } });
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
    return 'Đội bắt đầu tìm hiểu. Xong đội gửi thẻ kèm nguồn ở đây, bạn thấy điều nào sai thì bỏ.';
  }

  private wait(tx: Tx, brandId: string, id: string) {
    return this.apps.open(tx, { task: 'research', brandId, subjectId: id, waitUntil: new Date(Date.now() + appTaskWaitDays * day) });
  }

  private async queue(tx: Tx, researchId: string) {
    if (!await this.jobs.send(tx, queues.research, { researchId })) throw new Error('Không thể xếp lịch tìm hiểu.');
  }

  async ask(brandId: string, { kinds, material }: z.infer<typeof researchInputSchema>, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.request(tx, brandId, kinds, user.id, undefined, material);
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
      const card = (await this.reviews(tx, row.brandId)).find((item) => item.open && item.body.sections.some((section) => section.researchId === id));
      if (card) {
        const sections = card.body.sections.filter((section) => section.researchId !== id);
        if (sections.length) await tx.actionCard.update({ where: { id: card.id }, data: { payload: { ...(card.payload as Prisma.JsonObject), body: { sections, answers: card.body.answers } as unknown as Prisma.InputJsonObject } } });
        else {
          for (const answer of card.body.answers) await this.settleAnswer(tx, row.brandId, answer.id, false, user.id);
          await tx.actionCard.update({ where: { id: card.id }, data: { state: 'expired' } });
        }
      }
      const gone = await tx.brandResearch.findUnique({ where: { id }, select: { weekDraftId: true } });
      await tx.brandResearch.deleteMany({ where: { id } });
      await this.releaseWeek(tx, gone?.weekDraftId);
      await this.gather(tx, row.brandId);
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
      facts: { brand, dishes: menu.map((item) => item.name), areas: branches.map((item) => item.address), note: draft?.note ?? null, material: row.material },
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
    const said = await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandResearch.count({ where: { id, status: 'running' } })) return null;
      const label = researchKindLabels[kind].toLowerCase();
      if (!checked) {
        await tx.brandResearch.update({ where: { id }, data: { status: 'failed', material: null, finishedAt: new Date() } });
        await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: `Đội chưa tìm được điều gì đủ chắc về ${label}.${await this.releaseWeek(tx, row.weekDraftId) ? ' Đội soạn kế hoạch tuần với những gì đã có.' : ''}` } });
        await this.gather(tx, brandId);
        return 'Ghi nhận là không tìm được gì đủ chắc.';
      }
      let proposed = 0;
      for (const { field, text } of checked.answers) {
        if (await brandHealthClaim(tx, brandId, text)) continue;
        // What the owner said in the chat or a link they sent is answered first.
        if (await tx.brandAnswer.count({ where: { brandId, field, status: 'proposed', source: { not: 'research' } } })) continue;
        const made = await this.answers.propose(tx, brandId, field, text, 'research', userId);
        if (made.id || made.known === 'proposed') proposed += 1;
      }
      // In use from now: `confirmedById` stays empty until the owner answers the card.
      const now = new Date();
      await tx.brandResearch.update({ where: { id }, data: { status: 'confirmed', findings: checked.findings, material: null, finishedAt: now, confirmedAt: now, expiresAt: new Date(now.getTime() + researchFreshDays[kind] * day) } });
      await this.gather(tx, brandId);
      const started = await this.releaseWeek(tx, row.weekDraftId);
      if (started) await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: 'Đội tìm hiểu xong nên bắt đầu soạn kế hoạch tuần luôn.' } });
      return `Giữ ${checked.findings.length} nhận định và dùng ngay, đề xuất điền ${proposed} mục hồ sơ chờ chủ thương hiệu xác nhận.${dropped}`;
    });
    // What was pasted is not kept, also not in the record of the task.
    await this.database.appTask.updateMany({ where: { task: 'research', subjectId: id }, data: { context: {} } });
    return said;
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
    const { sections, answers } = cardBodySchemas.research_review.parse((card.payload as CardPayload).body);
    for (const row of answers) await this.settleAnswer(tx, card.brandId, row.id, keep.includes(row.id), userId);
    const now = new Date();
    for (const { researchId, kind, findings } of sections) {
      const row = await tx.brandResearch.findUnique({ where: { id: researchId } });
      // `proposed`: found before finds were used without waiting.
      if (row?.status !== 'confirmed' && row?.status !== 'proposed') continue;
      const kept = findings.filter((item) => keep.includes(item.id));
      await tx.brandResearch.update({ where: { id: researchId }, data: kept.length ? {
        status: 'confirmed', findings: kept, confirmedById: userId,
        ...(row.status === 'proposed' && { confirmedAt: now, expiresAt: new Date(now.getTime() + researchFreshDays[kind] * day) }),
      } : { status: 'rejected' } });
      await this.releaseWeek(tx, row.weekDraftId);
    }
    return keep.length ? 'Cảm ơn bạn, đội dùng đúng những điều bạn giữ lại.' : 'Được, đội bỏ hết những điều đó.';
  }

  /** Starts a week that waited for research, once all of it is answered. True when it started now. Callers hold the lock. */
  private async releaseWeek(tx: Tx, draftId: string | null | undefined, late = false) {
    if (!draftId) return false;
    if (!late && await tx.brandResearch.count({ where: { weekDraftId: draftId, status: 'running' } })) return false;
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
    // An angle nobody comes back with does not hold up what the others found.
    const waiting = await this.database.brandResearch.findMany({
      where: { status: 'confirmed', confirmedById: null, finishedAt: { lte: new Date(Date.now() - gatherMs), gt: new Date(Date.now() - day) } }, distinct: ['brandId'], select: { brandId: true }, take: 100,
    });
    for (const { brandId } of waiting) await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.gather(tx, brandId, true);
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
    return this.research.ask(id, body, request.session.user);
  }

  @Delete('research/:id')
  remove(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.research.remove(id, request.session.user);
  }
}
