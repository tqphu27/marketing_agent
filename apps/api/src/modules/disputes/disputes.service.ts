import { Injectable } from '@nestjs/common';
import { type Prisma, type Task } from '@prisma/client';
import type { SessionUser, TaskStatus } from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { BrandsService } from '../brands/brands.service';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { TasksService } from '../tasks/tasks.service';
import { UsersService } from '../users/users.module';
import { DisputesRepository } from './disputes.repository';

@Injectable()
export class DisputesService {
  constructor(
    private readonly repository: DisputesRepository,
    private readonly tasks: TasksService,
    private readonly users: UsersService,
    private readonly brands: BrandsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
  ) {}

  list() {
    return this.repository.list();
  }

  async detail(id: string, user: SessionUser) {
    const row = await this.repository.get(id);
    if (!row) throw notFound();
    const task = await this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(row.taskId, tx, user.role === 'creator' ? user.id : undefined);
      await this.assertMember(user, work.campaign.brandId, tx);
      return task;
    });
    return { ...row, taskStatus: task.status, allowedTargets: row.status === 'open' ? this.targets(task) : [] };
  }

  async open(id: string, version: number, reason: string, userId: string) {
    return this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(id, tx, userId);
      if (task.version !== version || !['in_review', 'changes_requested', 'posted'].includes(task.status)) throw conflict();
      const changed = await this.tasks.change(tx, task, 'disputed', userId, 'dispute.opened', { previousStatus: task.status }, reason);
      return this.create(tx, changed, userId, reason);
    });
  }

  async reportRemoved(id: string, version: number, reason: string, actorId: string) {
    return this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(id, tx);
      if (task.version !== version || task.status !== 'posted') throw conflict();
      const detail = `Bài đã gỡ: ${reason}`;
      const changed = await this.tasks.change(tx, task, 'disputed', actorId, 'post.removed', { previousStatus: 'posted' }, detail);
      return this.create(tx, changed, actorId, detail);
    });
  }

  async openFromReview(id: string, actorId: string, reason: string) {
    await this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(id, tx);
      if (task.status !== 'disputed' || await this.repository.openForTask(id, tx)) return;
      await this.create(tx, task, actorId, reason);
    });
  }

  async message(id: string, input: { body: string; fileIds: string[] }, user: SessionUser) {
    return this.tasks.transaction(async (tx) => {
      const row = await this.repository.get(id, tx);
      if (!row) throw notFound();
      const { work } = await this.tasks.context(row.taskId, tx, user.role === 'creator' ? user.id : undefined);
      await this.assertMember(user, work.campaign.brandId, tx);
      if ((await this.repository.get(id, tx))?.status !== 'open') throw conflict();
      for (const fileId of input.fileIds) await this.files.requireOwnedReady(fileId, user.id, 'dispute', tx);
      return this.repository.message(tx, { ...input, disputeId: id, authorId: user.id });
    });
  }

  async evidence(disputeId: string, fileId: string, user: SessionUser) {
    const row = await this.detail(disputeId, user);
    if (!row.messages.some((message) => message.fileIds.includes(fileId))) throw notFound();
    return this.files.getLinkedUrl(fileId, 'dispute');
  }

  async resolve(id: string, version: number, to: TaskStatus, reason: string, actorId: string) {
    return this.tasks.transaction(async (tx) => {
      const row = await this.repository.get(id, tx);
      if (!row) throw notFound();
      const { task, work } = await this.tasks.context(row.taskId, tx);
      if (task.status !== 'disputed' || !this.targets(task).includes(to)) {
        throw ruleViolation('INVALID_DISPUTE_DECISION', 'Chọn trạng thái phù hợp với tiến độ của công việc.');
      }
      if (!await this.repository.resolve(tx, id, version, reason, actorId)) throw conflict();
      const updated = await this.tasks.change(tx, task, to, actorId, 'dispute.resolved', { previousStatus: null }, reason);
      await this.audit.record(tx, { entity: 'dispute', entityId: id, from: 'open', to: 'resolved', actorId, reason });
      await this.jobs.send(tx, queues.payoutSync, { id: task.id });
      if (to === 'posted') await this.jobs.send(tx, queues.metricsPlan, { id: task.id });
      if (to === 'replaced' || to === 'cancelled') await this.jobs.send(tx, queues.matching, { packageId: work.id });
      const creatorId = await this.tasks.creatorUserId(task.creatorId, tx);
      await this.tasks.notify(tx, creatorId, 'dispute.resolved', task.id, updated.version);
      for (const userId of await this.brands.memberIds(work.campaign.brandId, tx)) {
        await this.tasks.notify(tx, userId, 'dispute.resolved', task.id, updated.version);
      }
      return this.repository.get(id, tx);
    });
  }

  private async create(tx: Prisma.TransactionClient, task: Task, actorId: string, reason: string) {
    const row = await this.repository.create(tx, { taskId: task.id, openedBy: actorId, reason });
    await this.audit.record(tx, { entity: 'dispute', entityId: row.id, to: 'open', actorId, reason });
    await this.jobs.send(tx, queues.payoutSync, { id: task.id });
    for (const userId of await this.users.opsUserIds(tx)) {
      await this.tasks.notify(tx, userId, 'dispute.opened', task.id, task.version);
    }
    return row;
  }

  private targets(task: Task): TaskStatus[] {
    return task.postedAt ? ['posted', 'approved', 'cancelled'] : ['changes_requested', 'ready_to_post', 'replaced', 'cancelled'];
  }

  private async assertMember(user: SessionUser, brandId: string, tx: Prisma.TransactionClient) {
    if (user.role === 'ops' || user.role === 'admin' || user.role === 'creator') return;
    if ((await this.brands.requireMembership(user.id, tx)).brandId !== brandId) throw notFound();
  }
}
