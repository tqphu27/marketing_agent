import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

@Injectable()
export class MetricsRepository {
  constructor(private readonly database: Database) {}

  byTask(taskId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.metricSnapshot.findMany({ where: { taskId }, orderBy: { checkpointHours: 'asc' } });
  }

  latest(taskIds: string[]) {
    return this.database.metricSnapshot.findMany({
      where: { taskId: { in: taskIds } },
      orderBy: [{ checkpointHours: 'desc' }, { capturedAt: 'desc' }],
      distinct: ['taskId'],
    });
  }

  async peerViews(tx: Prisma.TransactionClient, packageId: string, taskId: string, checkpointHours: number) {
    const peers = await tx.metricSnapshot.findMany({
      where: { checkpointHours, taskId: { not: taskId }, task: { packageId } },
      orderBy: { views: 'asc' }, select: { views: true },
    });
    return peers.map(({ views }) => views);
  }

  create(tx: Prisma.TransactionClient, data: Prisma.MetricSnapshotUncheckedCreateInput) {
    return tx.metricSnapshot.create({ data });
  }

  openFlags(tx: Prisma.TransactionClient, taskId: string) {
    return tx.anomalyFlag.count({ where: { taskId, status: 'open' } });
  }

  flag(tx: Prisma.TransactionClient, taskId: string, rule: string) {
    return tx.anomalyFlag.create({ data: { taskId, rule } });
  }

  flags() {
    return this.database.anomalyFlag.findMany({
      where: { status: 'open' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100,
    });
  }

  getFlag(tx: Prisma.TransactionClient, id: string) {
    return tx.anomalyFlag.findUnique({ where: { id } });
  }

  async resolve(tx: Prisma.TransactionClient, id: string, version: number, actorId: string, note: string) {
    const result = await tx.anomalyFlag.updateMany({
      where: { id, status: 'open', version },
      data: { status: 'resolved', version: { increment: 1 }, resolvedBy: actorId, note },
    });
    return result.count === 1;
  }
}
