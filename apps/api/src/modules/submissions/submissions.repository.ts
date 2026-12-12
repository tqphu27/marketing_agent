import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

const include = { review: true } satisfies Prisma.SubmissionInclude;
export type SubmissionRecord = Prisma.SubmissionGetPayload<{ include: typeof include }>;

@Injectable()
export class SubmissionsRepository {
  constructor(private readonly database: Database) {}

  create(tx: Prisma.TransactionClient, data: Prisma.SubmissionUncheckedCreateInput) {
    return tx.submission.create({ data, include });
  }

  get(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.submission.findUnique({ where: { id }, include });
  }

  listTask(taskId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.submission.findMany({
      where: { taskId }, orderBy: [{ type: 'asc' }, { round: 'desc' }], include,
    });
  }

  listCampaign(campaignId: string) {
    return this.database.submission.findMany({
      where: { task: { workPackage: { campaignId } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include, take: 100,
    });
  }

  review(tx: Prisma.TransactionClient, data: Prisma.ReviewUncheckedCreateInput) {
    return tx.review.create({ data });
  }

  queue(brandId?: string, before?: Date) {
    return this.database.submission.findMany({
      where: {
        type: 'draft', review: null, createdAt: before ? { lte: before } : undefined,
        task: { status: 'in_review', workPackage: { campaign: { brandId } } },
      },
      include: {
        ...include,
        task: { include: { creator: { include: { user: { select: { name: true } } } }, workPackage: { include: { campaign: true } } } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100,
    });
  }
}
