import type { Prisma } from '@prisma/client';

/** Serialize workflow state changes and balance writes for one brand. */
export async function lockBrand(tx: Prisma.TransactionClient, brandId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${brandId}))`;
}

export async function nextCreditEntry(tx: Prisma.TransactionClient, brandId: string) {
  const last = await tx.creditLedger.findFirst({
    where: { accountId: brandId }, orderBy: { createdAt: 'desc' }, select: { balanceAfter: true, createdAt: true },
  });
  return {
    balance: last?.balanceAfter ?? 0,
    // PostgreSQL's default timestamp is the transaction start, which can predate acquiring the lock.
    createdAt: new Date(Math.max(Date.now(), last ? last.createdAt.getTime() + 1 : 0)),
  };
}
