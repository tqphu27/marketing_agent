import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Payment } from '@prisma/client';
import { paymentResponseSchema } from '@campaign/shared';
import { conflict } from '../../core/domain-error';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../integrations/payments';
import { AuditService } from '../audit/audit.service';
import { LedgerService } from '../ledger/ledger.module';
import { PaymentsRepository } from './payments.repository';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly repository: PaymentsRepository,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async previous(tx: Prisma.TransactionClient, campaignId: string, key: string) {
    const payment = await this.repository.find(tx, key);
    if (!payment) return null;
    if (payment.campaignId !== campaignId) throw conflict('Mã giao dịch đã được dùng cho chiến dịch khác.');
    return this.response(payment);
  }

  async fund(tx: Prisma.TransactionClient, campaignId: string, amount: bigint, key: string, actorId: string) {
    const payment = await this.provider.confirm({ amount, key });
    let saved: Payment;
    try {
      saved = await this.repository.create(tx, {
        campaignId, amount, status: 'succeeded', provider: payment.provider,
        providerRef: payment.reference, idempotencyKey: key,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw conflict('Mã giao dịch hoặc chiến dịch này đã được thanh toán.');
      }
      throw error;
    }
    await this.ledger.record(tx, { campaignId, paymentId: saved.id, type: 'funding', amount, idempotencyKey: `payment:${key}` });
    await this.audit.record(tx, { entity: 'payment', entityId: saved.id, to: 'succeeded', actorId });
    return this.response(saved);
  }

  async funded(tx: Prisma.TransactionClient, id: string) {
    return (await this.repository.funding(tx, id))?.amount ?? 0n;
  }

  async list(brandId: string) {
    return (await this.repository.list(brandId)).map((payment) => this.response(payment));
  }

  private response(payment: Payment) {
    return paymentResponseSchema.parse({
      ...payment, amount: Number(payment.amount), reference: payment.providerRef, simulated: true,
    });
  }
}
