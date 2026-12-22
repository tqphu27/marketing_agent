import { Injectable, Logger } from '@nestjs/common';
import { appTaskWaitDays } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { JobsService, queues } from '../jobs/jobs.service';
import { KnowledgeService, videoStream, type ResolvedKnowledge } from '../knowledge/knowledge.service';
import { figureGroups, groupsOf, revisionGroups, type LearningGroup } from '../knowledge/learning-signals';
import { LessonExtractor, type FoundLesson } from '../knowledge/lesson-extractor';
import { LessonService } from '../knowledge/lessons';
import { AppTasks, waitsForApp, type AppWork } from './app-tasks';
import { createAssistantCard } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { StrategyPlans } from './strategy';
import { draftLostAfterMs } from './week';

type Tx = Prisma.TransactionClient;
type LessonContext = { groups: LearningGroup[]; known: string[]; knowledge: ResolvedKnowledge };
const day = 86_400_000;
/** A look that failed is not tried again before this long. */
const retryAfterMs = day;
/** A lesson waits on its card as long as a strategy proposal does; after that it stays on the results page. */
const cardDays = 14;

/**
 * The learning loop (design section 7): what the owner keeps correcting, and what stands out in the numbers, become
 * lessons for a member to confirm; now and then the strategy itself is looked at again. Everything here only proposes.
 * It runs when something new came in or a member opens the chat, so an idle brand spends nothing.
 */
@Injectable()
export class LearningLoop implements AppWork {
  private readonly logger = new Logger('LearningLoop');

  constructor(
    private readonly database: Database, private readonly jobs: JobsService, private readonly knowledge: KnowledgeService,
    private readonly lessons: LessonService, private readonly extractor: LessonExtractor, private readonly strategy: StrategyPlans,
    private readonly apps: AppTasks,
  ) {}

  private async lessonsDue(db: Tx, brandId: string) {
    const last = await db.brandLessonRun.findFirst({ where: { brandId }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, createdAt: true } });
    if (last?.status === 'drafting' && await waitsForApp(db, last.id)) return null;
    const age = last ? Date.now() - last.createdAt.getTime() : Infinity;
    if ((last?.status === 'drafting' && age < draftLostAfterMs) || (last?.status === 'failed' && age < retryAfterMs)) return null;
    const requests = await revisionGroups(db, brandId);
    const figures = await figureGroups(db, brandId);
    const groups = [...requests, ...figures.groups];
    return groups.length ? { groups, postIds: figures.postIds } : null;
  }

  /** After a request to change a post, new numbers, or on a visit. Nothing reaches its threshold: nothing is started. Callers hold the lock. */
  async startIfDue(tx: Tx, brandId: string, userId: string) {
    if (await this.extractor.ready(brandId)) {
      const due = await this.lessonsDue(tx, brandId);
      if (due) {
        const run = await tx.brandLessonRun.create({ data: { brandId, requestedById: userId, groups: due.groups as Prisma.InputJsonArray, postIds: due.postIds } });
        if (!await this.jobs.send(tx, queues.lessonExtract, { runId: run.id })) throw new Error('Không thể xếp lịch rút bài học.');
      }
    }
    await this.strategy.refreshIfDue(tx, brandId, userId);
  }

  async startOnVisit(brandId: string, userId: string) {
    try {
      const lessons = await this.extractor.ready(brandId) && await this.lessonsDue(this.database, brandId);
      if (!lessons && !await this.strategy.refreshDue(this.database, brandId)) return;
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        await this.startIfDue(tx, brandId, userId);
      });
    } catch (error) {
      this.logger.error(`Không xếp được việc rút bài học cho ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The background job. The model is asked before the lock; a second run finds the work done. An outside app is waited for. */
  async run(runId: string) {
    const run = await this.database.brandLessonRun.findUnique({ where: { id: runId } });
    const context = await this.prepare(runId);
    if (!run || !context) return;
    const { brandId } = run;
    if (await this.extractor.byApp(brandId)) {
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        if (!await tx.brandLessonRun.count({ where: { id: runId, status: 'drafting' } })) return;
        await this.apps.open(tx, { task: 'lesson_extract', brandId, subjectId: runId, waitUntil: new Date(Date.now() + appTaskWaitDays * day) });
      });
      return;
    }
    await this.finish(runId, context, await this.extractor.find(brandId, context.groups, context.known, context.knowledge));
  }

  async giveUp(runId: string) {
    return this.finish(runId, {}, null);
  }

  async prepare(runId: string): Promise<LessonContext | null> {
    const run = await this.database.brandLessonRun.findUnique({ where: { id: runId } });
    if (run?.status !== 'drafting') return null;
    const [known, knowledge] = await Promise.all([
      this.database.brandLesson.findMany({ where: { brandId: run.brandId, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 30, select: { text: true } }),
      this.knowledge.resolveFor(this.database, run.brandId, videoStream),
    ]);
    return { groups: groupsOf(run.groups), known: known.map((row) => row.text), knowledge };
  }

  question(context: object) {
    const { groups, known, knowledge } = context as LessonContext;
    return this.extractor.request(groups, known, knowledge);
  }

  /** `result`: lessons that held up, or null when nothing readable came back. */
  async finish(runId: string, _context: object, result: unknown): Promise<string | null> {
    const found = result as FoundLesson[] | null;
    const { brandId, requestedById: userId } = await this.database.brandLessonRun.findUniqueOrThrow({ where: { id: runId } });
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandLessonRun.count({ where: { id: runId, status: 'drafting' } })) return null;
      let made = 0;
      for (const { text, contentIds, basis } of found ?? []) {
        const lesson = await this.lessons.propose(tx, brandId, { text, sourceContentIds: contentIds }, userId);
        if (!lesson) continue;
        made += 1;
        await createAssistantCard(tx, brandId, 'fact_review', { title: 'Bài học đội rút ra', body: { lessonId: lesson.id, text, basis } },
          'Đội nhận ra một điều lặp lại. Bạn thấy đúng thì các bài sau đội làm theo nhé.', new Date(Date.now() + cardDays * day));
      }
      await tx.brandLessonRun.update({ where: { id: runId }, data: { status: found === null ? 'failed' : made ? 'done' : 'empty', finishedAt: new Date() } });
      return made ? `Đã tạo ${made} bài học đề xuất, chờ thành viên xác nhận trên thẻ.` : 'Không bài học nào qua được kiểm tra nguồn, nên không đề xuất gì.';
    });
  }
}
