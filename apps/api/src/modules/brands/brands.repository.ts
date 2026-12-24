import { Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Database } from '../../core/database';
import { nextCreditEntry } from '../assistant/credit-balance';

export type BrandSwitchName = 'approve' | 'plan';

@Injectable()
export class BrandsRepository {
  constructor(private readonly database: Database) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(run);
  }

  async lockMemberEmail(tx: Prisma.TransactionClient, email: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${email}, 19707))`;
  }

  profile(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.brand.findUnique({ where: { id } });
  }

  pending() {
    return this.database.brand.findMany({
      where: { verificationStatus: 'pending' },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  }

  async update(tx: Prisma.TransactionClient, id: string, version: number, data: Prisma.BrandUncheckedUpdateManyInput) {
    const updated = await tx.brand.updateMany({
      where: { id, version }, data: { ...data, version: { increment: 1 } },
    });
    return updated.count === 1;
  }

  branches(brandId: string) {
    return this.database.branch.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  addBranch(brandId: string, data: Omit<Prisma.BranchUncheckedCreateInput, 'brandId'>) {
    return this.database.branch.create({ data: { brandId, ...data } });
  }

  editBranch(id: string, brandId: string, data: Prisma.BranchUncheckedUpdateInput) {
    return this.database.branch.update({ where: { id, brandId }, data });
  }

  removeBranch(id: string, brandId: string) {
    return this.database.branch.deleteMany({ where: { id, brandId } });
  }

  memberIds(brandId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.brandMember.findMany({ where: { brandId }, select: { userId: true } });
  }

  members(brandId: string) {
    return this.database.brandMember.findMany({
      where: { brandId }, include: { user: { select: { name: true, email: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  addMember(tx: Prisma.TransactionClient, brandId: string, userId: string) {
    return tx.brandMember.create({ data: { brandId, userId, role: 'brand_member' } });
  }

  removeMember(brandId: string, id: string) {
    return this.database.brandMember.deleteMany({ where: { brandId, id, role: 'brand_member' } });
  }

  memberships(userId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.brandMember.findMany({
      where: { userId },
      include: { brand: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  membership(userId: string, brandId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.brandMember.findUnique({ where: { brandId_userId: { brandId, userId } }, select: { role: true } });
  }

  async switchSince(id: string, name: BrandSwitchName, tx: Prisma.TransactionClient = this.database) {
    const brand = await tx.brand.findUniqueOrThrow({ where: { id }, select: { autoApprovePlansAt: true, autoPlanWeeksAt: true } });
    return name === 'approve' ? brand.autoApprovePlansAt : brand.autoPlanWeeksAt;
  }

  /** On for `userId`, off for null. False when the switch already stood that way. */
  async setSwitch(tx: Prisma.TransactionClient, id: string, name: BrandSwitchName, userId: string | null) {
    const was = userId ? null : { not: null };
    const at = userId ? new Date() : null;
    const { count } = name === 'approve'
      ? await tx.brand.updateMany({ where: { id, autoApprovePlansAt: was }, data: { autoApprovePlansAt: at, autoApprovePlansById: userId } })
      : await tx.brand.updateMany({ where: { id, autoPlanWeeksAt: was }, data: { autoPlanWeeksAt: at, autoPlanWeeksById: userId } });
    return count > 0;
  }

  /** Pending, unexpired cards per brand, for the brand switcher. */
  async pendingCounts(brandIds: string[]) {
    if (!brandIds.length) return new Map<string, number>();
    const rows = await this.database.actionCard.groupBy({
      by: ['brandId'], where: { brandId: { in: brandIds }, state: 'pending', expiresAt: { gt: new Date() } }, _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.brandId, row._count._all]));
  }

  /** One membership with its brand, same shape as a row of memberships(). */
  membershipWithBrand(userId: string, brandId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.brandMember.findUnique({ where: { brandId_userId: { brandId, userId } }, include: { brand: true } });
  }

  exists(brandId: string) {
    return this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } });
  }

  branch(id: string, brandId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.branch.findUnique({ where: { id, brandId } });
  }

  /** One brand creation at a time per account, so two sent at once cannot both count as the first. */
  async lockOwner(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${userId}, 19708))`;
  }

  ownsBrand(tx: Prisma.TransactionClient, userId: string) {
    return tx.brandMember.count({ where: { userId, role: 'brand_owner' } });
  }

  /** What a new brand starts with. Callers hold the brand lock. */
  async giveTrial(tx: Prisma.TransactionClient, brandId: string, microUsd: number, credits: number) {
    if (microUsd) await tx.brandModelGrant.create({ data: { id: randomUUID(), brandId, microUsd } });
    if (!credits) return;
    const { balance, createdAt } = await nextCreditEntry(tx, brandId);
    await tx.creditLedger.create({ data: { accountId: brandId, type: 'topup', credits, balanceAfter: balance + credits, createdAt, note: 'Credit dùng thử' } });
  }

  createForOwner(tx: Prisma.TransactionClient, userId: string, data: { name: string; industry: string; channelType: string }) {
    return tx.brand.create({ data: { ...data, members: { create: { userId, role: 'brand_owner' } } } });
  }
}
