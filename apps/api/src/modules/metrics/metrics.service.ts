import { Injectable } from '@nestjs/common';
import { Prisma, type MetricSnapshot } from '@prisma/client';
import { metricResponseSchema, metricScheduleSchema, type MetricInput, type SessionUser } from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsService } from '../settings/settings.service';
import { TasksService } from '../tasks/tasks.service';
import { MetricsRepository } from './metrics.repository';

const HOUR = 3_600_000;
const dueAt = (postedAt: Date, hours: number) => new Date(postedAt.getTime() + hours * HOUR);

@Injectable()
export class MetricsService {
  constructor(
    private readonly repository: MetricsRepository,
    private readonly tasks: TasksService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
  ) {}

  latest(taskIds: string[]) {
    return this.repository.latest(taskIds);
  }

  async list(id: string, userId: string) {
    const task = await this.tasks.detail(id, userId);
    if (!task.postedAt) return [];
    const { business } = await this.settings.get();
    const snapshots = await this.repository.byTask(id);
    const postedAt = new Date(task.postedAt);
    return business.METRIC_CHECKPOINTS_HOURS.map((checkpointHours) => {
      const found = snapshots.find((snapshot) => snapshot.checkpointHours === checkpointHours);
      return metricScheduleSchema.parse({ checkpointHours, dueAt: dueAt(postedAt, checkpointHours).toISOString(),
        snapshot: found ? this.response(found) : null });
    });
  }

  async submit(id: string, input: MetricInput, actor: SessionUser) {
    return this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(id, tx, actor.id);
      if (task.version !== input.version || task.status !== 'posted' || !task.postedAt) throw conflict();
      const { business } = await this.settings.get(tx);
      if (!business.METRIC_CHECKPOINTS_HOURS.includes(input.checkpointHours) || dueAt(task.postedAt, input.checkpointHours) > new Date()) {
        throw ruleViolation('CHECKPOINT_UNAVAILABLE', 'Mốc ghi số liệu này chưa đến hoặc không khả dụng.');
      }
      await this.files.requireOwnedReady(input.fileId, actor.id, 'metrics', tx);
      const { version: _version, ...data } = input;
      void _version;
      let snapshot;
      try {
        snapshot = await this.repository.create(tx, { ...data, taskId: id, capturedAt: new Date(), source: 'manual' });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict('Mốc này đã có số liệu.');
        throw error;
      }

      const peers = await this.repository.peerViews(tx, work.id, id, input.checkpointHours);
      if (peers.length) {
        const middle = Math.floor(peers.length / 2);
        const median = peers.length % 2 ? peers[middle] : (peers[middle - 1] + peers[middle]) / 2;
        if (input.views > median * business.ANOMALY_VIEW_MULTIPLIER && median > 0) {
          const flag = await this.repository.flag(tx, id, 'view_multiplier');
          await this.audit.record(tx, { entity: 'metric_flag', entityId: flag.id, to: 'open', rule: 'view_multiplier' });
        }
      }
      await this.maybeApprove(tx, id);
      return this.response(snapshot);
    });
  }

  async plan(id: string) {
    await this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(id, tx);
      if (!task.postedAt || task.status !== 'posted') return;
      const { business } = await this.settings.get(tx);
      const times = business.METRIC_CHECKPOINTS_HOURS;
      for (const hours of times) {
        await this.jobs.send(tx, queues.metricTimer, { id, hours }, dueAt(task.postedAt, hours));
      }
      await this.jobs.send(tx, queues.metricTimer, { id }, dueAt(task.postedAt, times.at(-1)! + business.HOLD_DAYS * 24));
    });
  }

  async timer(id: string, hours?: number) {
    await this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(id, tx);
      if (task.status !== 'posted') return;
      if (hours === undefined) {
        await this.maybeApprove(tx, id);
        return;
      }
      const current = await this.repository.byTask(id, tx);
      if (!current.some((item) => item.checkpointHours === hours)) {
        const userId = await this.tasks.creatorUserId(task.creatorId, tx);
        await this.tasks.notify(tx, userId, `metric.checkpoint.${hours}`, id, task.version);
      }
    });
  }

  async approve(id: string, version: number, actorId: string, reason: string) {
    return this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(id, tx);
      if (task.version !== version || task.status !== 'posted') throw conflict();
      const updated = await this.tasks.change(tx, task, 'approved', actorId, 'task.ops_approved', {}, reason);
      await this.jobs.send(tx, queues.payoutSync, { id });
      return this.tasks.view(updated, work, tx);
    });
  }

  flags() {
    return this.repository.flags();
  }

  async resolve(id: string, version: number, actorId: string, reason: string) {
    return this.tasks.transaction(async (tx) => {
      const flag = await this.repository.getFlag(tx, id);
      if (!flag) throw notFound();
      await this.tasks.context(flag.taskId, tx);
      if (!await this.repository.resolve(tx, id, version, actorId, reason)) throw conflict();
      await this.audit.record(tx, { entity: 'metric_flag', entityId: id, from: 'open', to: 'resolved', actorId, reason });
      await this.maybeApprove(tx, flag.taskId);
      return { success: true as const };
    });
  }

  private async maybeApprove(tx: Prisma.TransactionClient, id: string) {
    const { task } = await this.tasks.context(id, tx);
    if (task.status !== 'posted' || !task.postedAt) return;
    const { business } = await this.settings.get(tx);
    const last = business.METRIC_CHECKPOINTS_HOURS.at(-1)!;
    if (dueAt(task.postedAt, last + business.HOLD_DAYS * 24) > new Date()) return;
    const snapshots = await this.repository.byTask(id, tx);
    if (!snapshots.some((snapshot) => snapshot.checkpointHours === last) || await this.repository.openFlags(tx, id)) return;
    await this.tasks.change(tx, task, 'approved', null, 'task.auto_approved');
    await this.jobs.send(tx, queues.payoutSync, { id });
  }

  private response(snapshot: MetricSnapshot) {
    return metricResponseSchema.parse({ ...snapshot, capturedAt: snapshot.capturedAt.toISOString() });
  }
}
