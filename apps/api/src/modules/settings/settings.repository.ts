import { Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
export class SettingsRepository {
  constructor(private readonly database: Database) {}

  read(tx: Prisma.TransactionClient = this.database) {
    return tx.setting.findMany({ select: { key: true, value: true } });
  }

  update(values: Record<string, Prisma.InputJsonValue>, actorId: string) {
    return this.database.$transaction(
      Object.entries(values).sort(([first], [second]) => first.localeCompare(second)).map(([key, value]) =>
        this.database.setting.upsert({
          where: { key },
          create: { key, value, updatedBy: actorId },
          update: { value, updatedBy: actorId },
        }),
      ),
    );
  }
}
