import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ruleViolation, notFound, conflict } from '../../core/domain-error';
import { CampaignsService } from '../campaigns/campaigns.service';
import { CreatorsService } from '../creators/creators.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsService } from '../settings/settings.service';
import { TasksService, recruiting, type WorkContext } from '../tasks/tasks.service';
import { MatchingRepository } from './matching.repository';

const ranks = { new: 0, trusted: 1, priority: 2 };

@Injectable()
export class MatchingService {
  constructor(
    private readonly repository: MatchingRepository,
    private readonly campaigns: CampaignsService,
    private readonly creators: CreatorsService,
    private readonly tasks: TasksService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
  ) {}

  async wave(packageId: string) {
    return this.tasks.transaction(async (tx) => {
      const work = await this.campaigns.workPackage(packageId, tx, true);
      if (!recruiting(work) || work.dueAt <= new Date()) return { invitedCount: 0 };
      const { business } = await this.settings.get(tx);
      const [held, invited, prior, waitlisted] = await this.tasks.inviteStats(tx, work);
      let missing = work.slots - held;
      if (missing <= 0) return { invitedCount: 0 };
      const candidates = await this.eligible(tx, work);
      const candidateById = new Map(candidates.map((creator) => [creator.id, creator]));
      const waitingEligible = waitlisted.filter((task) => task.dueAt > new Date() && candidateById.has(task.creatorId));
      for (const creatorId of waitingEligible.map((task) => task.creatorId).sort()) await this.tasks.lockCreator(tx, creatorId);
      for (const task of waitingEligible) {
        if (missing === 0) break;
        const creator = candidateById.get(task.creatorId)!;
        if (creator.tier === 'new' && await this.tasks.activeCount(tx, creator.id) >= business.NEW_CREATOR_MAX_ACTIVE) continue;
        await this.tasks.promote(tx, task, creator.userId, business.REMINDER_BEFORE_DUE_HOURS);
        missing--;
      }

      const want = Math.max(0, Math.ceil(missing / business.DEFAULT_ACCEPT_RATE) - invited);
      if (!want) return { invitedCount: 0 };
      const seen = new Set(prior.map((task) => task.creatorId));
      const approved = work.campaign.selectionMode === 'manual'
        ? new Set((await this.repository.approvals(tx, work.campaignId)).map((row) => row.creatorId))
        : undefined;
      let eligible = candidates.filter((candidate) => !seen.has(candidate.id) && (!approved || approved.has(candidate.id)));
      const last = new Map((await this.tasks.lastInvited(tx, eligible.map((entry) => entry.id)))
        .map((entry) => [entry.creatorId, entry._max.createdAt?.getTime() ?? 0]));
      eligible = eligible.sort((a, b) =>
        ranks[b.tier] - ranks[a.tier] || b.onTimeRate - a.onTimeRate || b.passRate - a.passRate ||
        (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0) || a.id.localeCompare(b.id),
      );
      let invitedCount = 0;
      for (const creator of eligible) {
        if (invitedCount >= want) break;
        if (creator.tier === 'new' && await this.tasks.activeCount(tx, creator.id) >= business.NEW_CREATOR_MAX_ACTIVE) continue;
        await this.tasks.invite(tx, work, creator, business.INVITE_TTL_HOURS);
        invitedCount++;
      }
      if (invitedCount) await this.repository.wave(tx, packageId, invitedCount);
      return { invitedCount };
    });
  }

  async candidates(campaignId: string, actor: Parameters<CampaignsService['detail']>[1]) {
    const campaign = await this.campaigns.detail(campaignId, actor, 'brand');
    if (campaign.selectionMode !== 'manual') return [];
    const found = await this.tasks.transaction(async (tx) => {
      const approvals = new Set((await this.repository.approvals(tx, campaignId)).map(({ creatorId }) => creatorId));
      const list = [];
      for (const entry of campaign.packages) {
        const work = await this.campaigns.workPackage(entry.id, tx);
        for (const creator of await this.eligible(tx, work)) {
          list.push({ id: creator.id, name: creator.user.name, tier: creator.tier, approved: approvals.has(creator.id) });
        }
      }
      return list;
    });
    return [...new Map(found.map((item) => [item.id, item])).values()];
  }

  async decide(
    campaignId: string, actor: Parameters<CampaignsService['detail']>[1],
    input: { creatorId: string; approved: boolean; version: number },
  ) {
    const campaign = await this.campaigns.detail(campaignId, actor, 'brand');
    if (campaign.selectionMode !== 'manual') throw ruleViolation('MANUAL_SELECTION_REQUIRED', 'Chiến dịch dùng chế độ chọn tự động.');
    if (campaign.version !== input.version) throw conflict();
    return this.tasks.transaction(async (tx) => {
      const current = [];
      for (const entry of campaign.packages) {
        const work = await this.campaigns.workPackage(entry.id, tx, true);
        if (work.campaign.version !== input.version) throw conflict();
        const creators = await this.eligible(tx, work);
        if (creators.some((creator) => creator.id === input.creatorId)) current.push(work);
      }
      if (!current.length) throw notFound('Không tìm thấy ứng viên phù hợp.');
      await this.repository.decide(tx, { campaignId, creatorId: input.creatorId, approved: input.approved, decidedBy: actor.id });
      if (input.approved) {
        for (const work of current) {
          if (recruiting(work)) await this.jobs.send(tx, queues.matching, { packageId: work.id });
        }
      }
      return { success: true as const };
    });
  }

  private async eligible(tx: Prisma.TransactionClient, work: WorkContext) {
    const creators = await this.creators.matching(tx, work.campaign.areaCode, work.channel);
    return creators.filter((creator) => ranks[creator.tier] >= ranks[work.campaign.minTier]);
  }
}
