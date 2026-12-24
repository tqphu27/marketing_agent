import { Body, Controller, Get, Injectable, Module, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  brainOverviewSchema, jobCheckSchema, jobRunKindSchema, knowledgeImportSchema, knowledgeInputSchema, knowledgeLevelSchema, knowledgeLevels,
  knowledgeSectionPublishSchema, knowledgeUpdateSchema, knowledgeUsedBy, evalCaseInputSchema, evalFromAttemptSchema, knowledgePublishSchema,
  knowledgeRollbackSchema, aiRouteInputSchema, aiRouteTrialInputSchema, routableAiTaskSchema, lessonInputSchema, lessonPromoteInputSchema,
  strategySections, factInputSchema, type FactInput, type LessonInput, type LessonPromoteInput,
  type EvalCaseInput, type AiRouteInput, type AiRouteTrialInput, type KnowledgeInput, type KnowledgeSectionPublish, type KnowledgeLevel, type KnowledgeUpdate,
} from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { SettingsModule } from '../settings/settings.module';
import { KnowledgeService } from './knowledge.service';
import { TrialService } from './trial.service';
import { CHAT_MODEL, MODEL_CLIENT } from './model-client';
import { ModelGateway } from './model-gateway';
import { BrandKeys } from './brand-keys';
import { WebLookup } from './web-lookup';
import { AiRouteService } from './ai-routes';
import { NeutralWording } from './neutral-wording';
import { PromptDefaults } from './prompt-defaults';
import { IdeaSuggester } from './idea-suggester';
import { BrandResearcher } from './brand-researcher';
import { BrandExtractor } from './brand-extractor';
import { LinkReader } from './link-reader';
import { ProfileExtractor } from './profile-extractor';
import { ScriptJudgeService } from './script-judge';
import { VideoWriter } from './video-writer';
import { LessonExtractor } from './lesson-extractor';
import { LessonService } from './lessons';
import { BrandAnswerService } from './brand-answers';
import { FactService } from './facts';
import { StrategyDrafter } from './strategy-drafter';
import { StrategyStore, waitingSince } from './strategy';

const uuid = new ZodBody(z.uuid());
const routeTrialQuery = new ZodBody(z.object({
  task: routableAiTaskSchema, brandId: z.uuid().optional().transform((value) => value ?? null),
}));
const listQuery = new ZodBody(z.object({
  level: z.union([knowledgeLevelSchema, z.literal('all')]).default('all'),
  drafts: z.enum(['1', '0']).default('0').transform((value) => value === '1'),
  q: z.string().max(120).optional(),
  stream: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).max(80).optional(),
}));
const day = 86_400_000;

/** Live numbers for each stage of the loop, so staff see where content stops and which stages are not built yet. */
@Injectable()
export class BrainService {
  constructor(private readonly database: Database) {}

  async overview() {
    const since = new Date(Date.now() - 30 * day);
    const db = this.database;
    const [published, drafts, publishedKeys, brands, menuItems, branches, materials, jobs, checked, plansWaiting, cardsPending, waitingCredit, charges, contents, snapshots, posts, lessons, strategy, overdue] = await Promise.all([

      db.knowledgeItem.groupBy({ by: ['level'], where: { status: 'published' }, _count: { _all: true } }),
      db.knowledgeItem.count({ where: { status: 'draft' } }),
      db.knowledgeItem.findMany({ where: { status: 'published' }, select: { kind: true, key: true } }),
      db.brand.count(), db.menuItem.count(), db.branch.count(), db.brandMaterial.count(),
      db.jobRun.groupBy({ by: ['kind', 'state'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      db.jobRun.findMany({ where: { updatedAt: { gte: since } }, select: { checkResults: true } }),
      db.planItem.count({ where: { status: 'review' } }),
      db.actionCard.count({ where: { state: 'pending', expiresAt: { gt: new Date() } } }),
      db.jobRun.count({ where: { state: 'waiting_credit' } }),
      db.creditLedger.aggregate({ where: { type: 'charge', createdAt: { gte: since } }, _count: { _all: true }, _sum: { credits: true } }),
      db.content.groupBy({ by: ['status'], _count: { _all: true } }),
      db.contentMetric.count(),
      db.contentMetric.groupBy({ by: ['contentId'] }).then((rows) => rows.length),
      db.brandLesson.count({ where: { expiresAt: { gt: new Date() } } }),
      db.brandStrategySection.groupBy({ by: ['section', 'status'], where: { OR: [{ status: 'confirmed' }, { status: 'proposed', proposedAt: { gt: waitingSince() } }] }, _count: { _all: true } }),
      db.brandStrategySection.groupBy({ by: ['section'], where: { status: 'proposed', proposedAt: { lte: waitingSince() } }, _count: { _all: true } }),
    ]);

    let attempts = 0; let passed = 0; let needsInput = 0;
    const failed = new Map<string, number>();
    for (const run of checked) {
      for (const raw of Array.isArray(run.checkResults) ? run.checkResults : []) {
        const check = jobCheckSchema.safeParse(raw).data;
        if (!check) continue;
        attempts += 1;
        if (check.status === 'passed') passed += 1;
        else if (check.status === 'needs_input') needsInput += 1;
        else failed.set(check.rule ?? 'other', (failed.get(check.rule ?? 'other') ?? 0) + 1);
      }
    }
    const contentCount = (status: string) => contents.find((row) => row.status === status)?._count._all ?? 0;
    return brainOverviewSchema.parse({
      since: since.toISOString(),
      knowledge: {
        published: Object.fromEntries(knowledgeLevels.map((level) => [level, published.find((row) => row.level === level)?._count._all ?? 0])),
        drafts, readByJobs: publishedKeys.filter((item) => knowledgeUsedBy(item.kind, item.key).length).length,
      },
      facts: { brands, menuItems, branches, materials },
      jobs: jobRunKindSchema.options.map((kind) => {
        const rows = jobs.filter((row) => row.kind === kind);
        return { kind, total: rows.reduce((sum, row) => sum + row._count._all, 0), states: Object.fromEntries(rows.map((row) => [row.state, row._count._all])) };
      }),
      checks: { attempts, passed, needsInput, failed: [...failed.entries()].map(([rule, count]) => ({ rule, count })).sort((a, b) => b.count - a.count) },
      approval: { plansWaiting, cardsPending, waitingCredit, charged: charges._count._all, chargedCredits: Math.abs(charges._sum.credits ?? 0) },
      output: { review: contentCount('review'), approved: contentCount('approved'), posted: contentCount('posted') },
      strategy: strategySections.map((section) => {
        const count = (status: string) => strategy.find((row) => row.section === section && row.status === status)?._count._all ?? 0;
        return { section, confirmed: count('confirmed'), waiting: count('proposed'), overdue: overdue.find((row) => row.section === section)?._count._all ?? 0 };
      }),
      metrics: { snapshots, posts },
      lessons: { active: lessons },
    });
  }
}

@Controller('admin')
export class KnowledgeController {
  constructor(
    private readonly knowledge: KnowledgeService, private readonly brain: BrainService, private readonly trials: TrialService,
    private readonly routes: AiRouteService,
  ) {}

  @Roles('ops', 'admin')
  @Get('brain')
  overview() {
    return this.brain.overview();
  }

  @Roles('ops', 'admin')
  @Get('knowledge')
  list(@Query(listQuery) query: { level: KnowledgeLevel | 'all'; drafts: boolean; q?: string; stream?: string }) {
    return this.knowledge.list(query);
  }

  @Roles('ops', 'admin')
  @Get('knowledge/resolve/:brandId')
  resolved(@Param('brandId', uuid) brandId: string) {
    return this.knowledge.resolved(brandId);
  }

  @Roles('ops', 'admin')
  @Get('knowledge/:id')
  detail(@Param('id', uuid) id: string) {
    return this.knowledge.detail(id);
  }

  @Roles('ops', 'admin')
  @Post('knowledge')
  create(@Body(new ZodBody(knowledgeInputSchema)) body: KnowledgeInput, @Req() request: AuthenticatedRequest) {
    return this.knowledge.create(body, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('knowledge/import')
  import(@Body(new ZodBody(knowledgeImportSchema)) body: { items: KnowledgeInput[] }, @Req() request: AuthenticatedRequest) {
    return this.knowledge.import(body.items, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Patch('knowledge/:id')
  update(@Param('id', uuid) id: string, @Body(new ZodBody(knowledgeUpdateSchema)) body: KnowledgeUpdate, @Req() request: AuthenticatedRequest) {
    return this.knowledge.update(id, body, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('knowledge/:id/draft')
  draftFrom(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.knowledge.draftFrom(id, request.session.user.id);
  }

  /** Publishing a whole document module at once: admins only, with a note naming who approved the module. */
  @Roles('admin')
  @Post('knowledge/sections/publish')
  publishSection(@Body(new ZodBody(knowledgeSectionPublishSchema)) body: KnowledgeSectionPublish, @Req() request: AuthenticatedRequest) {
    return this.trials.publishSection(body, request.session.user.id);
  }

  /** Publishing changes what every matching brand's jobs read, so only admins do it. */
  @Roles('admin')
  @Post('knowledge/:id/publish')
  publish(@Param('id', uuid) id: string, @Body(new ZodBody(knowledgePublishSchema.default({}))) body: { reason?: string }, @Req() request: AuthenticatedRequest) {
    return this.knowledge.publish(id, request.session.user.id, body.reason);
  }

  /** Runs the draft on every sample post beside the knowledge in use. */
  @Roles('ops', 'admin')
  @Post('knowledge/:id/trial')
  trial(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.trials.run(id, request.session.user.id);
  }

  @Roles('admin')
  @Post('knowledge/:id/rollback')
  rollback(@Param('id', uuid) id: string, @Body(new ZodBody(knowledgeRollbackSchema)) body: { reason: string }, @Req() request: AuthenticatedRequest) {
    return this.trials.rollback(id, body.reason, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Get('eval-cases')
  cases() {
    return this.trials.cases();
  }

  @Roles('ops', 'admin')
  @Post('eval-cases')
  createCase(@Body(new ZodBody(evalCaseInputSchema)) body: EvalCaseInput, @Req() request: AuthenticatedRequest) {
    return this.trials.createCase(body, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('eval-cases/from-attempt/:attemptId')
  caseFromAttempt(@Param('attemptId', uuid) attemptId: string, @Body(new ZodBody(evalFromAttemptSchema.default({}))) body: { name?: string }, @Req() request: AuthenticatedRequest) {
    return this.trials.caseFromAttempt(attemptId, body.name, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('eval-cases/:id/archive')
  archiveCase(@Param('id', uuid) id: string) {
    return this.trials.archiveCase(id);
  }

  @Roles('ops', 'admin')
  @Get('ai-routes')
  aiRoutes() {
    return this.routes.list();
  }

  /** Trying a route calls the model on every sample, so it costs money; ops may do it, as with knowledge trials. */
  @Roles('ops', 'admin')
  @Post('ai-routes/trial')
  tryAiRoute(@Body(new ZodBody(aiRouteTrialInputSchema)) body: AiRouteTrialInput, @Req() request: AuthenticatedRequest) {
    return this.trials.runRoute(body, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Get('ai-routes/trial')
  latestAiRouteTrial(@Query(routeTrialQuery) query: { task: string; brandId: string | null }) {
    return this.trials.latestRoute(query.task, query.brandId);
  }

  @Roles('admin')
  @Post('ai-routes')
  setAiRoute(@Body(new ZodBody(aiRouteInputSchema)) body: AiRouteInput, @Req() request: AuthenticatedRequest) {
    return this.routes.set(body, request.session.user.id);
  }

  @Roles('admin')
  @Post('knowledge/:id/archive')
  archive(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.knowledge.archive(id, request.session.user.id);
  }
}

/** A shop's lessons and their promotion to the industry (plan 7.2, 4b). */
@Controller('admin')
export class LessonController {
  constructor(private readonly lessons: LessonService) {}

  @Roles('ops', 'admin')
  @Get('brands/:brandId/lessons')
  list(@Param('brandId', uuid) brandId: string) {
    return this.lessons.list(brandId);
  }

  @Roles('ops', 'admin')
  @Post('brands/:brandId/lessons')
  create(@Param('brandId', uuid) brandId: string, @Body(new ZodBody(lessonInputSchema)) body: LessonInput, @Req() request: AuthenticatedRequest) {
    return this.lessons.create(brandId, body, request.session.user.id);
  }

  /** An admin confirms on the shop's behalf; the owner confirms from the results page. */
  @Roles('admin')
  @Post('lessons/:id/confirm')
  confirm(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.lessons.confirm(id, request.session.user);
  }

  @Roles('ops', 'admin')
  @Get('lesson-promotions')
  promotions() {
    return this.lessons.promotions();
  }

  @Roles('admin')
  @Post('lesson-promotions')
  promote(@Body(new ZodBody(lessonPromoteInputSchema)) body: LessonPromoteInput, @Req() request: AuthenticatedRequest) {
    return this.lessons.promote(body, request.session.user.id);
  }
}

/** What the team remembers about a shop (plan 7.4, 4d): staff propose, an admin confirms, turns down or ends. */
@Controller('admin')
export class FactController {
  constructor(private readonly facts: FactService) {}

  @Roles('ops', 'admin')
  @Get('brands/:brandId/facts')
  list(@Param('brandId', uuid) brandId: string) {
    return this.facts.list(brandId);
  }

  @Roles('ops', 'admin')
  @Post('brands/:brandId/facts')
  create(@Param('brandId', uuid) brandId: string, @Body(new ZodBody(factInputSchema)) body: FactInput, @Req() request: AuthenticatedRequest) {
    return this.facts.create(brandId, body, request.session.user.id);
  }

  @Roles('admin')
  @Post('facts/:id/confirm')
  confirm(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.facts.confirm(id, request.session.user.id);
  }

  @Roles('admin')
  @Post('facts/:id/reject')
  reject(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.facts.reject(id, request.session.user.id);
  }

  @Roles('admin')
  @Post('facts/:id/invalidate')
  invalidate(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.facts.invalidate(id, request.session.user.id);
  }
}

@Module({
  imports: [AuditModule, SettingsModule],
  controllers: [KnowledgeController, LessonController, FactController],
  providers: [KnowledgeService, BrainService, TrialService, VideoWriter, AiRouteService, PromptDefaults, NeutralWording, ScriptJudgeService, IdeaSuggester, ProfileExtractor, BrandExtractor, LinkReader, BrandResearcher, LessonService, LessonExtractor, FactService, BrandAnswerService, StrategyStore, StrategyDrafter, BrandKeys, WebLookup, ModelGateway, { provide: MODEL_CLIENT, useExisting: ModelGateway }, { provide: CHAT_MODEL, useExisting: ModelGateway }],
  exports: [MODEL_CLIENT, KnowledgeService, TrialService, VideoWriter, AiRouteService, CHAT_MODEL, ScriptJudgeService, IdeaSuggester, ProfileExtractor, BrandExtractor, LinkReader, BrandResearcher, LessonService, LessonExtractor, FactService, BrandAnswerService, StrategyStore, StrategyDrafter, BrandKeys, WebLookup],
})
export class KnowledgeModule {}
