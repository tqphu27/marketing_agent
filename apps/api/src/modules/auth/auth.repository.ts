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
      select: { id: true, totpAt: true, user: { select: { ...sessionUserSelect, totp: { select: { confirmedAt: true } } } } },
    });
  }

  revokeUser(tx: Prisma.TransactionClient, userId: string, now: Date) {
    return tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  }

  hasTotp(tx: Prisma.TransactionClient, userId: string) {
    return tx.userTotp.count({ where: { userId, confirmedAt: { not: null } } }).then((count) => count > 0);
  }

  deleteOtp(id: string) {
    return this.database.otpCode.deleteMany({ where: { id } });
  }

  async cleanup() {
    const now = new Date();
    await this.database.$transaction([
      this.database.otpCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 86_400_000) },
        OR: [{ signupExpiresAt: null }, { signupExpiresAt: { lt: now } }] } }),
      this.database.session.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }] } }),
      this.database.rateLimit.deleteMany({ where: { resetAt: { lt: now } } }),
    ]);
  }

  revokeSession(id: string, now: Date) {
    return this.database.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  }
}
