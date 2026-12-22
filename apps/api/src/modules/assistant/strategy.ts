import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Post, Req } from '@nestjs/common';
import {
  appTaskWaitDays, brandStrategySchema, cardBodySchemas, postsForLesson, strategyConfirmInputSchema, strategySections, strategyWaitDays,
  type Assumption, type SessionUser, type StrategyConfirmInput, type StrategySection, type StrategyVersion,
} from '@campaign/shared';
import type { BrandStrategyRun, BrandStrategySection, Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { confirmedResearch } from '../knowledge/brand-researcher';
import { KnowledgeService, videoStream, type ResolvedKnowledge } from '../knowledge/knowledge.service';
import { postFigures } from '../knowledge/learning-signals';
import { StrategyDrafter, type StrategyFacts } from '../knowledge/strategy-drafter';
import { StrategyStore, strategyDataOf, strategySourcesOf, type StrategyProposal } from '../knowledge/strategy';
import { ProfileQuestions } from '../owner-chat/profile-questions';
import { AppTasks, strategyDrafting, type AppWork } from './app-tasks';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { learningOf, refreshDueSince } from './learning-state';
import { vnDate } from './week';

type Tx = Prisma.TransactionClient;
type Made = { row: BrandStrategySection; current: BrandStrategySection | null };

type StrategyContext = { facts: StrategyFacts; sections: StrategySection[]; knowledge: ResolvedKnowledge; open: Assumption[]; declined: { section: string; body: string }[] };

/**
 * "Chiến lược" (design section 3): drafted in the background once the profile is complete, then put to the brand's own
 * members on one card. Nothing is in use before they say yes, and nothing they confirmed is written over.
 */
@Injectable()
export class StrategyPlans implements AppWork {
  private readonly logger = new Logger('StrategyPlans');

  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly jobs: JobsService, private readonly knowledge: KnowledgeService,
    private readonly store: StrategyStore, private readonly drafter: StrategyDrafter, private readonly questions: ProfileQuestions,
    private readonly apps: AppTasks,
  ) {}

  /** Sections with nothing in use and nothing waiting: all a draft fills. */
  private async empty(db: Tx, brandId: string): Promise<StrategySection[]> {
    const rows = [...await db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' } }), ...await this.store.waiting(db, brandId)];
    return strategySections.filter((section) => section !== 'assumptions' && !rows.some((row) => row.section === section));
  }

  async get(brandId: string, user: SessionUser) {
    const { member } = await this.brands.access(user, brandId);
    return this.read(this.database, brandId, member);
  }

  private async read(db: Tx, brandId: string, canEdit: boolean) {
    const [brand, confirmed, waiting, voice, avoid, missing, drafting, empty, ready, card, learning] = await Promise.all([
      db.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true } }),
      db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' } }),
      this.store.waiting(db, brandId), this.knowledge.brandVoice(db, brandId),
      db.brandAnswer.findFirst({ where: { brandId, field: 'facts.avoid', status: 'confirmed' }, select: { text: true } }),
      this.questions.missing(db, brandId), strategyDrafting(db, brandId), this.empty(db, brandId), this.drafter.ready(brandId),
      db.actionCard.findFirst({ where: { brandId, kind: 'strategy_review', state: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
      learningOf(db, brandId),
    ]);
    const people = await db.user.findMany({ where: { id: { in: confirmed.flatMap((row) => row.confirmedById ?? []) } }, select: { id: true, name: true } });
    const view = (row?: BrandStrategySection): StrategyVersion | null => row ? {
      id: row.id, body: row.body, pillars: strategyDataOf(row).pillars ?? null, sources: [...new Set(strategySourcesOf(row).map((source) => source.type))], reason: row.reason,
      at: (row.confirmedAt ?? row.proposedAt).toISOString(), byName: people.find((person) => person.id === row.confirmedById)?.name ?? null, isDemo: row.isDemo,
    } : null;
    return brandStrategySchema.parse({
      brandName: brand.name, canEdit,
      sections: strategySections.map((section) => ({ section, confirmed: view(confirmed.find((row) => row.section === section)), proposed: view(waiting.find((row) => row.section === section)) })),
      voice: { text: voice ? `Xưng "${voice.payload.selfPronoun}", gọi "${voice.payload.audiencePronoun}". ${voice.payload.language ?? ''}`.trim() : null, avoid: avoid?.text ?? null },
      missing: missing.length, drafting, canDraft: canEdit && ready && !missing.length && !drafting && empty.length > 0, cardId: card?.id ?? null, learning,
    });
  }

  /** "Soạn chiến lược": whoever asks is a member, and the card comes to them (Q25). No limit on how often; the plan's allowance is the only one. */
  async ask(brandId: string, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    if (!await this.drafter.ready(brandId)) throw ruleViolation('STRATEGY_UNAVAILABLE', 'Đội chưa soạn chiến lược được lúc này. Bạn thử lại sau nhé.');
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const missing = (await this.questions.missing(tx, brandId)).length;
      if (missing) throw ruleViolation('PROFILE_INCOMPLETE', `Hồ sơ còn thiếu ${missing} câu. Bạn trả lời xong thì đội mới soạn được.`);
      if (!(await this.empty(tx, brandId)).length) throw ruleViolation('NOTHING_TO_DRAFT', 'Mục nào cũng đã có nội dung. Muốn đổi mục nào, bạn nhắn đội ở khung chat nhé.');
      if (!await strategyDrafting(tx, brandId)) await this.start(tx, brandId, user.id);
      return this.read(tx, brandId, true);
    });
  }

  /** The first draft starts by itself when the profile is complete, once per brand. */
  private async due(db: Tx, brandId: string) {
    return !await db.brandStrategyRun.count({ where: { brandId, kind: 'draft' } }) && !(await this.questions.missing(db, brandId)).length && (await this.empty(db, brandId)).length > 0;
  }

  /** Inside a member's action that may have completed the profile. Callers hold the lock. */
  async startIfDue(tx: Tx, brandId: string, userId: string) {
    if (!await this.due(tx, brandId) || !await this.drafter.ready(brandId)) return false;
    await this.start(tx, brandId, userId);
    return true;
  }

  /** When a member opens the chat: the profile may have been completed on its own page. */
  async startOnVisit(brandId: string, userId: string) {
    try {
      if (!await this.due(this.database, brandId) || !await this.drafter.ready(brandId)) return;
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        await this.startIfDue(tx, brandId, userId);
      });
    } catch (error) {
      this.logger.error(`Không xếp được việc soạn chiến lược cho ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** What another look may propose to change: what is in use, and "đã thử gì" even while empty. Not what still waits for an answer. */
  private async refreshable(db: Tx, brandId: string): Promise<StrategySection[]> {
    const [confirmed, waiting] = await Promise.all([db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' }, select: { section: true } }), this.store.waiting(db, brandId)]);
    return strategySections.filter((section) => section !== 'assumptions' && (section === 'tried' || confirmed.some((row) => row.section === section)) && !waiting.some((row) => row.section === section));
  }

  /** A month after the last look, or 8 more posts with numbers, whichever comes first (design 3.4); only once a strategy is in use. */
  async refreshDue(db: Tx, brandId: string) {
    if (!await this.drafter.ready(brandId, 'strategy_refresh') || await strategyDrafting(db, brandId)) return false;
    const first = await db.brandStrategySection.findFirst({ where: { brandId, status: 'confirmed', section: { not: 'assumptions' } }, orderBy: { confirmedAt: 'asc' }, select: { confirmedAt: true } });
    if (!first?.confirmedAt || !(await this.refreshable(db, brandId)).length) return false;
    const runs = await db.brandStrategyRun.findMany({ where: { brandId }, orderBy: { createdAt: 'desc' }, take: 20, select: { kind: true, status: true, createdAt: true } });
    const failed = runs[0]?.kind === 'refresh' && !['done', 'empty'].includes(runs[0].status);
    if (failed && runs[0].createdAt.getTime() > Date.now() - 86_400_000) return false;
    const looked = runs.find((run) => run.kind === 'refresh' && ['done', 'empty'].includes(run.status))?.createdAt;
    return refreshDueSince(db, brandId, looked ?? first.confirmedAt);
  }

  /** Callers hold the lock. */
  async refreshIfDue(tx: Tx, brandId: string, userId: string) {
    if (await this.refreshDue(tx, brandId)) await this.start(tx, brandId, userId, 'refresh');
  }

  private async start(tx: Tx, brandId: string, userId: string, kind: 'draft' | 'refresh' = 'draft') {
    const run = await tx.brandStrategyRun.create({ data: { brandId, kind, requestedById: userId } });
    if (!await this.jobs.send(tx, queues.strategyDraft, { runId: run.id })) throw new Error('Không thể xếp lịch soạn chiến lược.');
  }

  /** The background job. The model is asked before the lock, because it takes a while; a second run finds the work done. An outside app is waited for. */
  async run(runId: string) {
    const run = await this.database.brandStrategyRun.findUnique({ where: { id: runId } });
    const context = await this.prepare(runId);
    if (!run || !context) return;
    const { brandId } = run;
    const task = run.kind === 'refresh' ? 'strategy_refresh' : 'strategy_draft';
    if (await this.drafter.byApp(brandId, task)) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        if (!await tx.brandStrategyRun.count({ where: { id: runId, status: 'drafting' } })) return;
        await this.apps.open(tx, { task, brandId, subjectId: runId, waitUntil: new Date(Date.now() + appTaskWaitDays * 86_400_000) });
      });
      return;
    }
    const { facts, sections, open, declined, knowledge } = context;
    await this.finish(runId, context, task === 'strategy_refresh' ? await this.drafter.refresh(facts, sections, declined.map((row) => row.body), knowledge) : await this.drafter.draft(facts, sections, open, knowledge));
  }

  async giveUp(runId: string) {
    const context = await this.prepare(runId);
    return context && this.finish(runId, context, null);
  }

  /** A run with no section left to look at is finished here: there is nothing to ask. */
  async prepare(runId: string) {
    const context = await this.gather(runId);
    if (!context || context.sections.length) return context;
    await this.finish(runId, context, []);
    return null;
  }

  private async gather(runId: string): Promise<(StrategyContext & { kind: string }) | null> {
    const run = await this.database.brandStrategyRun.findUnique({ where: { id: runId } });
    if (run?.status !== 'drafting') return null;
    const { brandId, kind } = run;
    const [facts, knowledge] = await Promise.all([this.facts(brandId), this.knowledge.resolveFor(this.database, brandId, videoStream)]);
    if (kind !== 'refresh') {
      const [sections, held] = await Promise.all([this.empty(this.database, brandId), this.store.assumptions(this.database, brandId)]);
      return { kind, facts, sections, knowledge, open: held?.items.filter((item) => item.status === 'open') ?? [], declined: [] };
    }
    const [figures, sections, declined] = await Promise.all([
      postFigures(this.database, brandId), this.refreshable(this.database, brandId),
      this.database.brandStrategySection.findMany({ where: { brandId, status: 'rejected' }, orderBy: { proposedAt: 'desc' }, take: 10, select: { section: true, body: true } }),
    ]);
    // Too few posts to compare: their numbers are left out rather than read into.
    const posts = figures.posts.length < postsForLesson ? [] : figures.posts.slice(0, 30).map((post) => ({
      id: post.id, text: `«${post.topic}» (${post.traits.map((trait) => `${trait.label} ${trait.value}`).join(', ')}): ${post.views} lượt xem sau ${figures.hours} giờ, ${post.above ? 'cao hơn' : 'không cao hơn'} mức giữa ${figures.median}`,
    }));
    return { kind, facts: { ...facts, posts }, sections, knowledge, open: [], declined };
  }

  question(context: object) {
    const { kind, facts, sections, open, declined, knowledge } = context as StrategyContext & { kind: string };
    return kind === 'refresh' ? this.drafter.refreshRequest(facts, sections, declined.map((row) => row.body), knowledge) : this.drafter.draftRequest(facts, sections, open, knowledge);
  }

  /** `result`: proposals that passed their checks, or null when nothing readable came back. Everything stays a proposal until a member says yes. */
  async finish(runId: string, context: object, result: unknown): Promise<string | null> {
    const run = await this.database.brandStrategyRun.findUniqueOrThrow({ where: { id: runId } });
    const proposed = result as StrategyProposal[] | null;
    const made = run.kind === 'refresh' ? await this.finishRefresh(run, (context as StrategyContext).declined, proposed) : await this.finishDraft(run, proposed);
    if (made === null) return null;
    return made ? `Đã tạo ${made} mục đề xuất, chờ thành viên duyệt trên thẻ.` : 'Không mục nào qua được kiểm tra nguồn, nên không đề xuất gì.';
  }

  private finishDraft({ id: runId, brandId, requestedById: userId }: BrandStrategyRun, drafted: StrategyProposal[] | null) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandStrategyRun.count({ where: { id: runId, status: 'drafting' } })) return null;
      // Answered or proposed while the draft was being written: their own words stay.
      const still = new Set<StrategySection>([...await this.empty(tx, brandId), 'assumptions']);
      const made: Made[] = [];
      for (const proposal of drafted ?? []) {
        if (!still.has(proposal.section)) continue;
        const saved = await this.store.propose(tx, brandId, proposal, userId);
        if (saved.row) made.push(saved);
      }
      const written = made.some((item) => item.row.section !== 'assumptions');
      await tx.brandStrategyRun.update({ where: { id: runId }, data: { status: drafted === null ? 'failed' : written ? 'done' : 'empty', finishedAt: new Date() } });
      if (made.length) {
        await this.card(tx, brandId, made, written
          ? 'Đội soạn xong chiến lược cho kênh rồi. Bạn bỏ tích mục nào chưa đúng rồi duyệt nhé. Mục còn trống đội sẽ hỏi bạn dần.'
          : 'Đội chưa đủ thông tin để viết chiến lược. Đây là những điều đội cần hỏi thêm, bạn xem giúp nhé.');
      } else {
        await tx.chatMessage.create({ data: { brandId, role: 'assistant', text: drafted === null
          ? 'Đội chưa soạn xong được chiến lược. Bạn mở mục Chiến lược rồi bấm soạn lại giúp mình nhé.' : 'Đội xem lại rồi, chiến lược chưa có gì cần thêm.' } });
      }
      return made.length;
    });
  }

  private finishRefresh({ id, brandId, requestedById: userId }: BrandStrategyRun, declined: StrategyContext['declined'], proposed: StrategyProposal[] | null) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandStrategyRun.count({ where: { id, status: 'drafting' } })) return null;
      const still = new Set(await this.refreshable(tx, brandId));
      const made: Made[] = [];
      for (const proposal of proposed ?? []) {
        if (!still.has(proposal.section) || declined.some((row) => row.section === proposal.section && row.body === proposal.body)) continue;
        const saved = await this.store.propose(tx, brandId, proposal, userId);
        if (saved.row) made.push(saved);
      }
      // Nobody asked for this look, so nothing is said when it changes nothing.
      await tx.brandStrategyRun.update({ where: { id }, data: { status: proposed === null ? 'failed' : made.length ? 'done' : 'empty', finishedAt: new Date() } });
      if (made.length) await this.card(tx, brandId, made, `Đội xem lại chiến lược theo những bài gần đây và đề xuất đổi ${made.length} mục. Bạn xem trước và sau, bỏ tích mục nào chưa đúng rồi duyệt nhé. Bản đang dùng giữ nguyên tới khi bạn duyệt.`);
      return made.length;
    });
  }

  private async facts(brandId: string): Promise<StrategyFacts> {
    const [brand, menu, stories, posts, research] = await Promise.all([
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, name: true, channelType: true, industry: true } }),
      this.database.menuItem.findMany({ where: { brandId, archivedAt: null }, orderBy: { name: 'asc' }, take: 60, select: { name: true } }),
      this.database.brandMaterial.findMany({ where: { brandId }, orderBy: { key: 'asc' }, take: 12, select: { id: true, text: true } }),
      this.database.content.findMany({
        where: { brandId, status: 'posted', metrics: { some: {} } }, orderBy: [{ postedAt: 'desc' }, { id: 'asc' }], take: 20,
        select: { id: true, postedAt: true, planItem: { select: { topic: true, channel: true } }, metrics: { orderBy: { checkpointHours: 'desc' }, take: 1 } },
      }),
      confirmedResearch(this.database, brandId),
    ]);
    return {
      brand, research: research.flatMap((row) => row.claims.map((text) => ({ id: row.id, text }))), dishes: menu.map((row) => row.name), stories: stories.map((row) => ({ id: row.id, text: row.text.slice(0, 600) })),
      posts: posts.map(({ id, postedAt, planItem, metrics: [row] }) => ({
        id, text: `${postedAt ? `${vnDate(postedAt)}, ` : ''}${planItem.channel}, «${planItem.topic}»: ${row.views} lượt xem, ${row.likes} thích, ${row.comments} bình luận, ${row.shares} chia sẻ, ${row.saves} lưu`,
      })),
    };
  }

  /** Waits two weeks; after that the proposals leave the card and stay in the history. */
  private card(tx: Tx, brandId: string, made: Made[], text: string) {
    const body = cardBodySchemas.strategy_review.parse({ sections: made.map(({ row, current }) => ({
      id: row.id, section: row.section, body: row.body, pillars: strategyDataOf(row).pillars, before: current?.body ?? null, reason: row.reason?.slice(0, 300) ?? null,
      sources: [...new Set(strategySourcesOf(row).map((source) => source.type))],
    })) });
    return createAssistantCard(tx, brandId, 'strategy_review', { title: made.length > 1 ? 'Chiến lược cho kênh' : 'Sửa chiến lược', body }, text, new Date(Date.now() + strategyWaitDays * 86_400_000));
  }

  /** A change asked for in the chat: a proposal beside what is in use, on a card that shows both. */
  proposeChange(brandId: string, proposal: StrategyProposal, userId: string): Promise<'made' | 'waiting' | 'same'> {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const saved = await this.store.propose(tx, brandId, proposal, userId);
      if (!saved.row) return saved.known === 'confirmed' ? 'same' : 'waiting';
      await this.card(tx, brandId, [saved], saved.current ? 'Đội ghi lại điều bạn vừa nói. Bạn xem trước và sau, đúng thì duyệt nhé.' : 'Đội ghi điều này vào chiến lược, bạn xem rồi duyệt nhé.');
      return 'made';
    });
  }

  /** The owner's answer on the card. Returns what to say back. Callers hold the lock. */
  async settle(tx: Tx, card: { brandId: string; payload: unknown }, keep: string[], percents: number[] | undefined, userId: string) {
    const { sections } = cardBodySchemas.strategy_review.parse((card.payload as CardPayload).body);
    if (keep.some((id) => !sections.some((row) => row.id === id))) throw new ApiError(400, 'INVALID_INPUT', 'Thẻ vừa đổi. Tải lại rồi chọn lại giúp mình nhé.');
    let saved = 0;
    for (const row of sections) {
      const right = keep.includes(row.id);
      if (await this.store.settle(tx, card.brandId, row.id, right, userId, right && row.pillars ? percents : undefined) && right) saved += 1;
    }
    await this.store.tidyCards(tx, card.brandId, userId);
    if (!keep.length) return 'Được, đội bỏ những mục đó. Chiến lược đang dùng giữ nguyên.';
    return saved ? `Đã duyệt ${saved} mục chiến lược. Từ bài sau đội làm theo hướng này.` : 'Các mục này đã được xử lý trước đó nên không có gì đổi.';
  }

  /** "Duyệt các mục chờ" on the page. */
  async confirm(brandId: string, { ids }: StrategyConfirmInput, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.store.confirm(tx, brandId, ids, user.id);
      return this.read(tx, brandId, true);
    });
  }
}

const uuid = new ZodBody(z.uuid());

@Roles('brand_owner', 'brand_member', 'ops', 'admin')
@Controller('brands/:id/strategy')
export class StrategyController {
  constructor(private readonly strategy: StrategyPlans) {}

  @Get()
  get(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.strategy.get(id, request.session.user);
  }

  @Post('draft')
  @HttpCode(200)
  draft(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.strategy.ask(id, request.session.user);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(@Param('id', uuid) id: string, @Body(new ZodBody(strategyConfirmInputSchema)) body: StrategyConfirmInput, @Req() request: AuthenticatedRequest) {
    return this.strategy.confirm(id, body, request.session.user);
  }
}
