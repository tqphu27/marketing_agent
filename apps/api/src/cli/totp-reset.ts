import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

/** For a staff member who lost both the phone and the recovery codes: they set the app up again at the next sign-in. */
async function main() {
  const email = z.email().toLowerCase().parse(process.argv[2]);
  const database = new PrismaClient();
  try {
    await database.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email }, select: { id: true, totp: { select: { userId: true } } } });
      if (!user?.totp) throw new Error('Tài khoản này chưa bật xác thực hai bước.');
      await tx.userTotp.delete({ where: { userId: user.id } });
      await tx.totpRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditEvent.create({ data: { entity: 'user_totp', entityId: user.id, to: 'reset', reason: 'Đặt lại bằng lệnh trên máy chủ' } });
    });
    console.log('Đã xoá xác thực hai bước và đăng xuất mọi phiên của tài khoản.');
  } finally {
    await database.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof z.ZodError ? 'Cách dùng: npm run auth:totp-reset -w @campaign/api -- email' : error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
