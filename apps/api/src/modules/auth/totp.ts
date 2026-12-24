import { Body, Controller, Get, HttpCode, Inject, Injectable, Post, Req, Res } from '@nestjs/common';
import {
  APP_NAME, meResponseSchema, staffRoles, totpCodeSchema, totpRecoveryCodesSchema, totpSetupResponseSchema, totpSetupSchema, totpStatusSchema,
  type SessionUser,
} from '@campaign/shared';
import type { Prisma, UserTotp } from '@prisma/client';
import type { Response } from 'express';
import { createHmac } from 'node:crypto';
import type { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Seal } from '../../core/seal';
import { AuditService } from '../audit/audit.service';
import { BeforeTotp, Roles, SESSION_COOKIE } from './access.guard';
import { sessionCookieOptions } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';
import { RateLimiter, tooMany } from './rate-limit';
import { matchTotp, newRecoveryCode, newTotpSecret } from './totp-code';

type Tx = Prisma.TransactionClient;
type Session = AuthenticatedRequest['session'];
const RECOVERY_CODES = 10;
const DAY = 86_400;
const wrongCode = () => new ApiError(400, 'INVALID_TOTP', 'Mã không đúng hoặc đã dùng. Bạn thử mã mới trong ứng dụng.');

/** The second factor of staff accounts: an authenticator app, and recovery codes for a lost phone. */
@Injectable()
export class TotpService {
  private readonly seal: Seal;

  constructor(
    private readonly database: Database,
    private readonly repository: AuthRepository,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
    @Inject(CONFIG) private readonly config: Config,
  ) {
    this.seal = new Seal(config.KEY_ENCRYPTION_SECRET);
  }

  async status(userId: string) {
    const [row, recoveryCodesLeft] = await Promise.all([
      this.database.userTotp.findUnique({ where: { userId } }),
      this.database.totpRecoveryCode.count({ where: { userId, usedAt: null } }),
    ]);
    return totpStatusSchema.parse({ enabled: Boolean(row?.confirmedAt), required: this.config.STAFF_TOTP_REQUIRED, ready: this.seal.ready, recoveryCodesLeft });
  }

  /** A new secret to scan. The app in use keeps working until the new one is confirmed. */
  async setup(session: Session, code: string | undefined) {
    if (!this.seal.ready) throw new ApiError(503, 'TOTP_UNAVAILABLE', 'Máy chủ chưa có KEY_ENCRYPTION_SECRET nên chưa bật được xác thực hai bước.');
    const { user } = session;
    return this.guarded(user, async (tx, row) => {
      if (row?.confirmedAt) await this.prove(tx, session, row, code);
      const secret = newTotpSecret();
      const pendingSecret = this.seal.close(this.owner(user.id), secret);
      await tx.userTotp.upsert({ where: { userId: user.id }, create: { userId: user.id, pendingSecret }, update: { pendingSecret } });
      const label = encodeURIComponent(`${APP_NAME}:${user.email ?? user.name}`);
      return totpSetupResponseSchema.parse({ secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(APP_NAME)}` });
    });
  }

  /** The first code from the new app turns it on, and hands out new recovery codes, shown this one time. */
  async confirm(session: Session, code: string) {
    const { user } = session;
    return this.guarded(user, async (tx, row) => {
      if (row?.confirmedAt && !session.totpPassed) throw wrongCode();
      const secret = row?.pendingSecret ? this.seal.open(this.owner(user.id), row.pendingSecret) : null;
      if (!secret) throw ruleViolation('TOTP_NOT_STARTED', 'Bạn quét mã QR trước đã.');
      const step = matchTotp(secret, code, 0);
      if (step === null) throw wrongCode();
      await tx.userTotp.update({ where: { userId: user.id }, data: { secret: row!.pendingSecret, pendingSecret: null, confirmedAt: new Date(), lastStep: step } });
      const recoveryCodes = await this.newRecoveryCodes(tx, user.id);
      await this.record(tx, user.id, row?.confirmedAt ? 'replaced' : 'enabled');
      return { recoveryCodes, session: await this.auth.upgradeSession(tx, session.id, user) };
    });
  }

  async verify(session: Session, code: string) {
    return this.guarded(session.user, async (tx, row) => {
      if (!row?.confirmedAt) throw wrongCode();
      await this.accept(tx, session.user.id, row, code);
      return this.auth.upgradeSession(tx, session.id, session.user);
    });
  }

  async disable(session: Session, code: string) {
    if (this.config.STAFF_TOTP_REQUIRED) throw ruleViolation('TOTP_MANDATORY', 'Tài khoản nội bộ bắt buộc dùng xác thực hai bước.');
    return this.guarded(session.user, async (tx, row) => {
      await this.prove(tx, session, row, code);
      await tx.userTotp.delete({ where: { userId: session.user.id } });
      await tx.totpRecoveryCode.deleteMany({ where: { userId: session.user.id } });
      await this.record(tx, session.user.id, 'disabled');
    });
  }

  async renewRecoveryCodes(session: Session, code: string) {
    return this.guarded(session.user, async (tx, row) => {
      await this.prove(tx, session, row, code);
      await this.record(tx, session.user.id, 'recovery_codes_renewed');
      return totpRecoveryCodesSchema.parse({ recoveryCodes: await this.newRecoveryCodes(tx, session.user.id) });
    });
  }

  /** One attempt at a time per account, and a limited number of them whatever the general rate limit says. */
  private async guarded<T>(user: SessionUser, run: (tx: Tx, row: UserTotp | null) => Promise<T>) {
    const [short, long] = [`totp|user:${user.id}`, `totp-day|user:${user.id}`];
    const wait = await this.limiter.take(short, 10, 900) || await this.limiter.take(long, 60, DAY);
    if (wait) throw tooMany(wait);
    const result = await this.repository.withIdentifier(`totp:${user.id}`, async (tx) => run(tx, await tx.userTotp.findUnique({ where: { userId: user.id } })));
    await this.limiter.clear(short);
    return result;
  }

  /** For changes to the second factor itself: this session has passed it, and the person has it at hand now. */
  private async prove(tx: Tx, session: Session, row: UserTotp | null, code: string | undefined) {
    if (!row?.confirmedAt) throw ruleViolation('TOTP_OFF', 'Tài khoản chưa bật xác thực hai bước.');
    if (!session.totpPassed || !code) throw wrongCode();
    await this.accept(tx, session.user.id, row, code);
  }

  /** Uses up a code from the app, or a recovery code. */
  private async accept(tx: Tx, userId: string, row: UserTotp, code: string) {
    if (code.length === 6) {
      const secret = row.secret ? this.seal.open(this.owner(userId), row.secret) : null;
      const step = secret ? matchTotp(secret, code, row.lastStep) : null;
      if (step === null) throw wrongCode();
      await tx.userTotp.update({ where: { userId }, data: { lastStep: step } });
      return;
    }
    const { count } = await tx.totpRecoveryCode.updateMany({ where: { userId, codeHash: this.hash(userId, code), usedAt: null }, data: { usedAt: new Date() } });
    if (!count) throw wrongCode();
    await this.record(tx, userId, 'recovery_code_used');
  }

  private async newRecoveryCodes(tx: Tx, userId: string) {
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await tx.totpRecoveryCode.deleteMany({ where: { userId } });
    await tx.totpRecoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: this.hash(userId, code) })) });
    return codes.map((code) => code.match(/.{4}/g)!.join('-'));
  }

  private record(tx: Tx, userId: string, to: string) {
    return this.audit.record(tx, { entity: 'user_totp', entityId: userId, to, actorId: userId });
  }

  private owner(userId: string) {
    return `totp:${userId}`;
  }

  private hash(userId: string, code: string) {
    return createHmac('sha256', this.config.SESSION_SECRET).update(`recovery:${userId}:${code}`).digest('hex');
  }
}

const codeBody = new ZodBody(totpCodeSchema);
type CodeBody = z.infer<typeof totpCodeSchema>;

@Roles(...staffRoles)
@Controller('auth/totp')
export class TotpController {
  constructor(private readonly totp: TotpService, @Inject(CONFIG) private readonly config: Config) {}

  @BeforeTotp()
  @Get()
  status(@Req() request: AuthenticatedRequest) {
    return this.totp.status(request.session.user.id);
  }

  @BeforeTotp()
  @Post('setup')
  @HttpCode(200)
  setup(@Body(new ZodBody(totpSetupSchema)) body: z.infer<typeof totpSetupSchema>, @Req() request: AuthenticatedRequest) {
    return this.totp.setup(request.session, body.code);
  }

  @BeforeTotp()
  @Post('confirm')
  @HttpCode(200)
  async confirm(@Body(codeBody) body: CodeBody, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const { recoveryCodes, session } = await this.totp.confirm(request.session, body.code);
    this.signIn(response, session);
    return totpRecoveryCodesSchema.parse({ recoveryCodes });
  }

  @BeforeTotp()
  @Post('verify')
  @HttpCode(200)
  async verify(@Body(codeBody) body: CodeBody, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const session = await this.totp.verify(request.session, body.code);
    this.signIn(response, session);
    return meResponseSchema.parse({ user: session.user });
  }

  @Post('disable')
  @HttpCode(200)
  async disable(@Body(codeBody) body: CodeBody, @Req() request: AuthenticatedRequest) {
    await this.totp.disable(request.session, body.code);
    return this.totp.status(request.session.user.id);
  }

  @Post('recovery-codes')
  @HttpCode(200)
  recoveryCodes(@Body(codeBody) body: CodeBody, @Req() request: AuthenticatedRequest) {
    return this.totp.renewRecoveryCodes(request.session, body.code);
  }

  private signIn(response: Response, session: { token: string; expiresAt: Date }) {
    response.cookie(SESSION_COOKIE, session.token, { ...sessionCookieOptions(this.config), expires: session.expiresAt });
  }
}
