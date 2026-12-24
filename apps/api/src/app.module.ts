import { Controller, Get, Module } from '@nestjs/common';
import { healthResponseSchema } from '@campaign/shared';
import { CoreModule } from './core/core.module';
import { Database } from './core/database';
import { ApiError } from './core/http';
import { Public } from './modules/auth/access.guard';
import { AuthModule } from './modules/auth/auth.module';
import { McpModule } from './modules/mcp/mcp.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { FilesModule } from './modules/files/files.module';
import { VerificationModule } from './modules/verification/verification.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { MatchingModule } from './modules/matching/matching.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SubmissionsModule } from './modules/submissions/submissions.module';
import { MetricsModule } from './modules/metrics/metrics.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { ChatModule } from './modules/chat/chat.module';
import { DisputesModule } from './modules/disputes/disputes.module';
import { SettlementModule } from './modules/settlement/settlement.module';
import { ReportsModule } from './modules/reports/reports.module';
import { LeadsModule } from './modules/leads/leads.module';
import { OperationsModule } from './modules/operations/operations.module';
import { UserAdminModule } from './modules/user-admin/user-admin.module';
import { ShowcaseModule } from './modules/showcase/showcase.module';
import { OccasionsModule } from './modules/occasions/occasions.module';
import { SettingsModule } from './modules/settings/settings.module';
import { BillingModule } from './modules/billing/billing.module';
import { SourcesModule } from './modules/sources/sources.module';

@Controller()
class HealthController {
  constructor(private readonly database: Database) {}

  @Public()
  @Get('health')
  async health() {
    try {
      await this.database.$queryRaw`SELECT 1`;
    } catch {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Cơ sở dữ liệu chưa sẵn sàng.');
    }
    return healthResponseSchema.parse({ status: 'ok' });
  }
}

@Module({
  imports: [CoreModule, JobsModule, AuthModule, SettingsModule, CampaignsModule, FilesModule, VerificationModule, TasksModule, MatchingModule, NotificationsModule, SubmissionsModule, MetricsModule, PayoutsModule, DisputesModule, ChatModule, AssistantModule, SettlementModule, ReportsModule, LeadsModule, OperationsModule, UserAdminModule, ShowcaseModule, OccasionsModule, SourcesModule, McpModule, BillingModule],
  controllers: [HealthController],
})
export class AppModule {}
