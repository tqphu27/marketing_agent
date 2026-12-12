import { Injectable } from '@nestjs/common';
import type { Prisma, Task } from '@prisma/client';
import { pageResponseSchema, taskResponseSchema, type SessionUser, type TaskListQuery, type TaskStatus } from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { CreatorsService } from '../creators/creators.service';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsService } from '../settings/settings.service';
import { creatorActions, taskTransitions } from './tasks.machine';
import { TasksRepository } from './tasks.repository';

export type WorkContext = Awaited<ReturnType<CampaignsService['workPackage']>>;
export const recruiting = (work: WorkContext) => ['recruiting', 'running'].includes(work.campaign.status);
const canSubmit = (work: WorkContext) => recruiting(work) || work.campaign.status === 'paused';
const DUE_STATES: TaskStatus[] = ['accepted', 'drafting', 'changes_requested', 'ready_to_post'];
const TERMINAL_BEFORE_POST: TaskStatus[] = ['declined', 'expired', 'replaced', 'cancelled'];

@Injectable()
export class TasksService {
  constructor(
    private readonly repository: TasksRepository,
    private readonly campaigns: CampaignsService,
    private readonly creators: CreatorsService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
  ) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.repository.transaction(run);
  }

  creatorUserId(id: string, tx?: Prisma.TransactionClient) {
    return this.creators.userIdForCreator(id, tx);
  }

  campaignTasks(packageIds: string[], tx?: Prisma.TransactionClient) {
    return this.repository.forPackages(packageIds, tx);
  }

  async campaignViews(packageIds: string[]) {
    const rows = await this.repository.forPackages(packageIds);
    return Promise.all(rows.map(async (row) => this.view(row, await this.campaigns.workPackage(row.packageId))));
  }

  async overdue() {
    const rows = await this.repository.byStatus('overdue');
    return Promise.all(rows.map(async (row) => ({
      ...await this.view(row, await this.campaigns.workPackage(row.packageId)),
      allowedActions: row.extensionUsed ? ['replace'] : ['extend', 'replace'],
    })));
  }

  async posted() {
    const rows = await this.repository.byStatus('posted');
    return Promise.all(rows.map(async (row) => ({
      ...await this.view(row, await this.campaigns.workPackage(row.packageId)),
      allowedActions: ['approve_task', 'report_removed'],
    })));
  }

  async replace(id: string, version: number, actorId: string, reason: string) {
    return this.repository.transaction(async (tx) => {
      const { task, work } = await this.context(id, tx);
      if (task.version !== version || !['accepted', 'overdue'].includes(task.status)) throw conflict();
      const updated = await this.change(tx, task, 'replaced', actorId, 'task.replaced', {}, reason);
      await this.jobs.send(tx, queues.matching, { packageId: work.id });
      const userId = await this.creatorUserId(task.creatorId, tx);
      await this.notify(tx, userId, 'task.replaced', task.id, updated.version);
      return this.view(updated, work, tx);
    });
  }

  async extend(id: string, version: number, actorId: string, reason: string, dueAt: Date) {
    return this.repository.transaction(async (tx) => {
      const { task, work } = await this.context(id, tx);
      if (task.version !== version || task.status !== 'overdue' || task.extensionUsed || !task.previousStatus) throw conflict();
      if (dueAt <= new Date() || (work.campaign.endAt && dueAt > work.campaign.endAt)) {
        throw ruleViolation('INVALID_EXTENSION', 'Hạn mới phải trong tương lai và nằm trong thời gian chiến dịch.');
      }
      const updated = await this.change(tx, task, task.previousStatus, actorId, 'task.extended',
        { dueAt, extensionUsed: true, previousStatus: null }, reason);
      const userId = await this.creatorUserId(task.creatorId, tx);
      const { business } = await this.settings.get(tx);
      await this.scheduleDue(tx, id, dueAt, userId, business.REMINDER_BEFORE_DUE_HOURS);
      await this.notify(tx, userId, 'task.extended', task.id, updated.version);
      return this.view(updated, work, tx);
    });
  }

  async refreshCreator(creatorId: string) {
    return this.repository.transaction(async (tx) => {
      await this.repository.lockCreator(tx, creatorId);
      const all = await this.repository.forCreator(creatorId, tx);
      const posts = all.filter((task) => task.postedAt);
      const approved = all.filter((task) => ['approved', 'paid'].includes(task.status)).length;
      const decided = all.filter((task) => ['approved', 'paid', 'replaced', 'cancelled'].includes(task.status)).length;
      const onTimeRate = posts.length ? posts.filter((task) => task.postedAt! <= task.dueAt).length / posts.length : 0;
      const { business } = await this.settings.get(tx);
      return this.creators.updateStats(tx, creatorId, { onTimeRate, passRate: decided ? approved / decided : 0,
        trusted: approved >= business.TRUSTED_MIN_APPROVED });
    });
  }

  async list(userId: string, query: TaskListQuery, invitationOnly: boolean) {
    const creator = await this.creators.requireProfile(userId);
    const result = await this.repository.list(creator.id, query, invitationOnly);
    const data = await Promise.all(result.data.map(async (task) => this.view(task, await this.campaigns.workPackage(task.packageId))));
    return pageResponseSchema(taskResponseSchema).parse({ data, meta: result.meta });
  }

  async detail(id: string, userId: string) {
    const creator = await this.creators.requireProfile(userId);
    const task = await this.requireTask(id, creator.id);
    const work = await this.campaigns.workPackage(task.packageId);
    return this.view(task, work);
  }

  async history(id: string, userId: string) {
    const creator = await this.creators.requireProfile(userId);
    await this.requireTask(id, creator.id);
    return this.audit.timeline('task', id);
  }

  async context(id: string, tx: Prisma.TransactionClient, userId?: string) {
    const creatorId = userId ? (await this.creators.requireProfile(userId, tx)).id : undefined;
    const initial = await this.requireTask(id, creatorId, tx);
    const work = await this.campaigns.workPackage(initial.packageId, tx, true);
    const task = await this.requireTask(id, creatorId, tx);
    return { task, work };
  }

  async act(id: string, version: number, actor: SessionUser, action: 'accept' | 'decline' | 'start') {
    return this.repository.transaction(async (tx) => {
      const { task, work } = await this.context(id, tx, actor.id);
      if (task.version !== version) throw conflict();
      const now = new Date();
      if (action === 'start') {
        if (!canSubmit(work) || task.dueAt <= now) throw ruleViolation('TASK_UNAVAILABLE', 'Công việc đã quá hạn hoặc tạm thời không thể bắt đầu.');
        await this.change(tx, task, 'drafting', actor.id, 'creator.start', { experiencedAt: now });
      } else {
        if (task.status !== 'invited' || task.inviteExpiresAt <= now) throw conflict('Lời mời không còn hiệu lực.');
        if (action === 'decline') {
          await this.change(tx, task, 'declined', actor.id, 'invite.declined');
          await this.jobs.send(tx, queues.matching, { packageId: work.id });
        } else {
          if (!recruiting(work) || work.dueAt <= now) throw ruleViolation('RECRUITMENT_CLOSED', 'Gói việc đang ngừng nhận người.');
          await this.repository.lockCreator(tx, task.creatorId);
          const creator = await this.creators.requireProfile(actor.id, tx);
          const { business } = await this.settings.get(tx);
          if (creator.verificationStatus !== 'approved' ||
            (creator.tier === 'new' && await this.repository.activeCount(tx, creator.id) >= business.NEW_CREATOR_MAX_ACTIVE)) {
            throw ruleViolation('CREATOR_NOT_ELIGIBLE', 'Hãy hoàn tất xác minh hoặc kết thúc công việc đang làm trước khi nhận thêm.');
          }
          if (await this.repository.heldCount(work.id, tx) >= work.slots) {
            await this.change(tx, task, 'waitlisted', actor.id, 'invite.waitlisted', { waitlistedAt: now });
            await this.jobs.send(tx, queues.taskTimer, { id: task.id, type: 'expire' }, task.dueAt);
            await this.notify(tx, actor.id, 'task.waitlisted', task.id, task.version + 1);
          } else {
            await this.change(tx, task, 'accepted', actor.id, 'invite.accepted');
            await this.scheduleDue(tx, task.id, task.dueAt, actor.id, business.REMINDER_BEFORE_DUE_HOURS);
            await this.notify(tx, actor.id, 'task.accepted', task.id, task.version + 1);
          }
        }
      }
      return this.view(await this.requireTask(id, undefined, tx), work, tx);
    });
  }

  async timer(input: { id: string; type: 'expire' | 'overdue' | 'remind'; userId?: string; dueAt?: string }) {
    await this.repository.transaction(async (tx) => {
      const { task, work } = await this.context(input.id, tx);
      const now = new Date();
      if (input.dueAt && input.dueAt !== task.dueAt.toISOString()) return;
      const expires = task.status === 'invited' && task.inviteExpiresAt <= now ||
        task.status === 'waitlisted' && task.dueAt <= now;
      if (input.type === 'expire' && expires) {
        await this.change(tx, task, 'expired', null, 'invite.expired');
        await this.jobs.send(tx, queues.matching, { packageId: work.id });
      } else if (input.type === 'overdue' && task.dueAt <= now && DUE_STATES.includes(task.status)) {
        await this.change(tx, task, 'overdue', null, 'task.overdue', { previousStatus: task.status });
      } else if (input.type === 'remind' && input.userId && task.dueAt > now && DUE_STATES.includes(task.status)) {
        await this.notify(tx, input.userId, 'task.remind', task.id, task.version);
      }
    });
  }

  async invite(tx: Prisma.TransactionClient, work: WorkContext, creator: { id: string; userId: string }, ttl: number) {
    const inviteExpiresAt = new Date(Math.min(Date.now() + ttl * 3_600_000, work.dueAt.getTime()));
    const task = await this.repository.create(tx, {
      packageId: work.id, creatorId: creator.id, dueAt: work.dueAt, inviteExpiresAt,
    });
    await this.audit.record(tx, { entity: 'task', entityId: task.id, to: 'invited', rule: 'invite.wave' });
    await this.jobs.send(tx, queues.taskTimer, { id: task.id, type: 'expire' }, inviteExpiresAt);
    await this.notify(tx, creator.userId, 'task.invited', task.id, task.version);
    return task;
  }

  async promote(tx: Prisma.TransactionClient, task: Task, userId: string, reminder: number) {
    await this.repository.lockCreator(tx, task.creatorId);
    await this.change(tx, task, 'accepted', null, 'invite.waitlist_promoted');
    await this.scheduleDue(tx, task.id, task.dueAt, userId, reminder);
    await this.notify(tx, userId, 'task.accepted', task.id, task.version + 1);
  }

  inviteStats(tx: Prisma.TransactionClient, work: WorkContext) {
    return Promise.all([
      this.repository.heldCount(work.id, tx),
      this.repository.invitedCount(tx, work.id, new Date()),
      this.repository.priorInvites(tx, work.campaign.packages.map((entry) => entry.id)),
      this.repository.waitlisted(tx, work.id),
    ]);
  }

  lastInvited(tx: Prisma.TransactionClient, ids: string[]) {
    return this.repository.lastInvited(tx, ids);
  }

  activeCount(tx: Prisma.TransactionClient, id: string) {
    return this.repository.activeCount(tx, id);
  }

  lockCreator(tx: Prisma.TransactionClient, id: string) {
    return this.repository.lockCreator(tx, id);
  }

  async change(
    tx: Prisma.TransactionClient, task: Task, to: TaskStatus, actorId: string | null, rule: string,
    update: Prisma.TaskUncheckedUpdateManyInput = {}, reason?: string,
  ) {
    if (!taskTransitions[task.status].includes(to) || !await this.repository.update(tx, task.id, task.version, task.status, { ...update, status: to })) {
      throw conflict('Trạng thái công việc vừa thay đổi hoặc thao tác chưa khả dụng.');
    }
    await this.audit.record(tx, { entity: 'task', entityId: task.id, from: task.status, to, actorId, rule, reason });
    if (to === 'approved') await this.jobs.send(tx, queues.creatorStats, { creatorId: task.creatorId });
    return this.requireTask(task.id, undefined, tx);
  }

  async notify(tx: Prisma.TransactionClient, userId: string, type: string, taskId: string, version: number) {
    await this.jobs.send(tx, queues.notification, { userId, type, payload: { taskId }, key: `${type}:${taskId}:${version}:${userId}` });
  }

  async scheduleDue(tx: Prisma.TransactionClient, id: string, dueAt: Date, userId: string, reminder: number) {
    await this.jobs.send(tx, queues.taskTimer, { id, type: 'overdue', dueAt: dueAt.toISOString() }, dueAt);
    const reminderAt = new Date(dueAt.getTime() - reminder * 3_600_000);
    await this.jobs.send(tx, queues.taskTimer, { id, type: 'remind', userId, dueAt: dueAt.toISOString() }, reminderAt);
  }

  assertCanSubmit(task: Task, work: WorkContext, version: number) {
    if (task.version !== version) throw conflict();
    if (!canSubmit(work) || task.dueAt <= new Date() || TERMINAL_BEFORE_POST.includes(task.status)) {
      throw ruleViolation('TASK_UNAVAILABLE', 'Công việc đã quá hạn hoặc tạm thời không thể nộp.');
    }
  }

  async view(task: Task, work: WorkContext, tx?: Prisma.TransactionClient) {
    const now = new Date();
    return taskResponseSchema.parse({
      ...task, campaignId: work.campaignId, campaignName: work.campaign.name, brandName: work.campaign.brand.name,
      channel: work.channel, contentType: work.contentType, fee: Number(work.fee), keepDays: work.keepDays,
      areaCode: work.campaign.areaCode, brief: work.campaign.brief, briefUrl: work.campaign.briefUrl,
      briefImageUrl: work.campaign.briefImageId ? (await this.files.getLinkedUrl(work.campaign.briefImageId, 'brief')).url : null,
      checklist: work.campaign.checklist, forbidden: work.campaign.forbidden, dueAt: task.dueAt.toISOString(),
      inviteExpiresAt: task.inviteExpiresAt.toISOString(), experiencedAt: task.experiencedAt?.toISOString() ?? null,
      postedAt: task.postedAt?.toISOString() ?? null,
      remainingSlots: Math.max(0, work.slots - await this.repository.heldCount(work.id, tx)),
      allowedActions: creatorActions(task.status, {
        invitationOpen: task.inviteExpiresAt > now && recruiting(work) && work.dueAt > now,
        allowsSubmissions: canSubmit(work) && task.dueAt > now,
      }),
    });
  }

  private async requireTask(id: string, creatorId?: string, tx?: Prisma.TransactionClient) {
    const task = await this.repository.get(id, creatorId, tx);
    if (!task) throw notFound('Không tìm thấy công việc.');
    return task;
  }
}
