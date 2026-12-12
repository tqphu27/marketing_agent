import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { creatorProfileResponseSchema, verificationItemSchema, type CreatorInput } from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { IDENTITY_PROVIDER, type IdentityProvider } from '../../integrations/identity';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { CreatorsRepository, type CreatorRecord } from './creators.repository';

@Injectable()
export class CreatorsService {
  constructor(
    private readonly repository: CreatorsRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(IDENTITY_PROVIDER) private readonly identity: IdentityProvider,
  ) {}

  create(tx: Prisma.TransactionClient, userId: string) {
    return this.repository.create(tx, userId);
  }

  async requireProfile(userId: string, tx?: Prisma.TransactionClient) {
    const row = await this.repository.profile(userId, tx);
    if (!row) throw notFound('Không tìm thấy hồ sơ người sáng tạo.');
    return row;
  }

  async userIdForCreator(id: string, tx?: Prisma.TransactionClient) {
    const row = await this.repository.byId(id, tx);
    if (!row) throw notFound();
    return row.userId;
  }

  async profile(userId: string) {
    return this.response(await this.requireProfile(userId));
  }

  async update(userId: string, input: CreatorInput) {
    return this.repository.transaction(async (tx) => {
      const current = await this.requireProfile(userId, tx);
      const { meta } = await this.settings.get(tx);
      if (input.areaCode && !meta.areas.some((entry) => entry.id === input.areaCode)) {
        throw ruleViolation('UNKNOWN_AREA', 'Chọn lại khu vực hoạt động.');
      }
      for (const account of input.accounts) {
        const host = new URL(account.url).hostname.toLowerCase();
        const channel = meta.channels.find((entry) => entry.id === account.channel);
        if (!channel?.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
          throw ruleViolation('INVALID_CHANNEL_URL', 'Kiểm tra đường dẫn tài khoản theo đúng tên miền của kênh.');
        }
      }

      const payoutAccountMasked = input.payoutLastFour === undefined ? undefined :
        input.payoutLastFour ? `•••• ${input.payoutLastFour}` : null;
      if (!await this.repository.update(tx, current.id, input.version, {
        areaCode: input.areaCode, interests: input.interests, payoutAccountMasked,
      })) throw conflict();
      await this.repository.replaceSocial(tx, current.id, input.accounts);
      return this.response(await this.requireProfile(userId, tx));
    });
  }

  async submitVerification(userId: string, version: number) {
    return this.repository.transaction(async (tx) => {
      const row = await this.requireProfile(userId, tx);
      if (!row.areaCode || !row.socialAccounts.length) {
        throw ruleViolation('INCOMPLETE_PROFILE', 'Thêm khu vực và ít nhất một kênh trước khi gửi xác minh.');
      }
      const result = await this.identity.submit({ type: 'creator', id: row.id });
      return this.change(tx, row, version, result.status, userId);
    });
  }

  matching(tx: Prisma.TransactionClient, areaCode: string | null, channel: string) {
    return this.repository.matching(tx, areaCode, channel);
  }

  async updateStats(tx: Prisma.TransactionClient, id: string, stats: { onTimeRate: number; passRate: number; trusted: boolean }) {
    const row = await this.repository.byId(id, tx);
    if (!row) throw notFound();
    const tier = row.tier === 'new' && stats.trusted ? 'trusted' : row.tier;
    if (tier === row.tier && stats.onTimeRate === row.onTimeRate && stats.passRate === row.passRate) return row;
    if (!await this.repository.update(tx, id, row.version, { tier, onTimeRate: stats.onTimeRate, passRate: stats.passRate })) throw conflict();
    if (tier !== row.tier) await this.audit.record(tx, { entity: 'creator_tier', entityId: id, from: row.tier, to: tier, rule: 'task.approved' });
    return this.repository.byId(id, tx);
  }

  async assignTier(tx: Prisma.TransactionClient, userId: string, tier: CreatorRecord['tier'], actorId: string, reason: string) {
    const current = await this.requireProfile(userId, tx);
    if (current.tier === tier) return this.response(current);
    if (!await this.repository.update(tx, current.id, current.version, { tier })) throw conflict();
    await this.audit.record(tx, { entity: 'creator_tier', entityId: current.id, from: current.tier, to: tier, actorId, reason });
    return this.response(await this.requireProfile(userId, tx));
  }

  async pending() {
    return (await this.repository.pending()).map((row) => this.verification(row));
  }

  async decide(id: string, version: number, to: 'approved' | 'rejected', actorId: string, reason?: string) {
    return this.repository.transaction(async (tx) => {
      const row = await this.repository.byId(id, tx);
      if (!row) throw notFound();
      return this.change(tx, row, version, to, actorId, reason);
    });
  }

  private async change(
    tx: Prisma.TransactionClient, row: CreatorRecord, version: number, to: 'pending' | 'approved' | 'rejected',
    actorId: string, reason?: string,
  ) {
    const allowed = to === 'pending' ? ['draft', 'rejected'].includes(row.verificationStatus) : row.verificationStatus === 'pending';
    if (!allowed || !await this.repository.update(tx, row.id, version, { verificationStatus: to })) throw conflict();
    await this.audit.record(tx, {
      entity: 'creator_verification', entityId: row.id, from: row.verificationStatus, to, actorId, reason,
    });
    return this.verification({ ...row, verificationStatus: to, version: version + 1 });
  }

  private response(row: CreatorRecord) {
    return creatorProfileResponseSchema.parse({ ...row, channels: row.socialAccounts });
  }

  private verification(row: CreatorRecord) {
    return verificationItemSchema.parse({
      ...row, name: row.user.name, type: 'creator', simulated: true,
    });
  }
}
