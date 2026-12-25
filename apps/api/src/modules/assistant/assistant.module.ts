import { Body, Controller, Get, Headers, HttpCode, Inject, Injectable, Logger, Module, type OnApplicationBootstrap, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  actionCardSchema, assistantChatInputSchema, useVersionInputSchema, chatMessageActionSchema, chatSubjectListSchema, assistantMessageSchema, assistantThreadSchema, assistantTodoSchema,
  billingSchema, cardActionDataSchemas, cardActionInputSchema, figuresInputSchema, type FiguresInput,  noteRequiredOnSecondary, cardKindSchema, cardLabels, creditEntrySchema, idempotencyKeySchema,
  postCancelInputSchema, postMoveInputSchema, type PostMoveInput,
  type ActionCard, type AssistantChatInput, type AssistantMessage, type ChatSubjectView, type SessionUser,
  brandFieldLabels, brandFieldSchema, factTopicLabels, factTopicSchema, itemKindLabels, itemKindSchema, usualItemKind,
  brandAnswerLimit, cardBodySchemas, chatToolInputSchemas, sessionUserSchema, type AdminProposalTool, nextQuestionSchema, publishPackSchema, type MediaView, type teamWork,
} from '@campaign/shared';
import type { ActionCard as CardRow, ChatMessage as MessageRow, Prisma } from '@prisma/client';
import type { Response } from 'express';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { notFound } from '../../core/domain-error';
import { Roles } from '../auth/access.guard';
import { JobsService, queues } from '../jobs/jobs.service';
import { BrandsModule } from '../brands/brands.module';
import { simulatedTopUp } from '../billing/providers';
import { BrandsService } from '../brands/brands.service';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { FilesModule } from '../files/files.module';
import { FilesService } from '../files/files.service';
import { OwnerChatModule } from '../owner-chat/owner-chat.module';
import { ChatArchive } from '../owner-chat/chat-archive';
import { ChatAgent, ToolRefusal, type ChatActions } from '../owner-chat/chat-agent';
import { heicToJpeg } from '../owner-chat/chat-document';
import { attachmentKindOf, heicMime, storedAttachments } from '../owner-chat/chat-files';
import { findSubject, pickableSubjects, subjectColumns, subjectOfRow, subjectViews } from '../owner-chat/chat-subject';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { FactService } from '../knowledge/facts';
import { LessonService } from '../knowledge/lessons';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { SettingsModule } from '../settings/settings.module';
import { SettingsService } from '../settings/settings.service';
import { BrandOverviewController, BrandOverviewService } from './brand-overview';
import { JobInspectorController, JobInspectorService } from './job-inspector';
import { stageOf } from './stage';
import { MediaService } from './media';
import { createAssistantCard, type CardPayload } from './assistant-cards';
import { lockBrand, nextCreditEntry } from './credit-balance';
import { VideoGenerator } from './video-generation';
import { VideoWorkflow } from './video-workflow';
import { AppExecutor } from './app-executor';
import { AppTasks, strategyDrafting, weekDrafting } from './app-tasks';
import { autoApprovalOf, promised } from './auto-approve';
import { PipelineMonitorController, PipelineMonitorService } from './pipeline-monitor';

/** Cards about one planned post carry its contentId in the body. */
const contentOf = (card: { payload: unknown }) => {
  const id = ((card.payload as { body?: { contentId?: unknown } } | null)?.body ?? {}).contentId;
  return typeof id === 'string' ? id : null;
};
import { ChatTurns } from '../owner-chat/chat-turns';
import { ProfileQuestions } from '../owner-chat/profile-questions';
import { StrategyStore } from '../knowledge/strategy';
import { StrategyController, StrategyPlans } from './strategy';
import { InsightsController, InsightsService } from './insights';
import { BrandProfileController, BrandProfileService } from './brand-profile';
import { LinkProfileService } from './link-profile';
import { IdeasController, IdeasService } from './ideas';
import { byPostCode } from './post-code';
import { PostChanges } from './post-changes';
import { PostReports } from './post-reports';
import { PostReminders, remindAgainHours } from './post-reminders';
import { IdeaBank } from './idea-bank';
import { BrandResearchController, BrandResearchService } from './research';
import { LearningLoop } from './learning';
import { BrandGrantsController, BrandGrantsService } from './brand-grants';
import { addDays, weekStartOf } from './week';
import { WeekPlans, WeekPlansController } from './week-plans';

const uuid = new ZodBody(z.uuid());
const chatInput = new ZodBody(assistantChatInputSchema);
const useVersionInput = new ZodBody(useVersionInputSchema);
const moveInput = new ZodBody(postMoveInputSchema);
const cancelInput = new ZodBody(postCancelInputSchema);
const actInput = new ZodBody(cardActionInputSchema);
const figuresInput = new ZodBody(figuresInputSchema);
const threadQuery = new ZodBody(z.object({ after: z.coerce.date().optional(), before: z.coerce.date().optional() }));
const limitQuery = new ZodBody(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }));
const idempotency = new ZodBody(idempotencyKeySchema);

const number = new Intl.NumberFormat('vi-VN');

/** What the team says after a card is settled. Plain statements of what was recorded, no promises of steps not built yet. */
const acknowledgements: Partial<Record<ActionCard['kind'], Partial<Record<'primary' | 'secondary', string>>>> = {
  link_input: { primary: 'Đội đang đọc link của bạn. Xong sẽ gửi ngay ở đây những điều tìm được để bạn xem lại.', secondary: 'Được, mình sẽ hỏi bạn từng bước.' },
  question: { primary: 'Mình đã ghi lại câu trả lời.', secondary: 'Mình bỏ qua câu này.' },
  brand_review: { primary: 'Hồ sơ đã được xác nhận.', secondary: 'Mình đã ghi lại phần bạn muốn sửa trong hồ sơ.' },
  plan_review: { primary: 'Kế hoạch đã được duyệt.', secondary: 'Mình đã ghi lại phần bạn muốn chỉnh trong kế hoạch.' },
  asset_request: { secondary: 'Mình sẽ dùng ảnh có sẵn của bạn.' },
  asset_review: { primary: 'Nội dung đã được duyệt.', secondary: 'Mình đã ghi lại yêu cầu sửa.' },
  publish_pack: { primary: 'Mình đã ghi nhận bài đã đăng.', secondary: 'Được, mình sẽ nhắc lại sau.' },
  metrics_request: { primary: 'Mình đã lưu số liệu bạn nhập.', secondary: 'Không sao, mốc này sẽ không tính vào báo cáo.' },
  budget_raise: { secondary: 'Được, kế hoạch sẽ chờ đến khi bạn nạp thêm.' },
  weekly_report: { primary: 'Đội đang soạn kế hoạch tuần sau. Xong đội gửi thẻ ngay ở đây để bạn duyệt.', secondary: 'Được, để sau nhé.' },
  fact_review: { primary: 'Cảm ơn bạn, đội sẽ nhớ điều này khi làm bài.', secondary: 'Được, đội bỏ điều này.' },
  link_review: { secondary: 'Được, đội bỏ hết những điều đó.' },
  post_change: { secondary: 'Được, đội giữ bài như cũ.' },
  strategy_review: { secondary: 'Được, đội bỏ những mục đó.' },
  research_review: { secondary: 'Được, đội bỏ hết những điều đó.' },
  research_offer: { secondary: 'Được, để sau nhé. Khi cần, bạn nhờ đội ở cuối màn Chiến lược.' },
};

/** Placeholder until the model loop exists (spec 9.1 step 2): fixed text so the interface can be exercised. */
const PAGE_SIZE = 50;
const SYNC_OVERLAP_MS = 5000;
const FIXED_REPLY = 'Mình đã nhận tin nhắn của bạn. Phần trả lời thông minh đang được hoàn thiện, trong lúc này bạn dùng các thẻ và danh sách việc nhé.';

/** What a review card said the next change costs: nothing while free ones are left. */
const revisionPrice = (body: unknown) => {
  const card = cardBodySchemas.asset_review.safeParse(body).data;
  return card && card.revisionsLeft === 0 ? card.revisionCredits : 0;
};

const proposalWords: Record<string, string> = { tuan_nay: 'Tuần này', tuan_sau: 'Tuần sau', them: 'Thêm', sua: 'Sửa', ngung: 'Ngừng' };
/** A value of a proposal in the owner's words: the card never shows a code, a raw date or a bare number for a price. */
function proposalValue(tool: AdminProposalTool, key: string, value: unknown): string {
  if (value === true) return 'Có';
  if (key === 'gia' && typeof value === 'number') return `${value.toLocaleString('vi-VN')}đ`;
  const text = String(value);
  if (key === 'tuan' || key === 'viec') return proposalWords[text] ?? text;
  if (key === 'ngay') return text.split('-').reverse().join('/');
  if (key === 'loai' && tool === 'de_xuat_sua_ho_so') return itemKindLabels[itemKindSchema.parse(text)];
  if (key === 'loai') {
    const field = brandFieldSchema.safeParse(text).data;
    return field ? brandFieldLabels[field] : factTopicLabels[factTopicSchema.parse(text)];
  }
  return text;
}

type CardWithMessages = CardRow;
@Injectable()
export class AssistantService {
  private readonly logger = new Logger('AssistantService');

  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly media: MediaService,
    private readonly videoWorkflow: VideoWorkflow, @Inject(CONFIG) private readonly config: Config,
    private readonly chatAgent: ChatAgent, private readonly chatArchive: ChatArchive, private readonly ideas: IdeasService, private readonly facts: FactService, private readonly answers: BrandAnswerService,
    private readonly questions: ProfileQuestions, private readonly links: LinkProfileService,
    private readonly profile: BrandProfileService, private readonly insights: InsightsService, private readonly posts: PostChanges, private readonly weeks: WeekPlans, private readonly research: BrandResearchService, private readonly settings: SettingsService,
    private readonly jobs: JobsService, private readonly reports: PostReports, private readonly turns: ChatTurns, private readonly files: FilesService,
    private readonly strategy: StrategyPlans, private readonly strategyStore: StrategyStore,
    private readonly learning: LearningLoop, private readonly lessons: LessonService,
    private readonly audit: AuditService,
  ) {}

  /** Members act on their brand whatever their system role; ops and admin read any other brand (BrandsService.access). */
  private access(user: SessionUser, brandId: string) {
    return this.brands.access(user, brandId);
  }

  private toCard(row: CardWithMessages, names: Map<string, string> = new Map(), media: Map<string, MediaView[]> = new Map()): ActionCard {
    const kind = cardKindSchema.parse(row.kind);
    const payload = row.payload as CardPayload;
    const contentId = contentOf(row);
    const result = row.result as { action: 'primary' | 'secondary'; note: string | null; data?: Record<string, unknown> | null; auto?: boolean } | null;
    const labels = cardLabels[kind];
    return actionCardSchema.parse({
      id: row.id, kind, state: row.state === 'pending' && row.expiresAt <= new Date() ? 'expired' : row.state, title: payload.title, context: payload.context ?? null, dueAt: payload.dueAt ?? null,
      body: payload.body ?? {}, primaryLabel: labels.primary, secondaryLabel: labels.secondary ?? null,
      expiresAt: row.expiresAt.toISOString(), confirmedAt: row.confirmedAt?.toISOString() ?? null,
      result: result ? { action: result.action, label: result.auto ? 'Đã tự duyệt kế hoạch' : labels.done[result.action], note: result.note, data: result.data ?? null, actedBy: row.actedById && !result.auto ? names.get(row.actedById) ?? null : null } : null,
      createdAt: row.createdAt.toISOString(),
      ...(contentId && media.has(contentId) ? { media: media.get(contentId) } : {}),
    });
  }

  /** The files named in a message, checked and stored as what the message keeps of them. */
  private async attachFiles(brandId: string, named: AssistantChatInput['attachments'], user: SessionUser) {
    const unique = [...new Map(named.map((item) => [item.fileId, item])).values()];
    const stored = [];
    for (const item of unique) {
      const file = await this.files.requireOwnedReady(item.fileId, user.id, 'chat');
      if (await this.database.chatMessage.count({ where: { brandId, attachments: { array_contains: [{ fileId: item.fileId }] } } })) {
        throw new ApiError(400, 'FILE_ALREADY_SENT', 'Tệp này đã được gửi trước đó. Chọn lại tệp để gửi.');
      }
      stored.push({ fileId: file.id, name: item.name, mime: file.mime });
    }
    return stored;
  }

  private toMessage(row: MessageRow & { card: CardRow | null }, viewerId: string, names: Map<string, string>, media: Map<string, MediaView[]> = new Map(), subjects: Map<string, ChatSubjectView> = new Map()): AssistantMessage {
    return assistantMessageSchema.parse({
      id: row.id, role: row.role, text: row.text, createdAt: row.createdAt.toISOString(), replyToId: row.replyToId,
      author: row.authorId ? names.get(row.authorId) ?? null : null, mine: row.authorId === viewerId,
      card: row.card ? this.toCard(row.card, names, media) : null,
      subject: subjects.get(row.subjectId ?? '') ?? null, action: chatMessageActionSchema.safeParse(row.action).data ?? null,
      attachments: storedAttachments(row.attachments).map((file) => ({
        name: file.name, kind: attachmentKindOf(file.mime),
        previewUrl: attachmentKindOf(file.mime) !== 'image' ? null : heicMime(file.mime)
          ? `/api/v1/brands/${row.brandId}/chat/images/${file.fileId}` : this.files.mediaUrl(file.fileId),
      })),
    });
  }

  async previewChatImage(brandId: string, fileId: string, user: SessionUser) {
    await this.access(user, brandId);
    const message = await this.database.chatMessage.findFirst({
      where: { brandId, attachments: { array_contains: [{ fileId }] } }, select: { authorId: true, attachments: true },
    });
    const file = storedAttachments(message?.attachments).find((file) => file.fileId === fileId);
    if (!message?.authorId || !file || !heicMime(file.mime)) throw notFound();
    const { data } = await this.files.readOwned(fileId, message.authorId, 'chat');
    try {
      return await heicToJpeg(data);
    } catch {
      throw new ApiError(422, 'UNREADABLE_IMAGE', 'Không mở được ảnh này.');
    }
  }

  /** One query for every member named in a page of messages and cards. */
  private async names(ids: (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.database.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((user) => [user.id, user.name]));
  }

  private async balance(brandId: string) {
    const last = await this.database.creditLedger.findFirst({ where: { accountId: brandId }, orderBy: { createdAt: 'desc' }, select: { balanceAfter: true } });
    return last?.balanceAfter ?? 0;
  }

  async billing(brandId: string, user: SessionUser) {
    await this.access(user, brandId);
    const rows = await this.database.creditLedger.findMany({ where: { accountId: brandId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return billingSchema.parse({
      balance: rows[0]?.balanceAfter ?? 0,
      entries: rows.map((row) => creditEntrySchema.parse({
        id: row.id, type: row.type, credits: row.credits, balanceAfter: row.balanceAfter, note: row.note, createdAt: row.createdAt.toISOString(),
      })),
    });
  }

  /** Reads still report overdue cards as expired before the worker records the state and event. */
  expireAll(cardId?: string) {
    const now = new Date();
    return this.database.$transaction(async (tx) => {
      const expired = await tx.actionCard.updateManyAndReturn({
        where: { id: cardId, state: 'pending', expiresAt: { lte: now } }, data: { state: 'expired' },
        select: { id: true, brandId: true, kind: true, expiresAt: true },
      });
      if (expired.length) await tx.cardEngagementEvent.createMany({
        data: expired.map((row) => ({ cardId: row.id, brandId: row.brandId, kind: row.kind, outcome: 'expired', createdAt: row.expiresAt })),
        skipDuplicates: true,
      });
      return expired.length;
    });
  }

  /** First visit: a greeting and the single "paste your link" card. */
  private async start(brandId: string) {
    if (await this.database.chatMessage.count({ where: { brandId } })) return;
    await this.database.$transaction(async (tx) => {
      // Two tabs opening a new brand at once would otherwise each see no message and greet twice.
      await lockBrand(tx, brandId);
      if (await tx.chatMessage.count({ where: { brandId } })) return;
      await createAssistantCard(tx, brandId, 'link_input', { title: 'Dán link trang của bạn', context: 'Facebook, Instagram, TikTok, Google Maps hoặc website.' },
        'Chào bạn, mình sẽ giúp bạn lên kế hoạch và làm nội dung. Bạn có trang hay kênh sẵn thì dán link vào đây nhé.', new Date(Date.now() + this.config.CARD_TTL_HOURS * 3_600_000));
    });
  }

  /**
   * Without a cursor: the newest page. `after`: only messages created and cards changed since then (the poll).
   * `before`: the page of older messages. The poll overlaps by a few seconds so late commits are never skipped; clients dedupe by id.
   */
  async thread(brandId: string, user: SessionUser, cursor: { after?: Date; before?: Date } = {}) {
    const { member } = await this.access(user, brandId);
    if (!cursor.after && !cursor.before && member) {
      await this.start(brandId);
      await this.strategy.startOnVisit(brandId, user.id);
      await this.learning.startOnVisit(brandId, user.id);
      await this.questions.askToday(brandId);
    }
    const syncedAt = new Date();
    const since = cursor.after ? new Date(cursor.after.getTime() - SYNC_OVERLAP_MS) : undefined;
    const rows = since
      ? await this.database.chatMessage.findMany({ where: { brandId, createdAt: { gt: since } }, include: { card: true }, orderBy: { createdAt: 'asc' }, take: PAGE_SIZE * 4 })
      : (await this.database.chatMessage.findMany({
        where: { brandId, ...(cursor.before ? { createdAt: { lt: cursor.before } } : {}) }, include: { card: true }, orderBy: { createdAt: 'desc' }, take: PAGE_SIZE + 1,
      })).reverse();
    const hasOlder = !since && rows.length > PAGE_SIZE;
    const page = await this.chatArchive.hydrate(brandId, hasOlder ? rows.slice(1) : rows);
    const cards = since ? await this.database.actionCard.findMany({ where: { brandId, updatedAt: { gt: since } } }) : [];
    const [names, progressCards, brand, balance, media, subjects, plan, working, held] = await Promise.all([
      this.names([...page.flatMap((row) => [row.authorId, row.card?.actedById]), ...cards.map((card) => card.actedById)]),
      this.database.actionCard.findMany({
        where: { brandId, OR: [{ state: 'confirmed' }, { kind: { in: ['plan_review', 'week_review'] }, state: 'pending', expiresAt: { gt: new Date() } }] },
        select: { kind: true, state: true, result: true, payload: true },
      }),
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, channelType: true, industry: true } }),
      this.balance(brandId),
      this.media.forContents([...page.map((row) => (row.card ? contentOf(row.card) : null)), ...cards.map(contentOf)]),
      subjectViews(this.database, brandId, page.map(subjectOfRow)),
      member ? this.chatAgent.planState(brandId) : { planExhausted: false, planLow: false },
      this.working(brandId),
      promised(this.database, brandId),
    ]);
    const done = new Set(progressCards.filter((card) => card.state === 'confirmed' && (card.result as { action?: string } | null)?.action === 'primary').map((card) => card.kind));
    // A generated plan already has a prepared brand brief, even when the sample skips onboarding.
    if (progressCards.some((card) => card.kind === 'week_review' || (card.kind === 'plan_review' && (card.payload as CardPayload).workflowRunId))) done.add('brand_review');
    if (done.has('link_review')) done.add('brand_review');
    return assistantThreadSchema.parse({
      brandId, usualKind: usualItemKind(brand.channelType, brand.industry), brandName: brand.name, balance, stage: stageOf(done), canWrite: member, ...plan, creditFree: Math.max(0, balance - held), working,
      messages: page.map((row) => this.toMessage(row, user.id, names, media, subjects)),
      cards: cards.map((card) => this.toCard(card, names, media)),
      syncedAt: syncedAt.toISOString(), hasOlder,
    });
  }

  /** What the team is doing for this brand now, so its chat refreshes faster meanwhile. */
  private async working(brandId: string): Promise<(typeof teamWork)[number] | null> {
    const [queued, pauses, drafts, strategy, brand] = await Promise.all([
      this.database.jobRun.findMany({ where: { brandId, state: 'queued' }, select: { kind: true, artifact: { select: { id: true } } } }),
      this.database.pipelinePause.findMany({ where: { resumedAt: null, OR: [{ scope: 'all' }, { scope: 'step' }, { scope: 'brand', value: brandId }] }, select: { scope: true, value: true } }),
      this.database.weekDraft.findMany({ where: { brandId, status: 'drafting' }, orderBy: { createdAt: 'desc' }, take: 5 }),
      strategyDrafting(this.database, brandId),
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { autoApprovePlansAt: true } }),
    ]);
    // A paused step is not being worked on, so the chat does not say it is.
    const runs = queued.filter((run) => !pauses.some((pause) => pause.scope !== 'step' || pause.value === (run.artifact ? 'bundle' : run.kind)));
    if (runs.some((run) => run.kind === 'plan_draft')) return 'plan';
    for (const draft of drafts) if (await weekDrafting(this.database, draft)) return 'plan';
    if (runs.length) return 'write';
    // A plan card just sent may be approved on its own within seconds.
    if (brand.autoApprovePlansAt && await this.database.actionCard.count({
      where: { brandId, kind: { in: ['plan_review', 'week_review'] }, state: 'pending', createdAt: { gt: new Date(Date.now() - 30_000) } },
    })) return 'plan';
    return strategy ? 'strategy' : null;
  }

  async todos(brandId: string, limit: number, user: SessionUser) {
    await this.access(user, brandId);
    const rows = await this.database.actionCard.findMany({ where: { brandId, state: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' }, take: 200 });
    const items = rows.map((row) => {
      const card = this.toCard(row);
      return assistantTodoSchema.parse({
        cardId: card.id, kind: card.kind, title: card.title, context: card.context, dueAt: card.dueAt, expiresAt: card.expiresAt,
        actionLabel: cardLabels[card.kind].todo,
      });
    });
    const urgency = (todo: { dueAt: string | null; expiresAt: string }) => todo.dueAt ?? todo.expiresAt;
    items.sort((a, b) => urgency(a).localeCompare(urgency(b)));
    return { data: items.slice(0, limit), total: items.length };
  }

  /** What the owner can pick for the "Đang nói về" chip, or by typing @. */
  async subjects(brandId: string, user: SessionUser) {
    await this.access(user, brandId);
    return chatSubjectListSchema.parse({ data: await pickableSubjects(this.database, brandId) });
  }

  /** Stores the user's message first so a dropped connection never loses it, then streams the reply. */
  async chat(brandId: string, input: AssistantChatInput, user: SessionUser, response: Response, aborted: () => boolean) {
    await this.brands.requireMember(user, brandId);
    await this.start(brandId);
    const { text, clientId } = input;
    // Each file must be one this member uploaded for the chat and finished; a file can go with one message only.
    const retry = clientId ? await this.database.chatMessage.count({ where: { brandId, clientId } }) : 0;
    const attached = retry ? [] : await this.attachFiles(brandId, input.attachments, user);
    const chip = input.subject ? await findSubject(this.database, brandId, input.subject) : null;
    if (input.subject && !chip) throw new ApiError(400, 'INVALID_SUBJECT', 'Mục đang chọn không còn nữa. Bỏ chọn rồi gửi lại nhé.');
    const names = new Map([[user.id, user.name]]);
    const replyKey = clientId ? `${clientId}:reply` : undefined;
    const userRow = await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const existing = clientId ? await tx.chatMessage.findUnique({ where: { brandId_clientId: { brandId, clientId } }, include: { card: true } }) : null;
      if (existing) return existing;
      await this.turns.checkRate(tx, brandId);
      return tx.chatMessage.create({ data: { brandId, role: 'user', text, authorId: user.id, clientId, subjectType: chip?.type, subjectId: chip?.id, attachments: attached }, include: { card: true } });
    });
    const known = (subject: ChatSubjectView | null | undefined) => new Map(subject ? [[subject.id, subject]] : []);
    const send = (event: object) => { if (!aborted()) response.write(`data: ${JSON.stringify(event)}\n\n`); };
    response.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    send({ type: 'user', message: this.toMessage(userRow, user.id, names, undefined, known(chip)) });
    // Two messages at once are answered one after the other, so neither misses nor repeats what the other did.
    const release = await this.turns.take(brandId).catch((error: unknown) => {
      this.logger.error(`Không giữ được lượt chat của ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (!release) {
      send({ type: 'error', message: 'Đội đang trả lời tin trước. Bạn bấm thử lại sau ít giây nhé.' });
      response.end();
      return;
    }
    try {
      // Looked up after the wait: the same message sent again may have been answered meanwhile.
      const earlier = replyKey ? await this.database.chatMessage.findUnique({ where: { brandId_clientId: { brandId, clientId: replyKey } }, include: { card: true } }) : null;
      const message = earlier ? this.toMessage((await this.chatArchive.hydrate(brandId, [earlier]))[0], user.id, names, undefined, known(chip)) : await this.writeReply({ brandId, user, userRow, text, chip, replyKey, keepBrand: input.keepBrand ?? false, files: storedAttachments(userRow.attachments).length, names }, send, aborted);
      send({ type: 'done', message });
    } catch (error) {
      this.logger.error(`Không lưu được câu trả lời cho ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      send({ type: 'error', message: 'Không gửi được. Thử lại.' });
    } finally {
      await release();
      response.end();
    }
  }

  private async writeReply(
    turn: { brandId: string; user: SessionUser; userRow: { id: string }; text: string; chip: ChatSubjectView | null; replyKey: string | undefined; keepBrand: boolean; files: number; names: Map<string, string> },
    send: (event: object) => void, aborted: () => boolean,
  ) {
    const { brandId, user, userRow, text, chip, replyKey, names } = turn;
    // The model's answer when the chat is on for this brand (plan 10), shown as it is written; else the fixed reply. Cards
    // a tool made are already saved as their own messages; the client picks them up with the conversation.
    const answer = await this.chatAgent.answer({
      brandId, user, messageId: userRow.id, text, subject: chip, keepBrand: turn.keepBrand, files: turn.files,
      ...this.chatActions(brandId, user),
    }, send).catch((error: unknown) => {
      this.logger.error(`Chat của thương hiệu ${brandId} lỗi: ${error instanceof Error ? error.message : String(error)}`);
      send({ type: 'reset' });
      return null;
    });
    if (!answer) {
      for (const word of FIXED_REPLY.split(/(?<= )/)) {
        if (aborted()) break;
        send({ type: 'text', delta: word });
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
    // Saved whole even when the owner stopped or lost the connection: the reply may tell about work already handed over.
    const subject = answer ? answer.subject : chip;
    const about = { subjectType: subject?.type ?? null, subjectId: subject?.id ?? null };
    if (subject && subject.id !== chip?.id) await this.database.chatMessage.update({ where: { id: userRow.id }, data: about });
    const reply = await this.database.chatMessage.create({
      data: { brandId, role: 'assistant', text: answer?.text ?? FIXED_REPLY, clientId: replyKey, replyToId: userRow.id, ...about, ...(answer?.action ? { action: answer.action } : {}) }, include: { card: true },
    });
    return this.toMessage(reply, user.id, names, undefined, new Map(subject ? [[subject.id, subject]] : []));
  }

  /** The services of this module the chat may use, with the brand and the member already set. */
  chatActions(brandId: string, user: SessionUser): ChatActions {
    return {
      createPost: (idea, options) => this.ideas.create(brandId, idea, user, { ...options, fromChat: true }),
      createAutoPost: (options) => this.ideas.createAuto(brandId, {}, user, { ...options, fromChat: true }),
      proposeChange: (change) => this.profile.proposeChange(brandId, change),
      readLinks: async (links) => { await this.profile.readLinks(brandId, { links }, user); },
      changePost: (postId, asked) => this.posts.propose(brandId, postId, asked),
      reportPosted: (postId, told) => this.reports.proposePosted(brandId, postId, told),
      reportFigures: (postId, told) => this.reports.proposeFigures(brandId, postId, told),
      results: (days) => this.insights.results(brandId, user, days),
      planWeek: (input) => this.weeks.ask(brandId, input, user, { fromChat: true }),
      proposeStrategy: (proposal) => this.strategy.proposeChange(brandId, proposal, user.id),
      areas: async () => (await this.settings.get(this.database)).meta.areas,
    };
  }

  /** "Dùng bản này": an earlier version of a post waiting for approval goes back on top. */
  async useVersion(brandId: string, contentId: string, version: number, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.videoWorkflow.useVersion(tx, brandId, contentId, version, { actor: 'owner', actorId: user.id });
    });
  }

  changePost(brandId: string, postId: string, user: SessionUser, asked: Parameters<PostChanges['change']>[3]) {
    return this.posts.change(brandId, postId, user, asked);
  }

  /** "Trả lời tiếp": the next profile question, or the one still waiting. */
  async nextQuestion(brandId: string, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    return nextQuestionSchema.parse({ cardId: (await this.questions.next(brandId))?.cardId ?? null });
  }

  /** Primary buttons carry what their card asks for; some secondary buttons need a note. */
  private validate(kind: ActionCard['kind'], input: z.infer<typeof cardActionInputSchema>) {
    if (input.action === 'secondary') {
      if (!cardLabels[kind].secondary) throw new ApiError(400, 'INVALID_INPUT', 'Thẻ này không có hành động phụ.');
      if (noteRequiredOnSecondary.includes(kind) && (input.note ?? '').length < 3) throw new ApiError(400, 'INVALID_INPUT', 'Ghi rõ bạn muốn sửa gì.');
      return null;
    }
    const schema = (cardActionDataSchemas as Partial<Record<ActionCard['kind'], z.ZodType<Record<string, unknown>>>>)[kind];
    if (!schema) return null;
    return new ZodBody(schema).transform(input.data ?? {});
  }

  async proposeFromMcp(brandId: string, tool: AdminProposalTool, raw: unknown) {
    const input = new ZodBody<Record<string, Prisma.InputJsonValue | null>>(chatToolInputSchemas[tool]).transform(raw);
    const titles: Record<AdminProposalTool, string> = {
      tao_bai_moi: 'Làm bài mới', yeu_cau_sua: 'Sửa bài', de_xuat_ghi_nho: 'Ghi nhớ',
      de_xuat_sua_ho_so: 'Cập nhật hồ sơ', lap_ke_hoach_tuan: 'Soạn kế hoạch tuần',
      de_xuat_doi_ngay: 'Đổi ngày đăng', de_xuat_huy_bai: 'Huỷ bài',
    };
    const fields: Record<string, string> = {
      mon: 'Món, sản phẩm hoặc chủ đề', chu_de: 'Chủ đề', y_chinh: 'Ý chính', ngay: 'Ngày đăng', chi_nhanh: 'Chi nhánh',
      chuyen: 'Chuyện kể', yeu_cau: 'Yêu cầu sửa', loai: 'Mục', noi_dung: 'Nội dung', viec: 'Thao tác', muc: 'Đối tượng',
      ten_moi: 'Tên mới', gia: 'Giá mới', ghi_chu: 'Ghi chú', bo_gia: 'Bỏ giá',
      tuan: 'Tuần', so_bai: 'Số bài', dan_do: 'Dặn dò', gio: 'Giờ đăng',
    };
    return this.database.$transaction(async (tx) => {
      if (!await tx.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound('Không tìm thấy thương hiệu.');
      await lockBrand(tx, brandId);
      const post = typeof input.ma === 'string' ? await tx.planItem.findFirst({
        where: { brandId, ...byPostCode(input.ma) }, select: { id: true, topic: true },
      }) : null;
      if (input.ma && !post) throw notFound('Không tìm thấy bài này.');
      // The chat's own tools, which carry the proposal out, know a post by its plan id.
      if (post) input.ma = post.id;
      const details = [
        ...(post ? [`Bài · ${post.topic}`] : []),
        ...Object.entries(input).flatMap(([key, value]) => fields[key] && value !== null && value !== false ? [`${fields[key]} · ${proposalValue(tool, key, value)}`] : []),
      ];
      const body = cardBodySchemas.admin_proposal.parse({ tool, input, details });
      const existing = await tx.actionCard.findFirst({
        where: { brandId, kind: 'admin_proposal', state: 'pending', expiresAt: { gt: new Date() }, payload: { path: ['body'], equals: body } },
        select: { id: true },
      });
      if (existing) return { cardId: existing.id, pending: true };
      const card = await createAssistantCard(tx, brandId, 'admin_proposal', {
        title: `Đội đề xuất · ${titles[tool]}`, body,
      }, 'Bạn xem đề xuất của đội và bấm đồng ý nếu muốn thực hiện nhé.', new Date(Date.now() + this.config.CARD_TTL_HOURS * 3_600_000));
      return { cardId: card.id, pending: true };
    });
  }

  async runMcpProposal(cardId: string) {
    const card = await this.database.actionCard.findFirst({
      where: { id: cardId, kind: 'admin_proposal', state: 'confirmed', result: { path: ['action'], equals: 'primary' } },
      include: { messages: { select: { id: true }, take: 1 } },
    });
    if (!card?.actedById || !card.messages[0]) return;
    const brandId = card.brandId;
    const actor = await this.database.user.findUnique({ where: { id: card.actedById } });
    if (!actor || actor.status !== 'active') return;
    const member = await this.database.brandMember.findUnique({ where: { brandId_userId: { brandId, userId: actor.id } } });
    if (member?.role !== 'brand_owner') return;
    const user = sessionUserSchema.parse(actor);
    const { tool, input } = cardBodySchemas.admin_proposal.parse((card.payload as CardPayload).body);
    const subject = typeof input.ma === 'string' ? await findSubject(this.database, brandId, { id: input.ma, type: 'post' }) : null;
    const messageId = card.messages[0].id;
    try {
      await this.chatAgent.applyApprovedProposal({ brandId, user, subject, messageId, text: '', keepBrand: true, ...this.chatActions(brandId, user) }, tool, input);
    } catch (error) {
      if (error instanceof ApiError || error instanceof ToolRefusal) {
        await this.database.chatMessage.create({ data: { brandId, role: 'assistant', text: 'Đội chưa thực hiện được đề xuất này. Bạn kiểm tra lại hồ sơ hoặc bài đang chờ nhé.' } });
        return;
      }
      throw error;
    }
  }

  /** The team's own question, answered: into the profile, the strategy, or the brand's notes, always in their words. */
  private async keepAnswer(tx: Prisma.TransactionClient, brandId: string, asked: z.infer<typeof cardBodySchemas.question> & { text: string }, userId: string) {
    if (asked.field) await this.answers.answer(tx, brandId, asked.field, asked.text, userId);
    else if (asked.section) await this.strategyStore.answer(tx, brandId, asked.section, asked.text, userId);
    else if (asked.assumptionId) {
      await this.facts.told(tx, brandId, 'other', `Đội hỏi «${asked.question}», bạn ấy trả lời: ${asked.text}`, userId);
      await this.strategyStore.closeAssumption(tx, brandId, asked.assumptionId);
    } else if (asked.reactionTo) {
      const post = await tx.content.findFirst({ where: { id: asked.reactionTo, brandId }, select: { planItem: { select: { topic: true } } } });
      if (post) await this.facts.told(tx, brandId, 'reaction', `Bài «${post.planItem.topic}»: ${asked.text}`, userId);
    }
  }

  private async recordMetrics(tx: Prisma.TransactionClient, brandId: string, contentId: string, hours: number, data: Record<string, unknown>) {
    if (!await tx.content.findFirst({ where: { id: contentId, brandId }, select: { id: true } })) return;
    const values = { views: Number(data.views), likes: Number(data.likes), comments: Number(data.comments), shares: Number(data.shares), saves: Number(data.saves), source: 'manual' };
    await tx.contentMetric.upsert({
      where: { contentId_checkpointHours: { contentId, checkpointHours: hours } },
      update: values, create: { brandId, contentId, checkpointHours: hours, ...values },
    });
  }

  /** Pretend top-up for trying things locally (FEATURE_SIMULATED_TOPUP); real money goes through the billing module. The action transaction already owns the brand lock. */
  private async topUp(tx: Prisma.TransactionClient, brandId: string, credits: number) {
    const { balance, createdAt } = await nextCreditEntry(tx, brandId);
    const balanceAfter = balance + credits;
    await tx.creditLedger.create({ data: { accountId: brandId, type: 'topup', credits, balanceAfter, createdAt, note: 'Nạp trong chat (giả lập)' } });
    return balanceAfter;
  }

  /** Staff only (the route's roles): restart a video run that is waiting for review. */
  retryRun(runId: string, user: SessionUser) {
    return this.database.$transaction((tx) => this.videoWorkflow.retry(tx, runId, user.id));
  }

  /** A pending card settles exactly once; repeating the click (same key or not) returns the settled card. */
  /**
   * "Tự duyệt kế hoạch": presses "Duyệt" on a plan card in the name of whoever turned the switch on. Anything that stops
   * it (switched off, too little credit, an error) leaves the card waiting for the owner, as if the switch were off.
   */
  async autoApprove(cardId: string) {
    try {
      const card = await this.database.actionCard.findUnique({ where: { id: cardId } });
      if (!card || card.state !== 'pending') return;
      const brand = await this.database.brand.findUniqueOrThrow({ where: { id: card.brandId }, select: { autoApprovePlansById: true } });
      const user = brand.autoApprovePlansById && await this.database.user.findUnique({ where: { id: brand.autoApprovePlansById } });
      if (!user) return;
      await this.act(cardId, { action: 'primary', ...(card.kind === 'week_review' ? { data: { drop: [] } } : {}) }, `auto:${cardId}`, sessionUserSchema.parse(user), true);
    } catch (error) {
      this.logger.warn(`Không tự duyệt được thẻ kế hoạch ${cardId}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`);
    }
  }

  async reopenPack(brandId: string, contentId: string, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    return publishPackSchema.parse(await this.reports.reopenPack(brandId, contentId));
  }

  /**
   * "Nhập số liệu" on a posted post. It goes through the same card as numbers told in the chat, confirmed at once,
   * so it is saved, shown in the chat and followed up the same way, with no model involved.
   */
  async enterFigures(brandId: string, contentId: string, figures: FiguresInput, key: string, user: SessionUser) {
    await this.brands.requireMember(user, brandId);
    // The same request sent again is already saved.
    if (await this.database.actionCard.findFirst({ where: { brandId, kind: 'metrics_request', state: 'confirmed', idempotencyKey: key }, select: { id: true } })) return;
    const content = await this.database.content.findFirst({ where: { id: contentId, brandId }, select: { planItemId: true } });
    if (!content) throw notFound('Không tìm thấy bài này.');
    const { cardId } = await this.reports.proposeFigures(brandId, content.planItemId, figures, true);
    const card = await this.database.actionCard.findUniqueOrThrow({ where: { id: cardId } });
    await this.act(cardId, { action: 'primary', data: cardBodySchemas.metrics_request.parse((card.payload as CardPayload).body).draft }, key, user);
  }

  async act(cardId: string, input: z.infer<typeof cardActionInputSchema>, key: string, user: SessionUser, auto = false) {
    const card = await this.database.actionCard.findUnique({ where: { id: cardId } });
    if (!card) throw notFound();
    await this.brands.requireMember(user, card.brandId);
    const kind = cardKindSchema.parse(card.kind);
    if (kind === 'admin_proposal') {
      const member = await this.database.brandMember.findUnique({ where: { brandId_userId: { brandId: card.brandId, userId: user.id } } });
      if (member?.role !== 'brand_owner') throw new ApiError(403, 'FORBIDDEN', 'Chỉ chủ thương hiệu xác nhận đề xuất này.');
    }
    if (card.state === 'expired' || (card.state === 'pending' && card.expiresAt < new Date())) {
      await this.expireAll(cardId);
      throw new ApiError(409, 'CARD_EXPIRED', 'Thẻ này đã hết hạn. Hỏi lại trong chat để nhận thẻ mới.');
    }
    if (card.state === 'pending') {
      if (kind === 'budget_raise' && input.action === 'primary' && !simulatedTopUp(this.config)) {
        throw new ApiError(402, 'PAYMENT_REQUIRED', 'Bạn chọn gói và thanh toán ở màn Chi phí nhé.');
      }
      const data = this.validate(kind, input);
      const payload = card.payload as CardPayload;
      // A profile question: the answer goes straight into that part of the profile, in their own words.
      const asked = kind === 'question' ? cardBodySchemas.question.safeParse(payload.body).data : undefined;
      const about = asked && (asked.field ?? asked.section ?? asked.assumptionId ?? asked.reactionTo);
      const answered = asked && about && input.action === 'primary' ? { ...asked, text: String(data?.answer ?? '') } : null;
      if (answered && answered.text.length > brandAnswerLimit) throw new ApiError(400, 'INVALID_INPUT', `Bạn viết gọn trong ${brandAnswerLimit} ký tự giúp mình nhé.`);
      const settledNow = await this.database.$transaction(async (tx) => {
        if (payload.workflowRunId || kind === 'budget_raise' || kind === 'fact_review' || kind === 'link_input' || kind === 'link_review' || kind === 'post_change' || kind === 'week_review' || kind === 'weekly_report' || kind === 'strategy_review' || kind === 'research_review' || kind === 'research_offer' || kind === 'asset_review' || (kind === 'metrics_request' && input.action === 'primary') || about) await lockBrand(tx, card.brandId);
        const approval = auto ? await autoApprovalOf(tx, card) : null;
        if (auto && !approval?.ok) {
          if (approval) await tx.chatMessage.create({ data: { brandId: card.brandId, role: 'assistant', text: approval.text, ...await subjectColumns(tx, card.brandId, payload) } });
          return false;
        }
        const now = new Date();
        const won = await tx.actionCard.updateMany({
          where: { id: cardId, state: 'pending', expiresAt: { gt: now } },
          data: {
            state: 'confirmed', confirmedAt: now, idempotencyKey: key, actedById: user.id,
            result: { action: input.action, note: input.note ?? null, data: data as Prisma.InputJsonObject | null, ...(auto ? { auto } : {}) },
          },
        });
        if (!won.count) return false;
        if (input.action === 'secondary') {
          const declined = kind === 'fact_review' || kind === 'post_change' || kind === 'admin_proposal';
          const skipped = ['link_input', 'question', 'link_review', 'metrics_request', 'budget_raise', 'weekly_report', 'publish_pack', 'strategy_review', 'research_review', 'research_offer'].includes(kind);
          if (declined || skipped) await tx.cardEngagementEvent.create({
            data: { cardId, brandId: card.brandId, kind, actorId: user.id, outcome: declined ? 'declined' : 'skipped', createdAt: now },
          });
        }
        if (kind === 'admin_proposal' && input.action === 'primary') {
          await this.jobs.send(tx, queues.adminProposal, { cardId });
        }
        let text = acknowledgements[kind]?.[input.action] ?? `${cardLabels[kind].done[input.action]}.`;
        if (kind === 'budget_raise' && input.action === 'primary' && data) {
          const balance = await this.topUp(tx, card.brandId, Number(data.credits));
          await this.videoWorkflow.resumeCredit(tx, card.brandId, { actor: 'owner', actorId: user.id });
          text = `Đã nạp ${number.format(Number(data.credits))} credit (giả lập, không thu tiền). Số dư mới: ${number.format(balance)} credit.`;
        }
        // Cards made for a planned post carry its contentId: settling them updates the post and its numbers (spec 8.1, 8.2).
        const link = (payload.body ?? {}) as { contentId?: string; postedAt?: string; checkpointHours?: number; factId?: string; answerId?: string; lessonId?: string };
        if (kind === 'fact_review' && link.factId) await this.facts.answer(tx, card.brandId, link.factId, input.action === 'primary', user.id);
        if (kind === 'fact_review' && link.lessonId) {
          await (input.action === 'primary' ? this.lessons.confirm(link.lessonId, user, tx) : this.lessons.reject(link.lessonId, user.id, tx));
          text = input.action === 'primary' ? 'Cảm ơn bạn, từ bài sau đội làm theo điều này.' : 'Được, đội bỏ bài học này.';
        }
        if (kind === 'fact_review' && link.answerId) await this.answers.settle(tx, card.brandId, link.answerId, input.action === 'primary', user.id);
        const change = kind === 'fact_review' && input.action === 'primary' ? cardBodySchemas.fact_review.parse(payload.body).change : undefined;
        if (change) text = await this.profile.applyChange(tx, card.brandId, change, user.id);
        if (kind === 'post_change' && input.action === 'primary') {
          const { postId, change: asked } = cardBodySchemas.post_change.parse(payload.body);
          text = await this.posts.apply(tx, card.brandId, postId, asked, user.id);
        }
        if (kind === 'week_review') text = await this.weeks.settle(tx, card, input.action, { drop: (data?.drop as string[] | undefined) ?? [], note: input.note, auto }, user.id);
        if (kind === 'weekly_report' && input.action === 'primary') await this.weeks.request(tx, card.brandId, { weekStart: addDays(weekStartOf(new Date()), 7) }, user.id);
        if (input.action === 'primary' && link.contentId && data) {
          if (kind === 'publish_pack') await this.reports.recordPosted(tx, card.brandId, link.contentId, (data.postUrl as string | null) ?? null, link.postedAt);
          if (kind === 'metrics_request') await this.recordMetrics(tx, card.brandId, link.contentId, link.checkpointHours ?? 24, data);
        }
        if (kind === 'publish_pack' && input.action === 'secondary' && link.contentId) {
          await tx.planItem.updateMany({ where: { brandId: card.brandId, content: { id: link.contentId, status: 'approved' } }, data: { postRemindAt: new Date(now.getTime() + remindAgainHours * 3_600_000) } });
          text = `Được, ${remindAgainHours} giờ nữa đội nhắc lại.`;
        }
        if (kind === 'asset_review' && link.contentId) {
          const reviewed = await tx.content.findFirst({
            where: { id: link.contentId, brandId: card.brandId }, select: { id: true, currentVersionId: true },
          });
          if (reviewed) await tx.contentQualitySignal.create({ data: {
            cardId, brandId: card.brandId, contentId: reviewed.id, versionId: reviewed.currentVersionId,
            actorId: user.id, label: input.action === 'primary' ? 'accepted' : 'revision_requested',
          } });
        }
        if (payload.workflowRunId) {
          text = await this.videoWorkflow.act(tx, {
            runId: payload.workflowRunId, brandId: card.brandId, kind, action: input.action, userId: user.id,
            answer: typeof data?.answer === 'string' ? data.answer : undefined,
            note: input.note, revisionCredits: revisionPrice(payload.body), auto,
          }) ?? text;
        }
        if (kind === 'link_input' && data) await this.links.start(tx, card, data.links as string[], user.id);
        if (kind === 'link_review') text = await this.links.settle(tx, card, (data?.keep as string[] | undefined) ?? [], user.id) ?? text;
        if (kind === 'strategy_review') text = await this.strategy.settle(tx, card, (data?.keep as string[] | undefined) ?? [], data?.percents as number[] | undefined, user.id);
        if (kind === 'research_review') text = await this.research.settle(tx, card, (data?.keep as string[] | undefined) ?? [], user.id);
        if (kind === 'research_offer' && input.action === 'primary') text = await this.research.accept(tx, card, user.id);
        if (answered) await this.keepAnswer(tx, card.brandId, answered, user.id);
        // After a profile question or the first card, the owner may go on at their own pace.
        // While the links are being read their answers may be among the questions, so those wait for the result.
        const left = (about && !asked.reactionTo) || kind === 'link_review' || (kind === 'link_input' && input.action === 'secondary') ? (await this.questions.askable(tx, card.brandId)).open.length : 0;
        // The profile may be complete now, which is when the first strategy is written.
        const drafting = (answered?.field || kind === 'fact_review' || kind === 'link_review') && input.action === 'primary' && await this.strategy.startIfDue(tx, card.brandId, user.id);
        const kept = answered?.field ? 'Mình đã ghi vào hồ sơ.' : 'Mình đã ghi lại.';
        if (answered?.reactionTo) text = 'Cảm ơn bạn, đội ghi lại để chọn bài sau cho sát hơn.';
        else if (answered && !drafting) text = left ? `${kept} Còn ${left} câu nữa, bạn trả lời tiếp lúc nào cũng được.` : `${kept} Vậy là đủ điều đội cần biết, cảm ơn bạn.`;
        if (drafting) text = `${answered ? `${kept} Hồ sơ đã đủ.` : text} Đội bắt đầu soạn chiến lược cho kênh, xong sẽ gửi thẻ ở đây.`;
        if (approval) {
          text = approval.text;
          await this.audit.record(tx, { entity: 'action_card', entityId: cardId, brandIds: [card.brandId], from: 'pending', to: 'auto_approved', actorId: user.id, reason: `Tự duyệt kế hoạch, ${approval.credits} credit` });
        }
        await tx.chatMessage.create({ data: {
          brandId: card.brandId, role: 'assistant', text, ...await subjectColumns(tx, card.brandId, payload), ...(left && !drafting ? { action: { type: 'ask_next' } } : kind === 'strategy_review' || (kind === 'research_offer' && input.action === 'secondary') ? { action: { type: 'open_strategy' } } : {}),
        } });
        if (kind === 'metrics_request' && input.action === 'primary' && link.contentId) await this.questions.askAfterFigures(tx, card.brandId, link.contentId);
        // A request to change a post or new numbers may be what a lesson was waiting for.
        if ((kind === 'metrics_request' && input.action === 'primary') || (kind === 'asset_review' && input.action === 'secondary')) await this.learning.startIfDue(tx, card.brandId, user.id);
        return true;
      });
      // Not waited for: the answer is saved, and anything more found in it arrives as its own card.
      if (answered?.field && settledNow) void this.questions.readMore(card.brandId, answered.question, answered.text, user.id);
    }
    const settled = await this.database.actionCard.findUniqueOrThrow({ where: { id: cardId } });
    if (settled.state === 'expired' || (settled.state === 'pending' && settled.expiresAt <= new Date())) {
      throw new ApiError(409, 'CARD_EXPIRED', 'Thẻ này đã hết hạn.');
    }
    return this.toCard(settled, await this.names([settled.actedById]), await this.media.forContents([contentOf(settled)]));
  }
}

@Controller()
class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/chat')
  thread(@Param('id', uuid) id: string, @Query(threadQuery) query: { after?: Date; before?: Date }, @Req() request: AuthenticatedRequest) {
    return this.assistant.thread(id, request.session.user, query);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/chat/images/:fileId')
  async preview(@Param('id', uuid) id: string, @Param('fileId', uuid) fileId: string, @Req() request: AuthenticatedRequest, @Res() response: Response) {
    const image = await this.assistant.previewChatImage(id, fileId, request.session.user);
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.type('jpeg').send(image);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/chat')
  @HttpCode(200)
  async chat(@Param('id', uuid) id: string, @Body(chatInput) body: AssistantChatInput, @Req() request: AuthenticatedRequest, @Res() response: Response) {
    let closed = false;
    response.on('close', () => { closed = true; });
    await this.assistant.chat(id, body, request.session.user, response, () => closed);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/chat/next-question')
  @HttpCode(200)
  nextQuestion(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.assistant.nextQuestion(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/chat/subjects')
  subjects(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.assistant.subjects(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/todos')
  todos(@Param('id', uuid) id: string, @Query(limitQuery) query: { limit: number }, @Req() request: AuthenticatedRequest) {
    return this.assistant.todos(id, query.limit, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/billing')
  billing(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.assistant.billing(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/contents/:contentId/use-version')
  @HttpCode(204)
  useVersion(@Param('id', uuid) id: string, @Param('contentId', uuid) contentId: string, @Body(useVersionInput) body: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.assistant.useVersion(id, contentId, body.version, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/contents/:contentId/publish-pack')
  @HttpCode(200)
  reopenPack(@Param('id', uuid) id: string, @Param('contentId', uuid) contentId: string, @Req() request: AuthenticatedRequest) {
    return this.assistant.reopenPack(id, contentId, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/contents/:contentId/metrics')
  @HttpCode(204)
  enterFigures(@Param('id', uuid) id: string, @Param('contentId', uuid) contentId: string, @Body(figuresInput) body: FiguresInput, @Headers('idempotency-key') key: unknown, @Req() request: AuthenticatedRequest) {
    return this.assistant.enterFigures(id, contentId, body, idempotency.transform(key), request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/posts/:postId/move')
  @HttpCode(204)
  movePost(@Param('id', uuid) id: string, @Param('postId', uuid) postId: string, @Body(moveInput) body: PostMoveInput, @Req() request: AuthenticatedRequest) {
    return this.assistant.changePost(id, postId, request.session.user, { type: 'move', ...body });
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/posts/:postId/cancel')
  @HttpCode(204)
  cancelPost(@Param('id', uuid) id: string, @Param('postId', uuid) postId: string, @Body(cancelInput) body: { delivered: boolean }, @Req() request: AuthenticatedRequest) {
    return this.assistant.changePost(id, postId, request.session.user, { type: 'cancel', ...body });
  }

  @Roles('ops', 'admin')
  @Post('job-runs/:id/retry')
  @HttpCode(200)
  retryRun(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.assistant.retryRun(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('cards/:id/act')
  @HttpCode(200)
  act(@Param('id', uuid) id: string, @Body(actInput) body: z.infer<typeof cardActionInputSchema>, @Headers('idempotency-key') key: unknown, @Req() request: AuthenticatedRequest) {
    return this.assistant.act(id, body, idempotency.transform(key), request.session.user);
  }
}

@Injectable()
class AssistantWorker implements OnApplicationBootstrap {
  constructor(
    private readonly assistant: AssistantService, private readonly jobs: JobsService, private readonly videoWorkflow: VideoWorkflow,
    private readonly monitor: PipelineMonitorService, private readonly links: LinkProfileService, private readonly weeks: WeekPlans,
    private readonly strategy: StrategyPlans, private readonly learning: LearningLoop, private readonly executor: AppExecutor, private readonly research: BrandResearchService, private readonly reminders: PostReminders,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.cardExpire, async () => {
      await this.assistant.expireAll();
      await this.videoWorkflow.resumeAllowance();
      await this.videoWorkflow.expireWaits();
      await this.videoWorkflow.rescueStuck();
      await this.executor.settleTasks();
      await this.research.settleWeeks();
    });
    await this.jobs.schedule(queues.cardExpire, '* * * * *');
    await this.jobs.listen<{ jobRunId: string }>(queues.videoWorkflow, ({ jobRunId }) => this.videoWorkflow.run(jobRunId));
    await this.jobs.listenFailed<{ jobRunId: string }>(queues.videoWorkflow, ({ jobRunId }) => this.videoWorkflow.settleStuck(jobRunId));
    await this.jobs.listen<{ cardId: string }>(queues.adminProposal, ({ cardId }) => this.assistant.runMcpProposal(cardId));
    await this.jobs.listen<{ cardId: string }>(queues.brandExtract, ({ cardId }) => this.links.run(cardId));
    await this.jobs.listen<{ draftId: string }>(queues.weekDraft, ({ draftId }) => this.weeks.run(draftId));
    await this.jobs.listen<{ runId: string }>(queues.strategyDraft, ({ runId }) => this.strategy.run(runId));
    await this.jobs.listen<{ runId: string }>(queues.lessonExtract, ({ runId }) => this.learning.run(runId));
    await this.jobs.listen<{ researchId: string }>(queues.research, ({ researchId }) => this.research.search(researchId));
    await this.jobs.listen<{ cardId: string }>(queues.planAutoApprove, ({ cardId }) => this.assistant.autoApprove(cardId));
    await this.jobs.listen(queues.postReminders, () => this.reminders.run());
    await this.jobs.schedule(queues.postReminders, '* * * * *');
    await this.jobs.listen(queues.weekAuto, () => this.weeks.autoPlan());
    await this.jobs.schedule(queues.weekAuto, '0 * * * *');
    await this.jobs.listen(queues.pipelineSweep, () => this.monitor.sweep());
    await this.jobs.schedule(queues.pipelineSweep, '* * * * *');
  }
}

@Module({ imports: [BrandsModule, AuditModule, FilesModule, KnowledgeModule, SettingsModule, OwnerChatModule], controllers: [AssistantController, BrandGrantsController, IdeasController, WeekPlansController, BrandProfileController, BrandOverviewController, InsightsController, StrategyController, BrandResearchController, JobInspectorController, PipelineMonitorController], providers: [AssistantService, BrandGrantsService, IdeasService, LinkProfileService, BrandProfileService, JobInspectorService, PipelineMonitorService, AssistantWorker, BrandOverviewService, InsightsService, MediaService, VideoGenerator, VideoWorkflow, PostChanges, PostReports, PostReminders, IdeaBank, WeekPlans, StrategyPlans, LearningLoop, AppTasks, BrandResearchService, AppExecutor], exports: [AppExecutor, AssistantService, VideoWorkflow] })
export class AssistantModule {}
