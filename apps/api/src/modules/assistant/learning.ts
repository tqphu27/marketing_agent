import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { JobsService, queues } from '../jobs/jobs.service';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { figureGroups, groupsOf, revisionGroups } from '../knowledge/learning-signals';
import { LessonExtractor } from '../knowledge/lesson-extractor';
import { LessonService } from '../knowledge/lessons';
import { createAssistantCard } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { StrategyPlans } from './strategy';
import { draftLostAfterMs } from './week';

type Tx = Prisma.TransactionClient;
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
export class LearningLoop {
  private readonly logger = new Logger('LearningLoop');

  constructor(
    private readonly database: Database, private readonly jobs: JobsService, private readonly knowledge: KnowledgeService,
    private readonly lessons: LessonService, private readonly extractor: LessonExtractor, private readonly strategy: StrategyPlans,
  ) {}

  private async lessonsDue(db: Tx, brandId: string) {
    const last = await db.brandLessonRun.findFirst({ where: { brandId }, orderBy: { createdAt: 'desc' }, select: { status: true, createdAt: true } });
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

  /** The background job. The model is asked before the lock; a second run finds the work done. */
  async run(runId: string) {
    const run = await this.database.brandLessonRun.findUnique({ where: { id: runId } });
    if (run?.status !== 'drafting') return;
    const { brandId, requestedById: userId } = run;
    const [known, knowledge] = await Promise.all([
      this.database.brandLesson.findMany({ where: { brandId, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 30, select: { text: true } }),
      this.knowledge.resolveFor(this.database, brandId, videoStream),
    ]);
    const found = await this.extractor.find(brandId, groupsOf(run.groups), known.map((row) => row.text), knowledge);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      if (!await tx.brandLessonRun.count({ where: { id: runId, status: 'drafting' } })) return;
      let made = 0;
      for (const { text, contentIds, basis } of found ?? []) {
        const lesson = await this.lessons.propose(tx, brandId, { text, sourceContentIds: contentIds }, userId);
        if (!lesson) continue;
        made += 1;
        await createAssistantCard(tx, brandId, 'fact_review', { title: 'Bài học đội rút ra', body: { lessonId: lesson.id, text, basis } },
          'Đội nhận ra một điều lặp lại. Bạn thấy đúng thì các bài sau đội làm theo nhé.', new Date(Date.now() + cardDays * day));
      }
      await tx.brandLessonRun.update({ where: { id: runId }, data: { status: found === null ? 'failed' : made ? 'done' : 'empty', finishedAt: new Date() } });
    });
  }
}
