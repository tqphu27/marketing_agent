import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

const include = { campaign: { select: { name: true } } } satisfies Prisma.RefundInclude;
export type RefundRecord = Prisma.RefundGetPayload<{ include: typeof include }>;

@Injectable()
export class RefundsRepository {
  constructor(private readonly database: Database) {}

  list() {
    return this.database.refund.findMany({ include, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 100 });
  }

  get(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.refund.findUnique({ where: { id }, include });
  }

  async create(tx: Prisma.TransactionClient, campaignId: string, amount: bigint) {
    const existing = await tx.refund.findUnique({ where: { campaignId } });
    if (existing || amount <= 0n) return null;
    return tx.refund.create({ data: { campaignId, amount } });
  }

  findKey(tx: Prisma.TransactionClient, idempotencyKey: string) {
    return tx.refund.findUnique({ where: { idempotencyKey }, include });
  }

  async confirm(tx: Prisma.TransactionClient, id: string, version: number, reference: string, key: string) {
    const updated = await tx.refund.updateMany({
      where: { id, version, status: 'ready' },
      data: { status: 'refunded', version: { increment: 1 }, providerRef: reference, idempotencyKey: key },
    });
    return updated.count === 1;
  }
}
