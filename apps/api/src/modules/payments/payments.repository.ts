import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
export class PaymentsRepository {
  constructor(private readonly database: Database) {}

  find(tx: Prisma.TransactionClient, idempotencyKey: string) {
    return tx.payment.findUnique({ where: { idempotencyKey } });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.PaymentUncheckedCreateInput) {
    return tx.payment.create({ data });
  }

  funding(tx: Prisma.TransactionClient, campaignId: string) {
    return tx.payment.findFirst({ where: { campaignId, status: 'succeeded' }, select: { amount: true } });
  }

  list(brandId: string) {
    return this.database.payment.findMany({
      where: { campaign: { brandId }, status: 'succeeded' },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 100,
    });
  }
}
