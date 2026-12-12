import { Controller, Get, Injectable, Module, Query, Req } from '@nestjs/common';
import { paginationSchema } from '@campaign/shared';
import type { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/access.guard';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { CampaignsService } from '../campaigns/campaigns.service';
import { MetricsModule } from '../metrics/metrics.module';
import { MetricsService } from '../metrics/metrics.service';
import { SubmissionsModule } from '../submissions/submissions.module';
import { SubmissionsService } from '../submissions/submissions.service';
import { slotStates } from '../tasks/tasks.machine';
import { TasksModule } from '../tasks/tasks.module';
import { TasksService } from '../tasks/tasks.service';

@Injectable()
class OperationsService {
  constructor(
    private readonly tasks: TasksService,
    private readonly submissions: SubmissionsService,
    private readonly metrics: MetricsService,
    private readonly campaigns: CampaignsService,
  ) {}

  async queue(actor: AuthenticatedRequest['session']['user']) {
    const [reviews, overdue, flags, recruiting, posted] = await Promise.all([
      this.submissions.queue(actor, true),
      this.tasks.overdue(),
      this.metrics.flags(),
      this.campaigns.list(actor, 'admin', { page: 1, pageSize: 100, sort: 'newest', status: 'recruiting' }),
      this.tasks.posted(),
    ]);
    const shortages = [];
    for (const campaign of recruiting.data) {
      const related = await this.tasks.campaignTasks(campaign.packages.map(({ id }) => id));
      for (const work of campaign.packages) {
        const assigned = related.filter((task) => task.packageId === work.id && slotStates.includes(task.status)).length;
        if (assigned < work.slots) shortages.push({
          id: work.id, campaignId: campaign.id, campaignName: campaign.name, dueAt: work.dueAt, waitingSince: campaign.createdAt, missing: work.slots - assigned,
        });
      }
    }
    const now = Date.now();
    const priority = (deadline: string | null) => {
      const remaining = deadline ? Date.parse(deadline) - now : Infinity;
      return remaining <= 0 ? 0 : remaining <= 86_400_000 ? 1 : 2;
    };
    const ordered = [
      ...reviews.map((item) => ({ kind: 'review' as const, id: item.id, deadline: item.reviewDueAt, waitingSince: item.createdAt })),
      ...overdue.map((item) => ({ kind: 'overdue' as const, id: item.id, deadline: item.dueAt, waitingSince: item.dueAt })),
      ...flags.map((item) => ({ kind: 'flag' as const, id: item.id, deadline: null, waitingSince: item.createdAt.toISOString() })),
      ...shortages.map((item) => ({ kind: 'shortage' as const, id: item.id, deadline: item.dueAt, waitingSince: item.waitingSince })),
      ...posted.map((item) => ({ kind: 'posted' as const, id: item.id, deadline: null, waitingSince: item.postedAt ?? item.dueAt })),
    ].map((item) => ({ ...item, urgency: priority(item.deadline) }))
      .sort((a, b) => a.urgency - b.urgency || Date.parse(a.waitingSince) - Date.parse(b.waitingSince) || a.id.localeCompare(b.id));
    return { reviews, overdue, flags, shortages, posted, ordered };
  }
}

@Controller('admin')
class OperationsController {
  constructor(private readonly operations: OperationsService, private readonly audit: AuditService) {}

  @Roles('ops', 'admin')
  @Get('queue')
  queue(@Req() request: AuthenticatedRequest) {
    return this.operations.queue(request.session.user);
  }

  @Roles('ops', 'finance', 'admin')
  @Get('audit')
  events(@Query(new ZodBody(paginationSchema)) input: z.infer<typeof paginationSchema>) {
    return this.audit.page(input);
  }
}

@Module({
  imports: [AuditModule, CampaignsModule, MetricsModule, SubmissionsModule, TasksModule],
  providers: [OperationsService],
  controllers: [OperationsController],
})
export class OperationsModule {}
