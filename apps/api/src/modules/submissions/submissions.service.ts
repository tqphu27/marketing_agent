import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  reviewQueueItemSchema, submissionResponseSchema,
  type PostLink, type ReviseDraft, type SessionUser, type SubmitDraft,
} from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { BrandsService } from '../brands/brands.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.module';
import { TasksService } from '../tasks/tasks.service';
import { SubmissionsRepository, type SubmissionRecord } from './submissions.repository';

type Actor = SessionUser;
const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase('vi').trimStart();
const HOUR = 3_600_000;

@Injectable()
export class SubmissionsService {
  constructor(
    private readonly repository: SubmissionsRepository,
    private readonly tasks: TasksService,
    private readonly users: UsersService,
    private readonly brands: BrandsService,
    private readonly campaigns: CampaignsService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
  ) {}

  async draft(id: string, input: SubmitDraft, actor: Actor) {
    return this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(id, tx, actor.id);
      this.tasks.assertCanSubmit(task, work, input.version);
      if (!['drafting', 'changes_requested'].includes(task.status)) throw conflict();
      if (!input.experiencedConfirmed || !task.experiencedAt) {
        throw ruleViolation('EXPERIENCE_REQUIRED', 'Xác nhận đã trải nghiệm hoặc hiểu rõ sản phẩm trước khi nộp.');
      }
      const { meta, business } = await this.settings.get(tx);
      const caption = normalize(input.caption);
      const labelled = meta.adLabels.some((value) => {
        const label = normalize(value);
        return caption.startsWith(label) && /^(?:$|[\s:.,–—!?])/.test(caption.slice(label.length));
      });
      if (!labelled) throw ruleViolation('AD_LABEL_REQUIRED', 'Caption cần ghi rõ đây là nội dung quảng cáo ở đầu bài.');
      await this.files.requireOwnedReady(input.fileId, actor.id, 'draft', tx);
      const draft = await this.repository.create(tx, {
        taskId: id, type: 'draft', round: task.revisionCount + 1, caption: input.caption,
        fileId: input.fileId, experiencedConfirmed: true,
      });
      await this.tasks.change(tx, task, 'in_review', actor.id, 'submission.created');
      const reviewDueAt = new Date(draft.createdAt.getTime() + business.REVIEW_SLA_HOURS * HOUR);
      await this.jobs.send(tx, queues.reviewTimer, { submissionId: draft.id }, reviewDueAt);
      await this.notifyBrand(tx, work.campaignId, work.campaign.brandId, draft.id);
      return this.response(draft);
    });
  }

  async post(id: string, input: PostLink, actor: Actor) {
    return this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(id, tx, actor.id);
      this.tasks.assertCanSubmit(task, work, input.version);
      if (task.status !== 'ready_to_post') throw conflict();
      const { meta } = await this.settings.get(tx);
      const channel = meta.channels.find((entry) => entry.id === work.channel);
      const url = new URL(input.url);
      const host = url.hostname.toLowerCase();
      if (url.username || url.password || !channel?.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
        throw ruleViolation('INVALID_POST_URL', 'Link bài đăng phải thuộc đúng kênh.');
      }
      url.search = '';
      url.hash = '';
      url.protocol = 'https:';
      url.hostname = host.replace(/^www\./, '');
      url.pathname = url.pathname.replace(/\/+$/, '') || '/';
      if (url.pathname === '/') throw ruleViolation('INVALID_POST_URL', 'Dán link trực tiếp tới bài đăng.');
      let submission;
      try {
        submission = await this.repository.create(tx, { taskId: id, type: 'post', round: 1, url: url.toString() });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw ruleViolation('DUPLICATE_POST', 'Link bài đăng này đã được nộp.');
        }
        throw error;
      }

      const postedAt = new Date();
      await this.tasks.change(tx, task, 'posted', actor.id, 'task.posted', { postedAt });
      await this.jobs.send(tx, queues.metricsPlan, { id });
      await this.jobs.send(tx, queues.payoutSync, { id });
      return this.response(submission);
    });
  }

  async decide(id: string, version: number, actor: Actor, scope: 'brand' | 'admin', revise?: ReviseDraft) {
    return this.tasks.transaction(async (tx) => {
      const draft = await this.repository.get(id, tx);
      if (!draft || draft.type !== 'draft') throw notFound();
      const { task, work } = await this.tasks.context(draft.taskId, tx);
      if (scope === 'brand' && (await this.brands.requireMembership(actor.id, tx)).brandId !== work.campaign.brandId) {
        throw notFound();
      }
      if (task.version !== version || task.status !== 'in_review' || draft.review) throw conflict();
      const latest = (await this.repository.listTask(task.id, tx)).find((item) => item.type === 'draft');
      if (latest?.id !== draft.id || latest.review) throw conflict();
      if (revise?.failedItems.some((item) => !work.campaign.checklist.includes(item))) {
        throw ruleViolation('INVALID_CHECKLIST', 'Chọn mục cần sửa từ checklist của chiến dịch.');
      }
      const { business } = await this.settings.get(tx);
      const revisionCount = task.revisionCount + Number(Boolean(revise));
      const escalated = Boolean(revise && revisionCount > business.MAX_REVISIONS);
      await this.repository.review(tx, {
        submissionId: id, reviewerId: actor.id, decision: revise ? 'changes_requested' : 'approved',
        reason: revise?.reason, failedItems: revise?.failedItems ?? [],
      });
      const to = escalated ? 'disputed' : revise ? 'changes_requested' : 'ready_to_post';
      const updated = await this.tasks.change(tx, task, to, actor.id, 'submission.reviewed',
        { revisionCount, previousStatus: escalated ? task.status : undefined }, revise?.reason);
      if (escalated) await this.jobs.send(tx, queues.dispute, { id: task.id, actorId: actor.id, reason: revise?.reason });
      const creatorId = await this.tasks.creatorUserId(task.creatorId, tx);
      await this.tasks.notify(tx, creatorId, `submission.${to}`, task.id, updated.version);
      return this.response((await this.repository.get(id, tx))!);
    });
  }

  async queue(actor: Actor, ops = false) {
    const { business } = await this.settings.get();
    const brandId = ops ? undefined : (await this.brands.requireMembership(actor.id)).brandId;
    const overdue = ops ? new Date(Date.now() - business.REVIEW_SLA_HOURS * HOUR) : undefined;
    return (await this.repository.queue(brandId, overdue)).map((row) => reviewQueueItemSchema.parse({
      ...this.response(row), campaignId: row.task.workPackage.campaignId,
      campaignName: row.task.workPackage.campaign.name, creatorName: row.task.creator.user.name, version: row.task.version,
      checklist: row.task.workPackage.campaign.checklist,
      reviewDueAt: new Date(row.createdAt.getTime() + business.REVIEW_SLA_HOURS * HOUR).toISOString(),
      allowedActions: ['approve_draft', 'request_changes'],
    }));
  }

  async taskSubmissions(id: string, actor: Actor) {
    await this.tasks.detail(id, actor.id);
    return (await this.repository.listTask(id)).map((item) => this.response(item));
  }

  async campaignSubmissions(id: string, actor: Actor) {
    await this.campaigns.detail(id, actor, 'brand');
    return (await this.repository.listCampaign(id)).map((item) => this.response(item));
  }

  async evidence(id: string, actor: Actor) {
    const draft = await this.repository.get(id);
    if (!draft?.fileId) throw notFound();
    await this.tasks.transaction(async (tx) => {
      const { work } = await this.tasks.context(draft.taskId, tx);
      if (actor.role !== 'ops' && actor.role !== 'admin' &&
        (await this.brands.requireMembership(actor.id, tx)).brandId !== work.campaign.brandId) throw notFound();
    });
    return this.files.getLinkedUrl(draft.fileId, 'draft');
  }

  async reviewTimer(submissionId: string) {
    const row = await this.repository.get(submissionId);
    if (!row || row.review || row.type !== 'draft') return;
    await this.tasks.transaction(async (tx) => {
      const { task } = await this.tasks.context(row.taskId, tx);
      if (task.status !== 'in_review' || (await this.repository.get(submissionId, tx))?.review) return;
      for (const userId of await this.users.opsUserIds(tx)) {
        await this.tasks.notify(tx, userId, 'submission.sla', task.id, task.version);
      }
    });
  }

  private async notifyBrand(tx: Prisma.TransactionClient, campaignId: string, brandId: string, submissionId: string) {
    for (const userId of await this.brands.memberIds(brandId, tx)) {
      await this.jobs.send(tx, queues.notification, {
        userId, type: 'submission.created', payload: { campaignId, submissionId }, key: `submission:${submissionId}:${userId}`,
      });
    }
  }

  private response(row: SubmissionRecord) {
    return submissionResponseSchema.parse({ ...row, createdAt: row.createdAt.toISOString() });
  }
}
