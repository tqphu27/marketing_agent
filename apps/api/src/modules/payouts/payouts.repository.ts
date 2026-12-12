import { Injectable } from '@nestjs/common';
import type { PayoutStatus, Prisma } from '@prisma/client';
import { Database } from '../../core/database';

const include = {
  task: {
    include: {
      workPackage: { include: { campaign: { select: { id: true, name: true } } } },
      creator: { include: { user: { select: { name: true } } } },
    },
  },
} satisfies Prisma.PayoutInclude;
export type PayoutRecord = Prisma.PayoutGetPayload<{ include: typeof include }>;

@Injectable()
export class PayoutsRepository {
  constructor(private readonly database: Database) {}

  byTask(tx: Prisma.TransactionClient, taskId: string) {
    return tx.payout.findUnique({ where: { taskId }, include });
  }

  byIds(ids: string[], tx: Prisma.TransactionClient = this.database) {
    return tx.payout.findMany({ where: { id: { in: ids } }, include, orderBy: { id: 'asc' } });
  }

  byBatch(tx: Prisma.TransactionClient, prefix: string) {
    return tx.payout.findMany({ where: { idempotencyKey: { startsWith: prefix } }, include, orderBy: { id: 'asc' } });
  }

  list(status?: PayoutStatus, creatorId?: string) {
    return this.database.payout.findMany({
      where: { status, task: creatorId ? { creatorId } : undefined },
      include, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100,
    });
  }

  get(creatorId: string, id: string) {
    return this.database.payout.findUnique({ where: { id, task: { creatorId } }, include });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.PayoutUncheckedCreateInput) {
    return tx.payout.create({ data, include });
  }

  async update(tx: Prisma.TransactionClient, row: PayoutRecord, data: Prisma.PayoutUncheckedUpdateManyInput) {
    const result = await tx.payout.updateMany({
      where: { id: row.id, version: row.version, status: row.status },
      data: { ...data, version: { increment: 1 } },
    });
    return result.count === 1;
  }

  async lockBatch(tx: Prisma.TransactionClient, prefix: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${prefix}, 62970))`;
  }
}
