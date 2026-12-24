import { Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { catalogUsage } from './catalog-usage';

@Injectable()
export class SettingsRepository {
  constructor(private readonly database: Database) {}

  read(tx: Prisma.TransactionClient = this.database) {
    return tx.setting.findMany({ select: { key: true, value: true } });
  }

  usage(tx: Prisma.TransactionClient = this.database) {
    return catalogUsage(tx);
  }

  /** One save at a time: what `work` reads is still true when it writes. */
  locked<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('settings'))`;
      return work(tx);
    });
  }

  async update(tx: Prisma.TransactionClient, values: Record<string, Prisma.InputJsonValue>, actorId: string) {
    for (const [key, value] of Object.entries(values).sort(([first], [second]) => first.localeCompare(second))) {
      await tx.setting.upsert({ where: { key }, create: { key, value, updatedBy: actorId }, update: { value, updatedBy: actorId } });
    }
  }
}
