import { Controller, Delete, Get, HttpCode, Injectable, Param, Post, Query, Req } from '@nestjs/common';
import {
  checkpointHours, contentListQuerySchema, contentListSchema, contentStatuses, contentViewSchema, libraryItemViewSchema, libraryListSchema, libraryQuerySchema,
  planChannels, planItemViewSchema, planWeekSchema, postTypes, resultsQuerySchema, resultsSchema, weekOverviewSchema, videoEditSpecSchema, videoScriptSchema,
  type MediaView, type PlanItemView, type SessionUser,
} from '@campaign/shared';
import type { Content, ContentMetric, Plan, PlanItem } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { LessonService } from '../knowledge/lessons';
import { MediaService } from './media';
import { addDays, startOfVnDay, vnDate, weekRange, weekStartOf } from './week';

const uuid = new ZodBody(z.uuid());
const weekQuery = new ZodBody(z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
const resultsQuery = new ZodBody(resultsQuerySchema);
const contentQuery = new ZodBody(contentListQuerySchema);
const libraryQuery = new ZodBody(libraryQuerySchema);
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

type ItemRow = PlanItem & { plan: Plan; content: (Content & { metrics?: ContentMetric[] }) | null };

/** Spec 3 status words, from the plan, the item and its content. */
function displayStatus(item: ItemRow): PlanItemView['status'] {
  if (item.status === 'cancelled') return 'cancelled';
  const content = item.content?.status;
  if (content === 'posted') return 'posted';
  if (content === 'approved') return 'approved';
  if (content === 'review') return 'review';
  if (content === 'drafting') return 'making';
  // A week can hold approved posts next to ones still waiting, so the post's own state counts first.
  if (item.ideaId) return item.status === 'review' ? 'draft' : 'making';
  return item.plan.status === 'draft' || item.plan.status === 'review' ? 'draft' : 'making';
}

function latest(metrics: ContentMetric[]) {
  return metrics.reduce<ContentMetric | null>((best, row) => (!best || row.checkpointHours > best.checkpointHours ? row : best), null);
}
const engagementOf = (row: ContentMetric | null) => (row ? row.likes + row.comments + row.shares + row.saves : 0);

@Injectable()
export class InsightsService {
  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly media: MediaService, private readonly lessons: LessonService,
  ) {}

  /** Same rule as the chat: members see their own brands, ops and admin read any (BrandsService.access). */
  private access(user: SessionUser, brandId: string) {
    return this.brands.access(user, brandId);
  }

  private toItem(item: ItemRow, media: Map<string, MediaView[]>) {
    return planItemViewSchema.parse({
      id: item.id, type: z.enum(postTypes).parse(item.type), channel: z.enum(planChannels).parse(item.channel), scheduledAt: item.scheduledAt.toISOString(),
      topic: item.topic, status: displayStatus(item), estimateCredits: item.estimateCredits, delivered: Boolean(item.content), postUrl: item.content?.postUrl ?? null,
      thumbUrl: item.content ? this.media.thumb(media.get(item.content.id) ?? []) : null,
    });
  }

  /** Credits charged (net of refunds) between two instants. */
  private async creditsUsed(brandId: string, start: Date, end: Date) {
    const rows = await this.database.creditLedger.groupBy({
      by: ['type'], where: { accountId: brandId, type: { in: ['charge', 'refund'] }, createdAt: { gte: start, lt: end } }, _sum: { credits: true },
    });
    const sum = (type: string) => rows.find((row) => row.type === type)?._sum.credits ?? 0;
    return Math.max(0, -sum('charge') - sum('refund'));
  }

  async plan(brandId: string, user: SessionUser, week?: string) {
    await this.access(user, brandId);
    const weekStart = week ? weekStartOf(startOfVnDay(week)) : weekStartOf(new Date());
    const plan = await this.database.plan.findUnique({
      where: { brandId_weekStart: { brandId, weekStart: new Date(`${weekStart}T00:00:00Z`) } },
      include: { items: { include: { content: true }, orderBy: { scheduledAt: 'asc' } } },
    });
    const media = await this.media.forContents(plan?.items.map((item) => item.content?.id) ?? []);
    const around = await this.database.plan.findMany({
      where: { brandId, weekStart: { gte: new Date(`${addDays(weekStart, -56)}T00:00:00Z`), lte: new Date(`${addDays(weekStart, 56)}T00:00:00Z`) } },
      select: { weekStart: true }, orderBy: { weekStart: 'asc' },
    });
    return planWeekSchema.parse({
      weekStart,
      plan: plan ? {
        id: plan.id, status: plan.status, estimateCredits: plan.estimateCredits,
        items: plan.items.map((item) => this.toItem({ ...item, plan }, media)),
      } : null,
      weeksWithPlans: around.map((row) => row.weekStart.toISOString().slice(0, 10)),
    });
  }

  async week(brandId: string, user: SessionUser) {
    await this.access(user, brandId);
    const weekStart = weekStartOf(new Date());
    const { start, end } = weekRange(weekStart);
    const items = await this.database.planItem.findMany({
      where: { brandId, scheduledAt: { gte: start, lt: end }, status: { not: 'cancelled' } },
      include: { content: { include: { metrics: true } } },
    });
    const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)).map((date) => {
      const today = items.filter((item) => vnDate(item.scheduledAt) === date);
      return { date, planned: today.length, posted: today.filter((item) => item.content?.status === 'posted').length };
    });
    const posted = items.filter((item) => item.content?.status === 'posted');
    const figures = posted.map((item) => latest(item.content?.metrics ?? []));
    return weekOverviewSchema.parse({
      weekStart, days,
      views: figures.reduce((sum, row) => sum + (row?.views ?? 0), 0),
      engagement: figures.reduce((sum, row) => sum + engagementOf(row), 0),
      posted: posted.length, planned: items.length,
      creditsUsed: await this.creditsUsed(brandId, start, end),
    });
  }

  private async posted(brandId: string, start: Date, end: Date) {
    return this.database.content.findMany({
      where: { brandId, status: 'posted', postedAt: { gte: start, lt: end } },
      include: { metrics: true, planItem: true }, orderBy: { postedAt: 'desc' },
    });
  }

  private async totals(brandId: string, contents: Awaited<ReturnType<InsightsService['posted']>>, start: Date, end: Date) {
    const figures = contents.map((content) => latest(content.metrics));
    return {
      views: figures.reduce((sum, row) => sum + (row?.views ?? 0), 0),
      engagement: figures.reduce((sum, row) => sum + engagementOf(row), 0),
      posted: contents.length,
      creditsUsed: await this.creditsUsed(brandId, start, end),
    };
  }

  async results(brandId: string, user: SessionUser, days: number) {
    await this.access(user, brandId);
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const before = new Date(start.getTime() - days * 86_400_000);
    const [contents, earlier] = await Promise.all([this.posted(brandId, start, end), this.posted(brandId, before, start)]);
    const lessons = await this.database.brandLesson.findMany({ where: { brandId, expiresAt: { gt: end } }, orderBy: { createdAt: 'desc' }, take: 5 });
    const media = await this.media.forContents(contents.map((content) => content.id));
    const group = <K extends string>(keys: readonly K[], keyOf: (content: (typeof contents)[number]) => string) => keys
      .map((key) => {
        const rows = contents.filter((content) => keyOf(content) === key);
        return { key, posts: rows.length, views: rows.reduce((sum, content) => sum + (latest(content.metrics)?.views ?? 0), 0) };
      })
      .filter((row) => row.posts > 0);
    return resultsSchema.parse({
      days,
      totals: await this.totals(brandId, contents, start, end),
      previous: await this.totals(brandId, earlier, before, start),
      byChannel: group(planChannels, (content) => content.planItem.channel).map(({ key, ...rest }) => ({ channel: key, ...rest })),
      byType: group(postTypes, (content) => content.planItem.type).map(({ key, ...rest }) => ({ type: key, ...rest })),
      posts: contents.map((content) => ({
        contentId: content.id, topic: content.planItem.topic, type: content.planItem.type, channel: content.planItem.channel,
        postedAt: content.postedAt!.toISOString(), postUrl: content.postUrl, thumbUrl: this.media.thumb(media.get(content.id) ?? []),
        checkpoints: checkpointHours.map((hours) => {
          const row = content.metrics.find((metric) => metric.checkpointHours === hours);
          return row ? { views: row.views, likes: row.likes, comments: row.comments, shares: row.shares, saves: row.saves, source: row.source } : null;
        }),
      })),
      lessons: lessons.map((lesson) => ({ id: lesson.id, text: lesson.text, basedOnPosts: lesson.basedOnPosts, expiresAt: lesson.expiresAt.toISOString(), status: lesson.status })),
    });
  }

  async contents(brandId: string, user: SessionUser, status?: (typeof contentStatuses)[number]) {
    await this.access(user, brandId);
    const dbStatus = (value: (typeof contentStatuses)[number]) => (value === 'making' ? 'drafting' : value);
    const [rows, grouped, pending, unwritten] = await Promise.all([
      this.database.content.findMany({
        where: { brandId, ...(status ? { status: dbStatus(status) } : {}) },
        include: { planItem: true, metrics: true, versions: { where: { state: { in: ['ready', 'making'] } }, orderBy: { version: 'desc' } } }, orderBy: { planItem: { scheduledAt: 'desc' } }, take: 120,
      }),
      this.database.content.groupBy({ by: ['status'], where: { brandId }, _count: { _all: true } }),
      this.database.actionCard.findMany({ where: { brandId, state: 'pending', expiresAt: { gt: new Date() } }, select: { id: true, payload: true } }),
      // A post has no content until its script passes; before that only its place in the plan says it is being made.
      this.database.planItem.findMany({
        where: { brandId, ideaId: { not: null }, content: { is: null }, status: { notIn: ['review', 'cancelled'] } }, orderBy: { scheduledAt: 'desc' }, take: 120,
      }),
    ]);
    const making = (!status || status === 'making' ? unwritten : []).map((item) => contentViewSchema.parse({
      id: item.id, status: 'making', topic: item.topic, type: item.type, channel: item.channel, scheduledAt: item.scheduledAt.toISOString(), postedAt: null, postUrl: null,
      caption: '', hashtags: [], checks: [], revisionCount: 0, revising: null, earlier: [], media: [], views: null, engagement: null, cardId: null,
    }));
    const media = await this.media.forContents(rows.map((row) => row.id));
    const cardFor = new Map(pending.map((card) => [((card.payload as { body?: { contentId?: string } }).body ?? {}).contentId, card.id]));
    const count = (value: string) => grouped.find((row) => row.status === value)?._count._all ?? 0;
    return contentListSchema.parse({
      data: [...making, ...rows.map((row) => {
        const figures = latest(row.metrics);
        return contentViewSchema.parse({
          id: row.id, status: row.status === 'drafting' ? 'making' : row.status, topic: row.planItem.topic, type: row.planItem.type, channel: row.planItem.channel,
          scheduledAt: row.planItem.scheduledAt.toISOString(), postedAt: row.postedAt?.toISOString() ?? null, postUrl: row.postUrl,
          caption: row.caption, hashtags: strings(row.hashtags), checks: strings(row.checks), revisionCount: row.revisionCount,
          script: row.script, editSpec: row.editSpec,
          revising: row.versions.find((version) => version.state === 'making')?.request ?? null,
          earlier: row.versions.filter((version) => version.state === 'ready' && version.id !== row.currentVersionId).map((version) => ({
            version: version.version, at: (version.finishedAt ?? version.createdAt).toISOString(), caption: version.caption,
            lines: videoScriptSchema.safeParse(version.script).data?.beats.map((beat) => beat.line) ?? [],
            shots: videoEditSpecSchema.safeParse(version.editSpec).data?.shots.map((shot) => `${shot.seconds} giây. ${shot.description}${shot.camera ? ` Góc máy: ${shot.camera}.` : ''}`) ?? [],
            // What the owner asked after reading this version.
            request: row.versions.filter((later) => later.state === 'ready' && later.version > version.version).at(-1)?.request ?? null,
          })),
          media: media.get(row.id) ?? [], views: figures?.views ?? null, engagement: figures ? engagementOf(figures) : null, cardId: cardFor.get(row.id) ?? null,
        });
      })],
      counts: {
        all: grouped.reduce((sum, row) => sum + row._count._all, 0) + unwritten.length,
        making: count('drafting') + unwritten.length, review: count('review'), approved: count('approved'), posted: count('posted'),
      },
    });
  }

  async library(brandId: string, user: SessionUser, kind?: 'video' | 'image') {
    await this.access(user, brandId);
    const [rows, grouped] = await Promise.all([
      this.database.libraryItem.findMany({ where: { brandId, status: 'ready', ...(kind ? { kind } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.database.libraryItem.groupBy({ by: ['kind'], where: { brandId, status: 'ready' }, _count: { _all: true } }),
    ]);
    const count = (value: string) => grouped.find((row) => row.kind === value)?._count._all ?? 0;
    return libraryListSchema.parse({
      data: rows.map((row) => libraryItemViewSchema.parse({ id: row.id, title: row.title, labels: strings(row.labels), createdAt: row.createdAt.toISOString(), media: this.media.view(row) })),
      counts: { all: count('video') + count('image'), video: count('video'), image: count('image') },
    });
  }

  /** The owner says a proposed lesson is right (plan 7.2): from then on it shapes the shop's posts. */
  async confirmLesson(id: string, user: SessionUser) {
    const lesson = await this.database.brandLesson.findUnique({ where: { id }, select: { brandId: true } });
    if (!lesson) throw notFound();
    await this.brands.requireMember(user, lesson.brandId);
    return this.lessons.confirm(id, user);
  }

  /** Spec 8.3: the brand may delete any lesson it disagrees with. */
  async deleteLesson(id: string, user: SessionUser) {
    const lesson = await this.database.brandLesson.findUnique({ where: { id }, select: { brandId: true } });
    if (!lesson) throw notFound();
    await this.brands.requireMember(user, lesson.brandId);
    await this.lessons.reject(id, user.id);
  }
}

@Controller()
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/plans')
  plan(@Param('id', uuid) id: string, @Query(weekQuery) query: { week?: string }, @Req() request: AuthenticatedRequest) {
    return this.insights.plan(id, request.session.user, query.week);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/week')
  week(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.insights.week(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/results')
  results(@Param('id', uuid) id: string, @Query(resultsQuery) query: { days: number }, @Req() request: AuthenticatedRequest) {
    return this.insights.results(id, request.session.user, query.days);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/contents')
  contents(@Param('id', uuid) id: string, @Query(contentQuery) query: { status?: (typeof contentStatuses)[number] }, @Req() request: AuthenticatedRequest) {
    return this.insights.contents(id, request.session.user, query.status);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/library')
  library(@Param('id', uuid) id: string, @Query(libraryQuery) query: { kind?: 'video' | 'image' }, @Req() request: AuthenticatedRequest) {
    return this.insights.library(id, request.session.user, query.kind);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('lessons/:id/confirm')
  confirmLesson(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.insights.confirmLesson(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Delete('lessons/:id')
  @HttpCode(204)
  async deleteLesson(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    await this.insights.deleteLesson(id, request.session.user);
  }
}
