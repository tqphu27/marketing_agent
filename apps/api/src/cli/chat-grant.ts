import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { lockBrand } from '../modules/assistant/credit-balance';

async function main() {
  const [brand, admin, grant, amount, ...reasonWords] = process.argv.slice(2);
  const input = z.object({
    brandId: z.uuid(), adminId: z.uuid(), grantId: z.uuid(), microUsd: z.int().positive().max(2_147_483_647),
    reason: z.string().trim().min(5).max(500),
  }).parse({ brandId: brand, adminId: admin, grantId: grant, microUsd: Number(amount), reason: reasonWords.join(' ') });
  const database = new PrismaClient();
  try {
    const added = await database.$transaction(async (tx) => {
      const actor = await tx.user.findUnique({ where: { id: input.adminId }, select: { role: true, status: true } });
      if (actor?.role !== 'admin' || actor.status !== 'active') throw new Error('Cần mã của một tài khoản admin đang hoạt động.');
      await lockBrand(tx, input.brandId);
      const existing = await tx.brandModelGrant.findUnique({ where: { id: input.grantId } });
      if (existing) {
        if (existing.brandId !== input.brandId || existing.microUsd !== input.microUsd) throw new Error('Mã cấp hạn mức đã dùng cho dữ liệu khác.');
        return false;
      }
      await tx.brandModelGrant.create({ data: { id: input.grantId, brandId: input.brandId, microUsd: input.microUsd } });
      await tx.auditEvent.create({ data: {
        entity: 'brand', entityId: input.brandId, actorId: input.adminId,
        to: 'model_allowance_granted', reason: `${input.microUsd} micro-USD · ${input.reason}`,
      } });
      return true;
    });
    console.log(added ? 'Đã cấp hạn mức cho thương hiệu.' : 'Lần cấp này đã được ghi trước đó.');
  } finally {
    await database.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
