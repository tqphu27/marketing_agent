import { Injectable } from '@nestjs/common';
import { reportResponseSchema, type ReportView, type SessionUser } from '@campaign/shared';
import { CampaignsService } from '../campaigns/campaigns.service';
import { MetricsService } from '../metrics/metrics.service';
import { slotStates } from '../tasks/tasks.machine';
import { TasksService } from '../tasks/tasks.service';

type Campaign = Awaited<ReturnType<CampaignsService['detail']>>;
type Actor = SessionUser;

@Injectable()
export class ReportsService {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly tasks: TasksService,
    private readonly metrics: MetricsService,
  ) {}

  async report(id: string, user: Actor) {
    return this.summary(await this.campaigns.detail(id, user, 'brand'));
  }

  async reports(user: Actor) {
    const pageSize = 50;
    const first = await this.campaigns.list(user, 'brand', { page: 1, pageSize, sort: 'newest' });
    const results = [...first.data];
    for (let page = 2; page <= Math.ceil(first.meta.total / pageSize); page++) {
      const extra = await this.campaigns.list(user, 'brand', { page, pageSize, sort: 'newest' });
      results.push(...extra.data);
    }
    return Promise.all(results.map((campaign) => this.summary(campaign)));
  }

  async dashboard(user: Actor) {
    const page = await this.campaigns.list(user, 'brand', { page: 1, pageSize: 100, sort: 'newest' });
    return {
      actions: page.data.filter((row) => row.allowedActions.includes('pay')),
      campaigns: page.data.filter((row) => ['recruiting', 'running', 'reconciling', 'paused'].includes(row.status)),
    };
  }

  async participants(id: string, user: Actor) {
    const campaign = await this.campaigns.detail(id, user, 'brand');
    return this.tasks.campaignViews(campaign.packages.map((entry) => entry.id));
  }

  async csv(user: Actor) {
    const columns: [string, keyof ReportView][] = [
      ['Chiến dịch', 'name'], ['Bài đã đăng', 'published'], ['Lượt xem', 'views'], ['Tương tác', 'interactions'],
      ['Chi đã trả (đ)', 'spent'], ['Chi phí mỗi 1.000 lượt xem (đ)', 'costPerThousandViews'],
      ['Mốc ghi nhận (UTC)', 'capturedAt'], ['Nguồn', 'source'],
    ];
    const escape = (value: string | number | null) => {
      const text = String(value ?? '');
      const safe = /^[\t\r\n\s]*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const header = columns.map(([name]) => escape(name)).join(',');
    const rows = (await this.reports(user)).map((entry) => columns.map(([, field]) => escape(entry[field])).join(','));
    return '\uFEFF' + [header, ...rows].join('\r\n');
  }

  private async summary(campaign: Campaign) {
    const tasks = await this.tasks.campaignTasks(campaign.packages.map(({ id }) => id));
    const snapshots = await this.metrics.latest(tasks.map(({ id }) => id));
    const views = snapshots.reduce((total, row) => total + row.views, 0);
    const interactions = snapshots.reduce((total, row) => total + row.likes + row.comments + row.shares, 0);
    const capturedAt = snapshots.reduce((latest, row) => Math.max(latest, row.capturedAt.getTime()), 0);
    const feeByPackage = new Map(campaign.packages.map((work) => [work.id, work.fee]));
    const spent = tasks.filter((task) => task.status === 'paid').reduce((sum, task) => sum + (feeByPackage.get(task.packageId) ?? 0), 0);
    return reportResponseSchema.parse({
      id: campaign.id, name: campaign.name, status: campaign.status, budget: campaign.totalAmount, spent,
      invited: tasks.length, accepted: tasks.filter((task) => slotStates.includes(task.status)).length,
      submitted: tasks.filter((task) =>
        ['in_review', 'changes_requested', 'ready_to_post', 'posted', 'approved', 'paid', 'disputed'].includes(task.status)).length,
      approved: tasks.filter((task) => ['ready_to_post', 'posted', 'approved', 'paid'].includes(task.status)).length,
      published: tasks.filter((task) => task.postedAt).length,
      views, interactions, costPerThousandViews: views ? Math.round(spent * 1000 / views) : null,
      capturedAt: capturedAt ? new Date(capturedAt).toISOString() : null, source: 'manual',
    });
  }
}
