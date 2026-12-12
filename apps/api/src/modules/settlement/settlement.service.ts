import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { LedgerService } from '../ledger/ledger.module';
import { PaymentsService } from '../payments/payments.service';
import { activeStates } from '../tasks/tasks.machine';
import { TasksService } from '../tasks/tasks.service';
import { RefundsRepository, type RefundRecord } from './refunds.repository';

const inactive = ['declined', 'expired', 'replaced', 'cancelled'];

@Injectable()
export class SettlementService {
  constructor(
    private readonly refunds: RefundsRepository,
    private readonly tasks: TasksService,
    private readonly campaigns: CampaignsService,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  async cancel(id: string) {
    await this.tasks.transaction(async (tx) => {
      const campaign = await this.campaigns.workerCampaign(tx, id);
      if (campaign?.status !== 'cancelled') return;
      const fees = new Map(campaign.packages.map((entry) => [entry.id, entry.fee]));
      const tasks = await this.tasks.campaignTasks([...fees.keys()], tx);
      let reserved = 0n;
      for (const task of tasks) {
        if (inactive.includes(task.status)) continue;
        if (task.postedAt) {
          reserved += fees.get(task.packageId) ?? 0n;
          continue;
        }
        const updated = await this.tasks.change(tx, task, 'cancelled', null, 'campaign.cancelled');
        const userId = await this.tasks.creatorUserId(task.creatorId, tx);
        await this.tasks.notify(tx, userId, 'campaign.cancelled', task.id, updated.version);
      }
      const funded = await this.payments.funded(tx, id);
      const refund = await this.refunds.create(tx, id, funded - reserved);
      if (refund) await this.audit.record(tx, { entity: 'refund', entityId: refund.id, to: 'ready', rule: 'campaign.cancelled' });
    });
  }

  async progress() {
    const now = new Date();
    for (const { id } of await this.campaigns.workerCandidates()) {
      await this.tasks.transaction(async (tx) => {
        const row = await this.campaigns.workerCampaign(tx, id);
        if (!row) return;
        const tasks = await this.tasks.campaignTasks(row.packages.map((entry) => entry.id), tx);
        const stillWorking = tasks.some((task) => activeStates.includes(task.status) && !task.postedAt);
        if (row.status === 'recruiting' && row.startAt && row.startAt <= now && tasks.some((task) => activeStates.includes(task.status) || task.postedAt)) {
          await this.campaigns.progress(tx, row, 'start');
        } else if (row.status === 'running' && ((row.endAt && row.endAt <= now) ||
          (!stillWorking && tasks.filter((task) => task.postedAt).length >= row.packages.reduce((n, work) => n + work.slots, 0)))) {
          await this.campaigns.progress(tx, row, 'reconcile');
        } else if (row.status === 'reconciling' && !tasks.some((task) => task.postedAt && !['paid', ...inactive].includes(task.status))) {
          await this.campaigns.progress(tx, row, 'complete');
        }
      });
    }
  }

  async list() {
    return (await this.refunds.list()).map((row) => this.view(row));
  }

  async confirm(id: string, version: number, reference: string, key: string, actorId: string) {
    return this.tasks.transaction(async (tx) => {
      const initial = await this.refunds.get(id, tx);
      if (!initial) throw notFound();
      await this.campaigns.workerCampaign(tx, initial.campaignId);
      const previous = await this.refunds.findKey(tx, key);
      if (previous) {
        if (previous.id !== id || previous.providerRef !== reference) throw conflict('Mã hoàn tiền đã được sử dụng.');
        return this.view(previous);
      }
      let changed;
      try {
        changed = await this.refunds.confirm(tx, id, version, reference, key);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict();
        throw error;
      }
      if (!changed) throw conflict();
      await this.ledger.record(tx, { campaignId: initial.campaignId, refundId: id, amount: initial.amount, type: 'refund', idempotencyKey: `refund:${key}` });
      await this.audit.record(tx, { entity: 'refund', entityId: id, from: 'ready', to: 'refunded', actorId, reason: reference });
      return this.view((await this.refunds.get(id, tx))!);
    });
  }

  private view(row: RefundRecord) {
    return {
      id: row.id, campaignId: row.campaignId, campaignName: row.campaign.name, amount: Number(row.amount),
      status: row.status, version: row.version, reference: row.providerRef, simulated: true,
    };
  }
}
