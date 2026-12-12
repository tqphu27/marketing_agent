import { Body, Controller, Get, Headers, HttpCode, Injectable, Module, Param, Post, Query, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { idempotencyKeySchema, payoutConfirmSchema, payoutPreviewSchema, payoutStatusSchema } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { ManualPayoutProvider, PAYOUT_PROVIDER } from '../../integrations/payouts';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { CreatorsModule } from '../creators/creators.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { LedgerModule } from '../ledger/ledger.module';
import { TasksModule } from '../tasks/tasks.module';
import { PayoutsRepository } from './payouts.repository';
import { PayoutsService } from './payouts.service';

const id = new ZodBody(z.uuid());
const status = new ZodBody(z.object({ status: payoutStatusSchema.optional() }));
const key = new ZodBody(idempotencyKeySchema);

@Controller()
class PayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Roles('finance', 'admin')
  @Get('admin/payouts')
  list(@Query(status) query: { status?: z.infer<typeof payoutStatusSchema> }) {
    return this.payouts.list(query.status);
  }

  @Roles('finance', 'admin')
  @Post('admin/payouts/preview')
  @HttpCode(200)
  preview(@Body(new ZodBody(payoutPreviewSchema)) input: { ids: string[] }, @Req() request: AuthenticatedRequest) {
    return this.payouts.preview(input.ids, request.session.user.id);
  }

  @Roles('finance', 'admin')
  @Post('admin/payouts/confirm')
  @HttpCode(200)
  confirm(
    @Body(new ZodBody(payoutConfirmSchema)) input: z.infer<typeof payoutConfirmSchema>,
    @Headers('idempotency-key') rawKey: unknown, @Req() request: AuthenticatedRequest,
  ) {
    return this.payouts.confirm(input.confirmation, input.reference, key.transform(rawKey), request.session.user.id);
  }

  @Roles('creator')
  @Get('creator/earnings')
  earnings(@Query(status) query: { status?: z.infer<typeof payoutStatusSchema> }, @Req() request: AuthenticatedRequest) {
    return this.payouts.list(query.status, request.session.user.id);
  }

  @Roles('creator')
  @Get('creator/earnings/:id')
  earning(@Param('id', id) payoutId: string, @Req() request: AuthenticatedRequest) {
    return this.payouts.get(request.session.user.id, payoutId);
  }
}

@Injectable()
class PayoutWorker implements OnApplicationBootstrap {
  constructor(private readonly payouts: PayoutsService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.payoutSync, ({ id }: { id: string }) => this.payouts.sync(id));
  }
}

@Module({
  imports: [AuditModule, CreatorsModule, LedgerModule, TasksModule],
  controllers: [PayoutsController],
  providers: [PayoutsRepository, PayoutsService, PayoutWorker, { provide: PAYOUT_PROVIDER, useClass: ManualPayoutProvider }],
  exports: [PayoutsService],
})
export class PayoutsModule {}
