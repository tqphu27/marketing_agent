import { Injectable, Module } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

@Injectable()
class LedgerRepository {
  append(tx: Prisma.TransactionClient, data: Prisma.LedgerEntryUncheckedCreateInput) {
    return tx.ledgerEntry.create({ data });
  }
}

@Injectable()
export class LedgerService {
  constructor(private readonly repository: LedgerRepository) {}

  record(tx: Prisma.TransactionClient, data: Prisma.LedgerEntryUncheckedCreateInput) {
    return this.repository.append(tx, data);
  }
}

@Module({ providers: [LedgerRepository, LedgerService], exports: [LedgerService] })
export class LedgerModule {}
