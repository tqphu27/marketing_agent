import { Injectable } from '@nestjs/common';
import { mcpHoldMinutes, type AppAiTask } from '@campaign/shared';
import type { AppTask, Prisma, WeekDraft } from '@prisma/client';
import { Database } from '../../core/database';
import type { TaskRequest } from '../knowledge/task-request';
import { draftLostAfterMs } from './week';

type Tx = Prisma.TransactionClient;

/**
 * What a kind of work outside the post pipeline does when an outside app works it. `subjectId` is the draft or run the
 * answer is for. A context goes through JSON between the brief and the answer, so `question` and `finish` take it back as such.
 */
export interface AppWork {
  /** What the brief is built from, read when an app takes the task; null when the draft or run no longer needs it. */
  prepare(subjectId: string): Promise<object | null>;
  question(context: object): TaskRequest<unknown>;
  /** Puts a checked answer to use. Returns what came of it, or null when the draft or run was already finished. */
  finish(subjectId: string, context: object, result: unknown, dropped?: string[]): Promise<string | null>;
  /** Nobody answered in time. */
  giveUp(subjectId: string): Promise<unknown>;
  /** The task no longer goes to an app: does it the way its route says now. */
  run(subjectId: string): Promise<unknown>;
}

/** True while the draft or run waits for an outside app, however long that takes: it is not lost. */
export const waitsForApp = async (db: Tx, subjectId: string) => await db.appTask.count({ where: { subjectId, state: 'waiting' } }) > 0;

/** A strategy draft or refresh still on its way: started lately, or waiting for an outside app. */
export async function strategyDrafting(db: Tx, brandId: string) {
  const runs = await db.brandStrategyRun.findMany({ where: { brandId, status: 'drafting' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, createdAt: true } });
  for (const run of runs) if (run.createdAt.getTime() > Date.now() - draftLostAfterMs || await waitsForApp(db, run.id)) return true;
  return false;
}

/** A week still being drafted: waiting for research or an outside app, or started lately. */
export const weekDrafting = async (db: Tx, draft: WeekDraft) => draft.status === 'drafting'
  && (Boolean(draft.researchUntil) || (draft.startedAt ?? draft.createdAt).getTime() > Date.now() - draftLostAfterMs || await waitsForApp(db, draft.id));

/** Right shape, but nothing in it held up: the work goes back to waiting, and the app is told why. */
export class AnswerRefused extends Error {}

/** Work outside the post pipeline waiting for an outside app (plan 9.9): picking ideas, the strategy, lessons, research. */
@Injectable()
export class AppTasks {
  constructor(private readonly database: Database) {}

  /** False when it already waits. Callers hold the brand lock. */
  async open(tx: Tx, data: { task: AppAiTask; brandId: string; subjectId: string; waitUntil: Date }) {
    if (await waitsForApp(tx, data.subjectId)) return false;
    await tx.appTask.create({ data });
    return true;
  }

  /** Waiting and held by nobody, oldest first. */
  free(where: { brandId?: string; task?: AppAiTask } = {}) {
    return this.database.appTask.findMany({
      where: { ...where, state: 'waiting', waitUntil: { gt: new Date() }, OR: [{ heldUntil: null }, { heldUntil: { lte: new Date() } }] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100,
    });
  }

  /** Null when another app took it first. */
  async hold(task: AppTask, by: { userId: string; tokenId: string; app: string; model: string | null }, context: object, request: TaskRequest<unknown>) {
    const now = new Date();
    const heldUntil = new Date(now.getTime() + mcpHoldMinutes * 60_000);
    const taken = await this.database.appTask.updateMany({
      where: { id: task.id, state: 'waiting', OR: [{ heldUntil: null }, { heldUntil: { lte: now } }] },
      data: { ...by, heldAt: now, heldUntil, context: context as Prisma.InputJsonObject, promptVersion: request.built.promptVersion, contextReads: request.built.reads, tries: { increment: 1 } },
    });
    return taken.count ? heldUntil : null;
  }

  held(id: string, tokenId: string) {
    return this.database.appTask.findFirst({ where: { id, tokenId, state: 'waiting', heldUntil: { gt: new Date() } } });
  }

  /** Back to waiting, with why. */
  async release(task: AppTask, detail: string) {
    await this.database.appTask.updateMany({ where: { id: task.id, state: 'waiting', tokenId: task.tokenId, heldAt: task.heldAt }, data: { heldUntil: null, detail: detail.slice(0, 500) } });
  }

  async close(id: string, state: 'done' | 'dropped' | 'expired' | 'moved', data: { answer?: Prisma.InputJsonValue; detail?: string } = {}) {
    const closed = await this.database.appTask.updateMany({ where: { id, state: 'waiting' }, data: { ...data, state, heldUntil: null, finishedAt: new Date() } });
    return closed.count > 0;
  }
}
