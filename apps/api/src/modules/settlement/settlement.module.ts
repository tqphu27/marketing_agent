import { Body, Controller, Get, Headers, HttpCode, Injectable, Module, Param, Post, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { idempotencyKeySchema, versionSchema } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { LedgerModule } from '../ledger/ledger.module';
import { PaymentsModule } from '../payments/payments.module';
import { TasksModule } from '../tasks/tasks.module';
import { RefundsRepository } from './refunds.repository';
import { SettlementService } from './settlement.service';

@Roles('finance', 'admin')
@Controller('admin/refunds')
class RefundsController {
  constructor(private readonly settlement: SettlementService) {}

  @Get()
  list() {
    return this.settlement.list();
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(
    @Param('id', new ZodBody(z.uuid())) id: string,
    @Body(new ZodBody(versionSchema.extend({ reference: z.string().trim().min(1).max(160) }))) input: { version: number; reference: string },
    @Headers('idempotency-key') key: unknown, @Req() request: AuthenticatedRequest,
  ) {
    return this.settlement.confirm(id, input.version, input.reference, new ZodBody(idempotencyKeySchema).transform(key), request.session.user.id);
  }
}

@Injectable()
class SettlementWorker implements OnApplicationBootstrap {
  constructor(private readonly settlement: SettlementService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.campaignCancel, ({ id }: { id: string }) => this.settlement.cancel(id));
    await this.jobs.listen(queues.campaignProgress, () => this.settlement.progress());
    await this.jobs.schedule(queues.campaignProgress, '*/5 * * * *');
  }
}

@Module({
  imports: [AuditModule, CampaignsModule, LedgerModule, PaymentsModule, TasksModule],
  controllers: [RefundsController],
  providers: [RefundsRepository, SettlementService, SettlementWorker],
})
export class SettlementModule {}
