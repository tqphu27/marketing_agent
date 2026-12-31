import { Body, Controller, Get, HttpCode, Inject, Injectable, Logger, Param, Post, Req } from '@nestjs/common';
import {
  cardBodySchemas, defaultWeekPosts, rhythmNote, weekAppWaitHours, weekOptionsSchema, ideaBankChangeSchema, ideaBankSchema, maxPostDaysAhead, weekDraftInputSchema, weekDraftResponseSchema,
  type IdeaBankChange, type SessionUser, type WeekDraftInput, type WeekDraftResponse,
} from '@campaign/shared';
import type { ActionCard, Prisma, WeekDraft } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { JobsService, queues } from '../jobs/jobs.service';
import type { PickedIdea, PickOptions } from '../knowledge/idea-suggester';
import { openOccasions } from '../occasions/open-occasions';
import { confirmedStrategy } from '../knowledge/strategy';
import { SettingsService } from '../settings/settings.service';
import { AppTasks, weekDrafting, type AppWork } from './app-tasks';
import type { CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { IdeaBank, type Known, pickWeek, pillarTurns, placeWeek } from './idea-bank';
import { dishNeeded, personaOf } from './ideas';
import { activePause, type Actor } from './pipeline-events';
import { PostChanges } from './post-changes';
import { BrandResearchService } from './research';
import { VideoWorkflow } from './video-workflow';
import { addDays, vnDate, weekRange, weekStartOf } from './week';
import { sendWeekCard, weekPosts } from './week-card';

type Tx = Prisma.TransactionClient;
/** Fewer free days than this and "tuần này" is nearly over: the team takes next week unless told otherwise. */
const enoughDays = 3;
/** Nobody is watching a button here, so the model may take longer than for a single post. */
const suggestWaitMs = 90_000;
type WeekContext = { known: Known; from: string | null; options: PickOptions; /** The bank alone is not enough. */ ask: boolean };
const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/**
 * "Soạn kế hoạch tuần" (plan 10.14): the team drafts a whole week from its idea bank in the background and sends one card.
 * Approving the card approves every post left on it; nothing is charged until each post is delivered.
 */
@Injectable()
export class WeekPlans implements AppWork {
  private readonly logger = new Logger(WeekPlans.name);

  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly settings: SettingsService,
    private readonly jobs: JobsService, private readonly workflow: VideoWorkflow, private readonly bank: IdeaBank,
    private readonly posts: PostChanges, private readonly apps: AppTasks, private readonly research: BrandResearchService, @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** From the plan screen the team also says it in the chat, where the card will arrive. */
  async ask(brandId: string, input: WeekDraftInput, user: SessionUser, options: { fromChat?: boolean } = {}): Promise<WeekDraftResponse> {
    await this.brands.requireMember(user, brandId);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const asked = await this.request(tx, brandId, input, user.id);
      if (options.fromChat && !asked.already && !asked.researching) await this.research.offer(tx, brandId);
      if (!options.fromChat && !asked.already) {
        const now = Date.now();
        await tx.chatMessage.create({ data: { brandId, role: 'user', authorId: user.id, createdAt: new Date(now), text: `Soạn kế hoạch tuần ${dayMonth(asked.weekStart)}${input.note ? `: ${input.note}` : ''}` } });
        await tx.chatMessage.create({ data: { brandId, role: 'assistant', createdAt: new Date(now + 1), text: [
          asked.researching ? `Đội tìm hiểu trước rồi mới soạn ${asked.count} bài cho tuần ${dayMonth(asked.weekStart)}. Tìm xong đội soạn luôn, kèm thẻ ở đây để bạn bỏ điều sai; chậm nhất ${weekAppWaitHours} giờ nữa đội soạn với những gì đã có.`
            : `Đội đang soạn ${asked.count} bài cho tuần ${dayMonth(asked.weekStart)}. Xong đội gửi một thẻ ở đây để bạn duyệt cả tuần.`,
          rhythmNote(asked.count, asked.usual),
        ].filter(Boolean).join(' ') } });
      }
      return asked;
    });
  }

  /**
   * "Tự soạn kế hoạch tuần": from Saturday 8:00 to the end of Sunday, Vietnam time, brands with the switch on get next
   * week drafted the usual way, once. Run every hour, so a pause lifted or a restart in between does not lose the week.
   * Saturday, because an outside app may take a day to pick the ideas and the week still has to start on Monday.
   */
  async autoPlan(now = new Date()) {
    const clock = new Date(now.getTime() + 7 * 3_600_000);
    if (!(clock.getUTCDay() === 0 || (clock.getUTCDay() === 6 && clock.getUTCHours() >= 8))) return;
    const weekStart = addDays(weekStartOf(now), 7);
    const week = new Date(`${weekStart}T00:00:00Z`);
    const brands = await this.database.brand.findMany({
      where: { autoPlanWeeksAt: { not: null }, OR: [{ autoPlannedWeek: null }, { autoPlannedWeek: { lt: week } }] }, select: { id: true },
    });
    for (const { id } of brands) {
      try {
        await this.database.$transaction((tx) => this.autoPlanBrand(tx, id, weekStart, week));
      } catch (error) {
        this.logger.warn(`Không tự soạn được kế hoạch tuần cho ${id}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`);
      }
    }
  }

  private async autoPlanBrand(tx: Tx, brandId: string, weekStart: string, week: Date) {
    await lockBrand(tx, brandId);
    const brand = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { autoPlanWeeksAt: true, autoPlanWeeksById: true, autoPlannedWeek: true } });
    const userId = brand.autoPlanWeeksById;
    if (!brand.autoPlanWeeksAt || !userId || (brand.autoPlannedWeek && brand.autoPlannedWeek >= week)) return;
    if (!await tx.brandMember.count({ where: { brandId, userId } }) || await activePause(tx, brandId, 'plan_draft')) return;
    // Any post already in that week is the owner's own plan for it, and a draft on its way or on a card is theirs to settle.
    if ((await this.freeDays(tx, brandId, weekStart)).length < 7) return;
    for (const draft of await tx.weekDraft.findMany({ where: { brandId, weekStart: week, status: { not: 'failed' } } })) {
      if (draft.status !== 'drafting' || await weekDrafting(tx, draft)) return;
    }
    await tx.brand.update({ where: { id: brandId }, data: { autoPlannedWeek: week } });
    let text: string;
    try {
      const asked = await this.request(tx, brandId, { weekStart }, userId);
      text = `Đội đang tự soạn ${asked.count} bài cho tuần ${dayMonth(weekStart)} vì bạn đang bật Tự soạn kế hoạch tuần. Xong đội gửi thẻ ở đây.`;
    } catch (error) {
      // A rule said no before anything was written, such as a profile with no dish yet.
      if (!(error instanceof ApiError)) throw error;
      text = `Đội chưa tự soạn được kế hoạch tuần ${dayMonth(weekStart)}. ${error.message}`;
    }
    await tx.chatMessage.create({ data: { brandId, role: 'assistant', text } });
  }

  /** Queues a draft, or says what that week already has. Callers hold the brand lock. */
  async request(tx: Tx, brandId: string, input: WeekDraftInput, userId: string): Promise<WeekDraftResponse> {
    const today = vnDate(new Date());
    const thisWeek = weekStartOf(new Date());
    let weekStart = input.weekStart ? weekStartOf(new Date(`${input.weekStart}T00:00:00+07:00`)) : thisWeek;
    if (!input.weekStart && (await this.freeDays(tx, brandId, thisWeek)).length < enoughDays) weekStart = addDays(thisWeek, 7);
    if (weekStart < thisWeek || weekStart > addDays(today, maxPostDaysAhead)) throw ruleViolation('INVALID_WEEK', `Đội chỉ soạn được từ tuần này tới ${maxPostDaysAhead} ngày nữa.`);
    if (!await tx.menuItem.count({ where: { brandId, archivedAt: null } })) throw dishNeeded();

    const open = await this.open(tx, brandId, weekStart, input.note);
    if (open) return open;
    const free = await this.freeDays(tx, brandId, weekStart);
    if (!free.length) throw ruleViolation('WEEK_FULL', `Tuần ${dayMonth(weekStart)} không còn ngày trống. Bạn chọn tuần khác, hoặc dời, huỷ bớt bài trong tuần đó.`);
    // Not said: as many as the confirmed strategy sets for a week.
    const usual = await this.usual(tx, brandId);
    const count = Math.min(input.count ?? usual ?? defaultWeekPosts, free.length);
    const researching = Boolean(input.research?.length);
    const draft = await tx.weekDraft.create({ data: { brandId, weekStart: new Date(`${weekStart}T00:00:00Z`), count, note: input.note, requestedById: userId, researchUntil: researching ? new Date(Date.now() + weekAppWaitHours * 3_600_000) : null } });
    if (researching) await this.research.request(tx, brandId, input.research!, userId, draft.id);
    else if (!await this.jobs.send(tx, queues.weekDraft, { draftId: draft.id })) throw new Error('Không thể xếp lịch soạn kế hoạch tuần.');
    return weekDraftResponseSchema.parse({ status: 'drafting', already: false, weekStart, count, cardId: null, usual, researching });
  }

  /** Posts a week in the confirmed strategy. */
  private async usual(db: Tx, brandId: string) {
    return (await confirmedStrategy(db, brandId)).find((row) => row.section === 'rhythm')?.perWeek ?? null;
  }

  async options(brandId: string, user: SessionUser) {
    await this.brands.access(user, brandId);
    return weekOptionsSchema.parse({ usual: await this.usual(this.database, brandId) });
  }

  /** A week being drafted or waiting for the owner is not drafted twice. A new request goes onto its card, for them to send. */
  private async open(tx: Tx, brandId: string, weekStart: string, note?: string): Promise<WeekDraftResponse | null> {
    const drafts = await tx.weekDraft.findMany({ where: { brandId, weekStart: new Date(`${weekStart}T00:00:00Z`), status: { in: ['drafting', 'planned', 'sent'] } }, orderBy: { createdAt: 'desc' } });
    for (const draft of drafts) {
      const answer = (status: 'drafting' | 'waiting', count: number, cardId: string | null = null) => weekDraftResponseSchema.parse({ status, already: true, weekStart, count, cardId });
      if (draft.status === 'drafting') {
        if (await weekDrafting(tx, draft)) return answer('drafting', draft.count);
        await tx.weekDraft.update({ where: { id: draft.id }, data: { status: 'failed' } });
        continue;
      }
      if (draft.status === 'planned') {
        if (await tx.jobRun.count({ where: { kind: 'plan_draft', state: 'queued', idea: { weekDraftId: draft.id } } })) return answer('drafting', draft.count);
        continue;
      }
      const left = (await weekPosts(tx, draft.id)).length;
      if (!left || !draft.cardId) continue;
      const card = await tx.actionCard.findUnique({ where: { id: draft.cardId } });
      let cardId = draft.cardId;
      if (card?.state !== 'pending' || card.expiresAt <= new Date()) {
        // Its card ran out before the owner answered: the same posts come back on a new one.
        await tx.weekDraft.update({ where: { id: draft.id }, data: { status: 'planned' } });
        cardId = (await sendWeekCard(tx, draft.id, this.config.CARD_TTL_HOURS))?.id ?? cardId;
      }
      if (note) {
        const { payload } = await tx.actionCard.findUniqueOrThrow({ where: { id: cardId } });
        const old = payload as CardPayload;
        await tx.actionCard.update({ where: { id: cardId }, data: { payload: { ...old, body: { ...old.body, draftNote: note } } as Prisma.InputJsonObject } });
      }
      return answer('waiting', left, cardId);
    }
    return null;
  }

  /** Days of the week from tomorrow on that hold no post. */
  private async freeDays(tx: Tx, brandId: string, weekStart: string) {
    const { start, end } = weekRange(weekStart);
    const when = { gte: start, lt: end };
    const [ideas, items] = await Promise.all([
      tx.contentIdea.findMany({ where: { brandId, scheduledAt: when, OR: [{ planItem: null }, { planItem: { status: { not: 'cancelled' } } }] }, select: { scheduledAt: true } }),
      tx.planItem.findMany({ where: { brandId, scheduledAt: when, status: { not: 'cancelled' } }, select: { scheduledAt: true } }),
    ]);
    const busy = new Set([...ideas, ...items].map((row) => vnDate(row.scheduledAt)));
    const today = vnDate(new Date());
    return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)).filter((day) => day > today && !busy.has(day));
  }

  /**
   * The background job. Ideas are asked for before the lock, because a model takes a while; a second run finds the draft
   * done. When an outside app picks the ideas, the week waits for it at most a day, and the chat says so.
   */
  async run(draftId: string) {
    const context = await this.prepare(draftId);
    if (!context) return;
    const brandId = context.known.brand.id;
    if (context.ask && await this.bank.byApp(brandId)) return this.handOver(draftId, brandId);
    await this.finish(draftId, context, context.ask ? await this.bank.suggest(context.known, { ...context.options, waitMs: suggestWaitMs }) : null);
  }

  private handOver(draftId: string, brandId: string) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const draft = await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
      if (draft.status !== 'drafting') return;
      const waitUntil = new Date(Date.now() + weekAppWaitHours * 3_600_000);
      if (!await this.apps.open(tx, { task: 'idea_suggest', brandId, subjectId: draftId, waitUntil })) return;
      await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: `Đội đang chọn ý cho tuần ${dayMonth(weekStartOfDraft(draft))}, lần này có thể lâu hơn thường lệ. Chậm nhất ${weekAppWaitHours} giờ nữa đội dùng những ý sẵn có để soạn tiếp. Bạn không cần chờ ở đây, soạn xong đội gửi thẻ để bạn duyệt.` } });
    });
  }

  /** Nobody picked in time: the week is drafted from the bank and by rule, as with no model. */
  async giveUp(draftId: string) {
    const context = await this.prepare(draftId);
    return context && this.finish(draftId, context, null);
  }

  async prepare(draftId: string): Promise<WeekContext | null> {
    const draft = await this.database.weekDraft.findUnique({ where: { id: draftId } });
    if (draft?.status !== 'drafting') return null;
    const { brandId, count, note } = draft;
    const known = await this.bank.read(brandId);
    const ahead = await this.freeDays(this.database, brandId, weekStartOfDraft(draft));
    const from = ahead[0] ?? null;
    const waiting = await this.bank.ready(this.database, brandId, known.knowledge, from ?? undefined);
    const occasions = from ? await openOccasions(this.database, known.brand.industry, from, ahead.at(-1)) : [];
    // A bank full of older ideas would hide an occasion, so one ahead with no idea yet is reason enough to ask.
    // What the owner just confirmed is only of use to ideas picked after it.
    const learnt = await this.database.brandResearch.count({ where: { weekDraftId: draftId, status: 'confirmed' } }) > 0;
    const missed = occasions.length > 0 && !waiting.some((idea) => idea.useUntil);
    return {
      known, from, ask: known.dishes.length > 0 && (Boolean(note) || missed || learnt || waiting.length < count + 2),
      options: { count: Math.min(10, count + 3), note: note ?? undefined, waiting: waiting.slice(0, 30).map((idea) => idea.topic), occasions },
    };
  }

  question(context: object) {
    const { known, options } = context as WeekContext;
    return this.bank.request(revived(known), options);
  }

  /** `suggested`: ideas that passed their checks, or null when nobody was asked or answered. */
  async finish(draftId: string, context: object, result: unknown, dropped?: string[]): Promise<string | null> {
    const { from: firstDay, ...rest } = context as WeekContext;
    const suggested = result as PickedIdea[] | null;
    const known = revived(rest.known);
    const from = firstDay ?? undefined;
    const draft = await this.database.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
    const { brandId, count, note } = draft;
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const current = await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
      if (current.status !== 'drafting') return null;
      const added = new Set(await this.bank.keep(tx, brandId, known, this.bank.allowed(known, suggested ?? [], dropped).fresh));
      let ready = await this.bank.ready(tx, brandId, known.knowledge, from);
      const { mix } = known;
      const turns = pillarTurns(mix, count);
      let filled = false;
      for (const pillar of mix.pillars) {
        const short = turns.filter((name) => name === pillar.name).length - ready.filter((idea) => idea.pillar === pillar.name).length;
        // Two more than needed, so the week can still mix its subjects.
        if (short > 0) filled = (await this.bank.keep(tx, brandId, known, this.bank.byRuleForPillar(known, pillar), short + 2)).length > 0 || filled;
      }
      if (filled) ready = await this.bank.ready(tx, brandId, known.knowledge, from);
      if (ready.length < count) {
        await this.bank.keep(tx, brandId, known, this.bank.byRuleForWeek(known), count + 3 - ready.length);
        ready = await this.bank.ready(tx, brandId, known.knowledge, from);
      }
      const free = await this.freeDays(tx, brandId, weekStartOfDraft(draft));
      const size = Math.min(count, free.length);
      // Only ideas written after the owner's request follow it, so those go first.
      const asked = note ? pickWeek(ready.filter((idea) => idea.kept || added.has(idea.topic.trim().toLocaleLowerCase('vi-VN'))), size, mix) : [];
      const past = [...mix.past, ...asked.flatMap((idea) => mix.pillars.find((row) => row.name === idea.pillar)?.name ?? [])];
      const picks = [...asked, ...pickWeek(ready.filter((idea) => !asked.includes(idea)), size - asked.length, { ...mix, past })];
      const week = placeWeek(picks, free);
      if (!week.length) {
        await tx.weekDraft.update({ where: { id: draftId }, data: { status: 'failed' } });
        await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: free.length
          ? 'Đội chưa có ý nào đủ mới cho tuần này. Bạn kể thêm một chuyện thật hoặc thêm món, chủ đề vào Hồ sơ rồi nhờ đội soạn lại nhé.'
          : `Tuần ${dayMonth(weekStartOfDraft(draft))} vừa kín lịch nên đội không thêm bài nữa.` } });
        return 'Tuần này không xếp được bài nào.';
      }
      const [{ business }, brand, user, member, branches, used] = await Promise.all([
        this.settings.get(tx),
        tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, channelType: true } }),
        tx.user.findUniqueOrThrow({ where: { id: draft.requestedById }, select: { name: true } }),
        tx.brandMember.findFirst({ where: { brandId, userId: draft.requestedById }, select: { role: true } }),
        tx.branch.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
        tx.contentIdea.groupBy({ by: ['branchId'], where: { brandId }, _count: true }),
      ]);
      const uses = new Map(branches.map(({ id }) => [id, used.find((row) => row.branchId === id)?._count ?? 0]));
      await tx.weekDraft.update({ where: { id: draftId }, data: { status: 'planned', count: week.length, noteRead: !note || asked.length === picks.length } });
      for (const { idea, day } of week) {
        const branchId = [...uses].sort((a, b) => a[1] - b[1])[0]?.[0];
        if (branchId) uses.set(branchId, uses.get(branchId)! + 1);
        const ideaId = randomUUID();
        await tx.contentIdea.create({ data: {
          id: ideaId, brandId, menuItemId: idea.menuItemId, branchId, topic: idea.topic, keyMessage: idea.keyMessage, materialKey: idea.materialKey ?? `idea.${ideaId}`,
          scheduledAt: new Date(`${day}T07:30:00+07:00`), personaName: personaOf(brand, member?.role, user.name), credits: business.VIDEO_IDEA_CREDITS, weekDraftId: draftId,
        } });
        await tx.ideaBankItem.update({ where: { id: idea.id }, data: { status: 'used', ideaId } });
        await this.workflow.enqueue(tx, brandId, ideaId, 'plan_draft', undefined, { actor: 'owner', actorId: draft.requestedById });
      }
      const chosen = week.filter(({ idea }) => added.has(idea.topic.trim().toLocaleLowerCase('vi-VN'))).length;
      return `Giữ ${added.size}/${suggested?.length ?? 0} ý vào kho. Kế hoạch tuần có ${week.length} bài, trong đó ${chosen} bài từ các ý này; chủ thương hiệu nhận thẻ để duyệt.`;
    });
  }

  /** The owner's answer on the week's card. Returns what to say back. Callers hold the brand lock. */
  async settle(tx: Tx, card: ActionCard, action: 'primary' | 'secondary', input: { drop: string[]; note?: string; auto?: boolean }, userId: string): Promise<string> {
    const { draftId } = cardBodySchemas.week_review.parse((card.payload as CardPayload).body);
    const draft = await tx.weekDraft.findUniqueOrThrow({ where: { id: draftId } });
    const posts = await weekPosts(tx, draftId);
    const drop = new Set(action === 'secondary' ? posts.map((post) => post.id) : input.drop);
    const kept = posts.filter((post) => !drop.has(post.id));
    if (action === 'primary' && !kept.length) throw new ApiError(400, 'INVALID_INPUT', 'Bạn giữ lại ít nhất một bài, hoặc bấm Soạn lại.');
    for (const post of posts) if (drop.has(post.id)) await this.posts.apply(tx, card.brandId, post.id, { type: 'cancel', delivered: false }, userId);
    if (action === 'secondary') {
      const again = await this.request(tx, card.brandId, { weekStart: weekStartOfDraft(draft), count: draft.count, note: input.note }, userId);
      return `Đội bỏ bản này và đang soạn lại ${again.count} bài cho tuần ${dayMonth(again.weekStart)}. Xong đội gửi thẻ mới ở đây.`;
    }
    const by: Actor = { actor: 'owner', actorId: userId };
    for (const post of kept) for (const run of post.idea!.jobs) await this.workflow.approvePlan(tx, run, by, input.auto);
    const asking = kept.length - (await tx.brandMaterial.count({ where: { brandId: card.brandId, key: { in: kept.map((post) => post.idea!.materialKey) } } }));
    return `Đội bắt đầu viết ${kept.length} bài${posts.length > kept.length ? `, bỏ ${posts.length - kept.length} bài bạn không chọn` : ''}. ${asking > 0 ? 'Bài nào chưa có chuyện thật, đội sẽ hỏi bạn ở thẻ riêng. ' : ''}Credit chỉ trừ khi giao từng bài.`;
  }

  async ideas(brandId: string, user: SessionUser) {
    await this.brands.access(user, brandId);
    return ideaBankSchema.parse({ data: await this.bank.list(brandId) });
  }

  async changeIdea(brandId: string, id: string, change: IdeaBankChange, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    await this.bank.change(brandId, id, change);
  }
}

/** What came back from JSON has its dates as text. */
const revived = (known: Known): Known => ({ ...known, posts: known.posts.map((row) => ({ ...row, scheduledAt: new Date(row.scheduledAt) })) });
const weekStartOfDraft = (draft: WeekDraft) => draft.weekStart.toISOString().slice(0, 10);
const uuid = new ZodBody(z.uuid());

@Roles('brand_owner', 'brand_member', 'ops', 'admin')
@Controller('brands/:id')
export class WeekPlansController {
  constructor(private readonly weeks: WeekPlans) {}

  @Post('week-drafts')
  @HttpCode(200)
  ask(@Param('id', uuid) id: string, @Body(new ZodBody(weekDraftInputSchema)) body: WeekDraftInput, @Req() request: AuthenticatedRequest) {
    return this.weeks.ask(id, body, request.session.user);
  }

  @Get('week-options')
  options(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.weeks.options(id, request.session.user);
  }

  @Get('idea-bank')
  ideas(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.weeks.ideas(id, request.session.user);
  }

  @Post('idea-bank/:itemId')
  @HttpCode(204)
  changeIdea(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Body(new ZodBody(ideaBankChangeSchema)) body: IdeaBankChange, @Req() request: AuthenticatedRequest) {
    return this.weeks.changeIdea(id, itemId, body, request.session.user);
  }
}
