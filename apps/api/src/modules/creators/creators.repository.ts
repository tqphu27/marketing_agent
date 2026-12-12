import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

const detail = { socialAccounts: { orderBy: { channel: 'asc' } }, user: { select: { name: true } } } satisfies Prisma.CreatorProfileInclude;
export type CreatorRecord = Prisma.CreatorProfileGetPayload<{ include: typeof detail }>;

@Injectable()
export class CreatorsRepository {
  constructor(private readonly database: Database) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(run);
  }

  profile(userId: string, tx: Prisma.TransactionClient = this.database) {
    return tx.creatorProfile.findUnique({ where: { userId }, include: detail });
  }

  create(tx: Prisma.TransactionClient, userId: string) {
    return tx.creatorProfile.create({ data: { userId } });
  }

  byId(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.creatorProfile.findUnique({ where: { id }, include: detail });
  }

  matching(tx: Prisma.TransactionClient, areaCode: string | null, channel: string) {
    return tx.creatorProfile.findMany({
      where: {
        areaCode: areaCode ?? undefined, verificationStatus: 'approved',
        user: { status: { in: ['active', 'warned'] } },
        socialAccounts: { some: { channel } },
      },
      include: detail,
    });
  }

  pending() {
    return this.database.creatorProfile.findMany({
      where: { verificationStatus: 'pending' }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      include: detail, take: 100,
    });
  }

  async update(tx: Prisma.TransactionClient, id: string, version: number, data: Prisma.CreatorProfileUncheckedUpdateManyInput) {
    const updated = await tx.creatorProfile.updateMany({
      where: { id, version }, data: { ...data, version: { increment: 1 } },
    });
    return updated.count === 1;
  }

  async replaceSocial(tx: Prisma.TransactionClient, creatorId: string, socials: Omit<Prisma.SocialAccountCreateManyInput, 'creatorId'>[]) {
    await tx.socialAccount.deleteMany({ where: { creatorId } });
    if (socials.length) await tx.socialAccount.createMany({ data: socials.map((account) => ({ creatorId, ...account })) });
  }
}
