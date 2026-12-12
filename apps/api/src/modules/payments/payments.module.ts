import { Module } from '@nestjs/common';
import { PAYMENT_PROVIDER, SimulatedPaymentProvider } from '../../integrations/payments';
import { AuditModule } from '../audit/audit.module';
import { LedgerModule } from '../ledger/ledger.module';
import { PaymentsRepository } from './payments.repository';
import { PaymentsService } from './payments.service';

@Module({
  imports: [AuditModule, LedgerModule],
  providers: [
    PaymentsRepository, PaymentsService,
    { provide: PAYMENT_PROVIDER, useClass: SimulatedPaymentProvider },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
