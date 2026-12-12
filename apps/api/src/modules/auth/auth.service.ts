import { Inject, Injectable } from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SessionUser, signupSchema } from '@campaign/shared';
import type { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { ApiError } from '../../core/http';
import { OTP_SENDER, type OtpSender } from '../../integrations/otp';
import { BrandsService } from '../brands/brands.service';
import { CreatorsService } from '../creators/creators.service';
import { UsersService } from '../users/users.module';
import { AuthRepository } from './auth.repository';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly repository: AuthRepository,
    private readonly users: UsersService,
    private readonly brands: BrandsService,
    private readonly creators: CreatorsService,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(OTP_SENDER) private readonly otpSender: OtpSender,
  ) {}

  async requestOtp(identifier: string, requestId: string) {
    const code = this.config.DEV_OTP_CODE;
    const expiresAt = await this.repository.withIdentifier(identifier, async (tx) => {
      const now = new Date();
      const recent = await tx.otpCode.count({
        where: {
          identifier,
          createdAt: { gte: new Date(now.getTime() - this.config.OTP_REQUEST_WINDOW_MINUTES * MINUTE_MS) },
        },
      });
      if (recent >= this.config.OTP_MAX_REQUESTS) {
        throw new ApiError(429, 'OTP_RATE_LIMIT', 'Bạn đã yêu cầu quá nhiều mã. Hãy thử lại sau.');
      }

      const expiresAt = new Date(now.getTime() + this.config.OTP_TTL_MINUTES * MINUTE_MS);
      await tx.otpCode.updateMany({
        where: { identifier, usedAt: null },
        data: { usedAt: now },
      });
      await tx.otpCode.create({
        data: { identifier, expiresAt, codeHash: this.hash('otp', `${identifier}:${code}`) },
      });
      return expiresAt;
    });

    await this.otpSender.send({ identifier, code, requestId });
    return { simulated: true as const, expiresAt: expiresAt.toISOString() };
  }

  async verifyOtp(identifier: string, code: string) {
    const outcome = await this.repository.withIdentifier(identifier, async (tx) => {
      const now = new Date();
      const otp = await tx.otpCode.findFirst({
        where: { identifier, usedAt: null, expiresAt: { gt: now } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!otp) return { kind: 'invalid' as const };
      if (otp.attempts >= this.config.OTP_MAX_ATTEMPTS) return { kind: 'exhausted' as const };

      if (!timingSafeEqual(Buffer.from(otp.codeHash, 'hex'), Buffer.from(this.hash('otp', `${identifier}:${code}`), 'hex'))) {
        const attempts = otp.attempts + 1;
        await tx.otpCode.update({ where: { id: otp.id }, data: { attempts } });
        return { kind: attempts >= this.config.OTP_MAX_ATTEMPTS ? 'exhausted' as const : 'invalid' as const };
      }

      const user = await this.users.findByIdentifier(identifier, tx);
      await tx.otpCode.update({ where: { id: otp.id }, data: { usedAt: now } });
      if (user?.status === 'locked') return { kind: 'locked' as const };
      if (user) return { kind: 'signed_in' as const, session: await this.createSession(tx, user, now) };

      const signupToken = randomBytes(32).toString('base64url');
      await tx.otpCode.update({
        where: { id: otp.id },
        data: {
          signupHash: this.hash('signup', signupToken),
          signupExpiresAt: new Date(now.getTime() + this.config.OTP_TTL_MINUTES * MINUTE_MS),
        },
      });
      return { kind: 'signup_required' as const, signupToken };
    });

    switch (outcome.kind) {
      case 'invalid':
        throw new ApiError(401, 'INVALID_OTP', 'Mã xác nhận sai hoặc đã hết hạn.');
      case 'exhausted':
        throw new ApiError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Bạn đã thử quá nhiều lần. Hãy yêu cầu mã mới.');
      case 'locked':
        throw new ApiError(403, 'ACCOUNT_LOCKED', 'Tài khoản này đã bị khóa.');
      default:
        return outcome;
    }
  }

  async signup(input: z.infer<typeof signupSchema>) {
    const signupHash = this.hash('signup', input.signupToken);
    const challenge = await this.repository.findSignupIdentifier(signupHash);
    if (!challenge) throw this.invalidSignup();

    return this.repository.withIdentifier(challenge.identifier, async (tx) => {
      const now = new Date();
      const otp = await tx.otpCode.findUnique({
        where: { signupHash, signupExpiresAt: { gt: now } },
      });
      if (!otp) throw this.invalidSignup();
      if (await this.users.findByIdentifier(otp.identifier, tx)) {
        throw new ApiError(409, 'ACCOUNT_EXISTS', 'Tài khoản đã tồn tại. Hãy đăng nhập.');
      }

      const user = await this.users.create({
        name: input.name, role: input.role,
        email: otp.identifier.includes('@') ? otp.identifier : null,
        phone: otp.identifier.includes('@') ? null : otp.identifier,
      }, tx);
      if (input.role === 'creator') await this.creators.create(tx, user.id);
      else await this.brands.createForOwner(tx, user.id, input.brandName ?? input.name);
      await tx.otpCode.update({ where: { id: otp.id }, data: { signupHash: null, signupExpiresAt: null } });
      return this.createSession(tx, user, now);
    });
  }

  async findSession(token: string | undefined) {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return this.repository.findSession(this.hash('session', token), new Date());
  }

  async logout(id: string) {
    await this.repository.revokeSession(id, new Date());
  }

  revokeUser(tx: Prisma.TransactionClient, userId: string) {
    return this.repository.revokeUser(tx, userId, new Date());
  }

  cleanup() {
    return this.repository.cleanup();
  }

  private invalidSignup() {
    return new ApiError(401, 'INVALID_SIGNUP_TOKEN', 'Vui lòng xác nhận lại mã trước khi đăng ký.');
  }

  private async createSession(tx: Prisma.TransactionClient, user: SessionUser, now: Date) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + this.config.SESSION_TTL_DAYS * DAY_MS);
    await tx.session.create({ data: { userId: user.id, tokenHash: this.hash('session', token), expiresAt } });
    return { user, token, expiresAt };
  }

  private hash(purpose: string, value: string) {
    return createHmac('sha256', this.config.SESSION_SECRET).update(`${purpose}:${value}`).digest('hex');
  }
}
