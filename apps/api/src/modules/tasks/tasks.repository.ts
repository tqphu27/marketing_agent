import { Injectable } from '@nestjs/common';
import { Prisma, type TaskStatus } from '@prisma/client';
import type { TaskListQuery } from '@campaign/shared';
import { Database } from '../../core/database';
import { activeStates, slotStates } from './tasks.machine';

@Injectable()
export class TasksRepository {
  constructor(private readonly database: Database) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(run);
  }

  get(id: string, creatorId?: string, tx: Prisma.TransactionClient = this.database) {
    return tx.task.findUnique({ where: { id, creatorId } });
  }

  async lockCreator(tx: Prisma.TransactionClient, creatorId: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${creatorId}, 26031))`;
  }

  async list(creatorId: string, query: TaskListQuery, invitationsOnly: boolean) {
    const where: Prisma.TaskWhereInput = {
      creatorId,
      status: invitationsOnly ? { in: ['invited', 'waitlisted'] } : query.status ?? { notIn: ['invited', 'declined', 'expired'] },
      workPackage: {
        channel: query.channel,
        fee: query.minFee === undefined ? undefined : { gte: BigInt(query.minFee) },
        campaign: { areaCode: query.areaCode },
      },
    };
    const [data, total] = await this.database.$transaction([
      this.database.task.findMany({
        where, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
      this.database.task.count({ where }),
    ], { isolationLevel: 'RepeatableRead' });
    return { data, meta: { total, page: query.page, pageSize: query.pageSize } };
  }

  forPackages(packageIds: string[], tx: Prisma.TransactionClient = this.database) {
    return tx.task.findMany({ where: { packageId: { in: packageIds } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  forCreator(creatorId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.task.findMany({ where: { creatorId }, select: { status: true, postedAt: true, dueAt: true } });
  }

  byStatus(status: TaskStatus) {
    return this.database.task.findMany({ where: { status }, orderBy: { dueAt: 'asc' }, take: 100 });
  }

  activeCount(tx: Prisma.TransactionClient, creatorId: string) {
    return tx.task.count({ where: { creatorId, status: { in: activeStates } } });
  }

  heldCount(packageId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.task.count({ where: { packageId, status: { in: slotStates } } });
  }

  invitedCount(tx: Prisma.TransactionClient, packageId: string, now: Date) {
    return tx.task.count({ where: { packageId, status: 'invited', inviteExpiresAt: { gt: now } } });
  }

  priorInvites(tx: Prisma.TransactionClient, packageIds: string[]) {
    return tx.task.findMany({
      where: { packageId: { in: packageIds } },
      select: { creatorId: true },
      distinct: ['creatorId'],
    });
  }

  lastInvited(tx: Prisma.TransactionClient, creatorIds: string[]) {
    return tx.task.groupBy({
      by: ['creatorId'],
      where: { creatorId: { in: creatorIds } },
      _max: { createdAt: true },
    });
  }

  waitlisted(tx: Prisma.TransactionClient, packageId: string) {
    return tx.task.findMany({
      where: { packageId, status: 'waitlisted' },
      orderBy: [{ waitlistedAt: 'asc' }, { id: 'asc' }],
    });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.TaskUncheckedCreateInput) {
    return tx.task.create({ data });
  }

  async update(
    tx: Prisma.TransactionClient, id: string, version: number, status: TaskStatus,
    data: Prisma.TaskUncheckedUpdateManyInput,
  ) {
    const updated = await tx.task.updateMany({
      where: { id, version, status }, data: { ...data, version: { increment: 1 } },
    });
    return updated.count === 1;
  }
}
