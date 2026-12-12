import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

export const sessionUserSelect = {
  id: true, name: true, role: true, status: true, email: true, phone: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class AuthRepository {
  constructor(private readonly database: Database) {}

  withIdentifier<T>(identifier: string, run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${identifier}, 19707))`;
      return run(tx);
    });
  }

  findSignupIdentifier(signupHash: string) {
    return this.database.otpCode.findUnique({ where: { signupHash }, select: { identifier: true } });
  }

  findSession(tokenHash: string, now: Date) {
    return this.database.session.findUnique({
      where: { tokenHash, revokedAt: null, expiresAt: { gt: now }, user: { status: { not: 'locked' } } },
      select: { id: true, user: { select: sessionUserSelect } },
    });
  }

  revokeUser(tx: Prisma.TransactionClient, userId: string, now: Date) {
    return tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  }

  async cleanup() {
    const now = new Date();
    await this.database.$transaction([
      this.database.otpCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 86_400_000) },
        OR: [{ signupExpiresAt: null }, { signupExpiresAt: { lt: now } }] } }),
      this.database.session.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }] } }),
    ]);
  }

  revokeSession(id: string, now: Date) {
    return this.database.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  }
}
