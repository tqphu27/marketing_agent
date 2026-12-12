import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CampaignListQuery } from '@campaign/shared';
import { Database } from '../../core/database';

const detail = { packages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, brand: true } satisfies Prisma.CampaignInclude;
export type CampaignRecord = Prisma.CampaignGetPayload<{ include: typeof detail }>;

@Injectable()
export class CampaignsRepository {
  constructor(private readonly database: Database) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(run);
  }

  async lock(tx: Prisma.TransactionClient, id: string, brandId?: string) {
    const scope = brandId ? Prisma.sql`AND brand_id = ${brandId}::uuid` : Prisma.empty;
    await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${id}::uuid ${scope} FOR UPDATE`;
  }

  package(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.workPackage.findUnique({ where: { id }, include: { campaign: { include: detail } } });
  }

  async lockPackage(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM work_packages WHERE id = ${id}::uuid FOR UPDATE`;
  }

  get(id: string, brandId?: string, tx: Prisma.TransactionClient = this.database) {
    return tx.campaign.findUnique({ where: { id, brandId }, include: detail });
  }

  progressCandidates() {
    return this.database.campaign.findMany({
      where: { status: { in: ['recruiting', 'running', 'reconciling'] } },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  }

  async list(query: CampaignListQuery, brandId?: string) {
    const where = { brandId, status: query.status };
    const orderBy = {
      newest: { createdAt: 'desc' },
      oldest: { createdAt: 'asc' },
      name: { name: 'asc' },
    } as const;
    const [data, total] = await this.database.$transaction([
      this.database.campaign.findMany({
        where, include: detail, orderBy: [orderBy[query.sort], { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
      this.database.campaign.count({ where }),
    ], { isolationLevel: 'RepeatableRead' });
    return { data, meta: { total, page: query.page, pageSize: query.pageSize } };
  }

  create(tx: Prisma.TransactionClient, data: Prisma.CampaignUncheckedCreateInput) {
    return tx.campaign.create({ data, include: detail });
  }

  async update(tx: Prisma.TransactionClient, id: string, version: number, data: Prisma.CampaignUncheckedUpdateManyInput) {
    const result = await tx.campaign.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
    return result.count === 1;
  }

  async replacePackages(tx: Prisma.TransactionClient, campaignId: string, packages: Omit<Prisma.WorkPackageCreateManyInput, 'campaignId'>[]) {
    await tx.workPackage.deleteMany({ where: { campaignId } });
    if (packages.length) await tx.workPackage.createMany({ data: packages.map((work) => ({ ...work, campaignId })) });
  }
}
