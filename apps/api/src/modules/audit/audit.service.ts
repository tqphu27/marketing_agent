import { Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
class AuditRepository {
  constructor(private readonly database: Database) {}

  append(tx: Prisma.TransactionClient, data: Prisma.AuditEventUncheckedCreateInput) {
    return tx.auditEvent.create({ data });
  }

  async page({ page, pageSize }: { page: number; pageSize: number }) {
    const [data, total] = await this.database.$transaction([
      this.database.auditEvent.findMany({ orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.database.auditEvent.count(),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  timeline(entity: string, entityId: string) {
    return this.database.auditEvent.findMany({
      where: { entity, entityId }, orderBy: [{ at: 'asc' }, { id: 'asc' }],
    });
  }
}

@Injectable()
export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  record(tx: Prisma.TransactionClient, data: Prisma.AuditEventUncheckedCreateInput) {
    return this.repository.append(tx, data);
  }

  page(query: { page: number; pageSize: number }) {
    return this.repository.page(query);
  }

  timeline(entity: string, entityId: string) {
    return this.repository.timeline(entity, entityId);
  }
}

export { AuditRepository };
