import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
export class FilesRepository {
  constructor(private readonly database: Database) {}

  create(data: Prisma.FileUncheckedCreateInput) {
    return this.database.file.create({ data });
  }

  get(id: string, ownerId?: string, tx: Prisma.TransactionClient = this.database) {
    return tx.file.findUnique({ where: { id, ownerId } });
  }

  expired(cutoff: Date) {
    return this.database.file.findMany({
      where: { status: 'pending', createdAt: { lt: cutoff } }, take: 250,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  removePending(id: string) {
    return this.database.file.deleteMany({ where: { id, status: 'pending' } });
  }

  async complete(id: string, ownerId: string) {
    await this.database.file.updateMany({
      where: { id, ownerId, status: 'pending' },
      data: { status: 'ready', version: { increment: 1 } },
    });
    return this.get(id, ownerId);
  }
}
