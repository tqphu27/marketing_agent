import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
export class DisputesRepository {
  constructor(private readonly database: Database) {}

  get(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.dispute.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
  }

  openForTask(taskId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.dispute.findFirst({ where: { taskId, status: 'open' } });
  }

  list() {
    return this.database.dispute.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: 100 });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.DisputeUncheckedCreateInput) {
    return tx.dispute.create({ data });
  }

  message(tx: Prisma.TransactionClient, data: Prisma.DisputeMessageUncheckedCreateInput) {
    return tx.disputeMessage.create({ data });
  }

  async resolve(tx: Prisma.TransactionClient, id: string, version: number, decision: string, decidedBy: string) {
    const updated = await tx.dispute.updateMany({
      where: { id, status: 'open', version },
      data: { status: 'resolved', decision, decidedBy, version: { increment: 1 } },
    });
    return updated.count === 1;
  }
}
