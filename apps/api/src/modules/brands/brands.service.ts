import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Brand } from '@prisma/client';
import {
  brandSwitchSchema, type BrandSwitchInput, brandMemberSchema, brandResponseSchema, myBrandSchema, type SessionUser, branchResponseSchema, verificationItemSchema, type BrandInput, type BranchInput, type MyBrandCreate,
} from '@campaign/shared';
import { CONFIG, type Config } from '../../core/config';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { IDENTITY_PROVIDER, type IdentityProvider } from '../../integrations/identity';
import { lockBrand } from '../assistant/credit-balance';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.module';
import { BrandsRepository, type BrandSwitchName } from './brands.repository';
import { selectedBrandId } from './selected-brand';

@Injectable()
export class BrandsService {
  constructor(
    private readonly repository: BrandsRepository,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    @Inject(IDENTITY_PROVIDER) private readonly identity: IdentityProvider,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async requireMembership(userId: string, tx?: Prisma.TransactionClient) {
    const selected = selectedBrandId();
    if (selected) {
      const chosen = await this.repository.membershipWithBrand(userId, selected, tx);
      if (!chosen) throw notFound('Không tìm thấy thương hiệu này trong tài khoản của bạn.');
      return chosen;
    }
    const memberships = await this.repository.memberships(userId, tx);
    if (!memberships.length) throw new ApiError(403, 'NO_BRAND_MEMBERSHIP', 'Tài khoản chưa thuộc thương hiệu nào.');
    if (memberships.length > 1) throw new ApiError(400, 'BRAND_REQUIRED', 'Bạn có nhiều thương hiệu, hãy chọn thương hiệu đang làm việc.');
    return memberships[0];
  }

  /**
   * Who may do what on one brand: a member (brand_members) acts on it whatever their role in the whole system, so ops
   * and admin with a brand of their own use it like any owner. On a brand they do not belong to, ops and admin only
   * read; everyone else does not see it at all.
   */
  async access(user: Pick<SessionUser, 'id' | 'role'>, brandId: string, tx?: Prisma.TransactionClient) {
    const membership = await this.repository.membership(user.id, brandId, tx);
    if (membership) return { member: true as const, role: membership.role };
    if ((user.role === 'ops' || user.role === 'admin') && await this.repository.exists(brandId)) return { member: false as const, role: null };
    throw notFound();
  }

  /** Writes on a brand: members only. Staff reading another brand get 403, not a silent 404, since they can see it. */
  async requireMember(user: Pick<SessionUser, 'id' | 'role'>, brandId: string, tx?: Prisma.TransactionClient) {
    const access = await this.access(user, brandId, tx);
    if (!access.member) throw new ApiError(403, 'NOT_BRAND_MEMBER', 'Bạn chỉ xem được thương hiệu này, không thao tác thay họ.');
    return access;
  }

  /** Every brand the user belongs to, oldest first. */
  async mine(userId: string) {
    const rows = await this.repository.memberships(userId);
    const pending = await this.repository.pendingCounts(rows.map((row) => row.brandId));
    return rows.map((row) => myBrandSchema.parse({
      id: row.brand.id, name: row.brand.name, role: row.role, channelType: row.brand.channelType, pendingCount: pending.get(row.brandId) ?? 0,
    }));
  }

  /** Owners and staff add a brand of their own through the same path as signup: they become its owner member. */
  async createOwn(userId: string, input: MyBrandCreate) {
    return this.repository.transaction(async (tx) => {
      const brand = await this.createForOwner(tx, userId, input.name, input);
      return myBrandSchema.parse({ id: brand.id, name: brand.name, role: 'brand_owner', channelType: brand.channelType, pendingCount: 0 });
    });
  }

  async requireBranch(id: string, brandId: string, tx?: Prisma.TransactionClient) {
    const branch = await this.repository.branch(id, brandId, tx);
    if (!branch) throw notFound('Không tìm thấy chi nhánh.');
    return branch;
  }

  async createForOwner(tx: Prisma.TransactionClient, userId: string, name: string, kind: Partial<Pick<MyBrandCreate, 'channelType' | 'industry'>> = {}) {
    const { meta } = await this.settings.get(tx);
    if (kind.industry && !meta.industries.some((row) => row.id === kind.industry)) throw ruleViolation('UNKNOWN_INDUSTRY', 'Chọn lại ngành.');
    await this.repository.lockOwner(tx, userId);
    const first = !await this.repository.ownsBrand(tx, userId);
    const brand = await this.repository.createForOwner(tx, userId, { name, industry: kind.industry ?? meta.industries[0].id, channelType: kind.channelType ?? 'business' });
    if (first) await this.startTrial(tx, brand.id, userId);
    return brand;
  }

  /** An account's first brand can be used right away; later ones, and brands from before the trial, get nothing here. */
  private async startTrial(tx: Prisma.TransactionClient, brandId: string, userId: string) {
    const { TRIAL_MODEL_MICRO_USD: microUsd, TRIAL_CREDITS: credits } = this.config;
    if (!microUsd && !credits) return;
    await lockBrand(tx, brandId);
    await this.repository.giveTrial(tx, brandId, microUsd, credits);
    await this.audit.record(tx, { entity: 'brand', entityId: brandId, brandIds: [brandId], to: 'trial_granted', actorId: userId, reason: `${microUsd} micro-USD · ${credits} credit` });
  }

  async switchState(user: Pick<SessionUser, 'id' | 'role'>, brandId: string, name: BrandSwitchName, tx?: Prisma.TransactionClient) {
    const { role } = await this.access(user, brandId, tx);
    const since = await this.repository.switchSince(brandId, name, tx);
    return brandSwitchSchema.parse({ enabled: Boolean(since), since: since?.toISOString() ?? null, canChange: role === 'brand_owner' });
  }

  /** Turning it on again while it is on keeps the first moment, so nothing drafted before then gets approved. */
  async setSwitch(user: Pick<SessionUser, 'id' | 'role'>, brandId: string, name: BrandSwitchName, { enabled }: BrandSwitchInput) {
    return this.repository.transaction(async (tx) => {
      const { role } = await this.requireMember(user, brandId, tx);
      if (role !== 'brand_owner') throw new ApiError(403, 'FORBIDDEN', 'Chỉ chủ thương hiệu bật hoặc tắt được.');
      if (await this.repository.setSwitch(tx, brandId, name, enabled ? user.id : null)) {
        await this.audit.record(tx, { entity: 'brand', entityId: brandId, brandIds: [brandId], from: `auto_${name}_${enabled ? 'off' : 'on'}`, to: `auto_${name}_${enabled ? 'on' : 'off'}`, actorId: user.id });
      }
      return this.switchState(user, brandId, name, tx);
    });
  }

  async get(userId: string) {
    const { brand } = await this.requireMembership(userId);
    return brandResponseSchema.parse(brand);
  }

  async update(userId: string, input: BrandInput) {
    return this.repository.transaction(async (tx) => {
      const { brand } = await this.requireMembership(userId, tx);
      const { meta } = await this.settings.get(tx);
      if (!meta.industries.some((industry) => industry.id === input.industry)) {
        throw ruleViolation('UNKNOWN_INDUSTRY', 'Chọn lại ngành hoạt động.');
      }
      const { version, ...fields } = input;
      if (!await this.repository.update(tx, brand.id, version, fields)) throw conflict();
      return brandResponseSchema.parse(await this.repository.profile(brand.id, tx));
    });
  }

  async branches(userId: string) {
    const { brandId } = await this.requireMembership(userId);
    return (await this.repository.branches(brandId)).map((branch) => branchResponseSchema.parse(branch));
  }

  async saveBranch(userId: string, input: BranchInput, id?: string) {
    const { brandId } = await this.requireMembership(userId);
    const { meta } = await this.settings.get();
    if (!meta.areas.some((area) => area.id === input.areaCode)) throw ruleViolation('UNKNOWN_AREA', 'Chọn lại khu vực.');
    try {
      const branch = id ? await this.repository.editBranch(id, brandId, input) : await this.repository.addBranch(brandId, input);
      return branchResponseSchema.parse(branch);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw notFound();
      throw error;
    }
  }

  async deleteBranch(userId: string, id: string) {
    const { brandId } = await this.requireMembership(userId);
    try {
      const result = await this.repository.removeBranch(id, brandId);
      if (!result.count) throw notFound('Không tìm thấy chi nhánh.');
      return { success: true as const };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw conflict('Chi nhánh đang được dùng trong một chiến dịch.');
      }
      throw error;
    }
  }

  async memberIds(brandId: string, tx?: Prisma.TransactionClient) {
    return (await this.repository.memberIds(brandId, tx)).map(({ userId }) => userId);
  }

  async members(userId: string) {
    const { brandId } = await this.requireOwner(userId);
    return (await this.repository.members(brandId)).map((row) => brandMemberSchema.parse({ ...row.user, id: row.id, role: row.role }));
  }

  async addMember(actorId: string, email: string) {
    return this.repository.transaction(async (tx) => {
      const { brandId } = await this.requireOwner(actorId, tx);
      await this.repository.lockMemberEmail(tx, email);
      const found = await this.users.findByIdentifier(email, tx);
      if (found && (found.role !== 'brand_member' || found.status === 'locked' || (await this.repository.memberships(found.id, tx)).length > 0)) {
        throw conflict('Email này đã được sử dụng.');
      }
      const user = found ?? await this.users.create({ email, role: 'brand_member', name: email.slice(0, 180) }, tx);
      const row = await this.repository.addMember(tx, brandId, user.id);
      return brandMemberSchema.parse({ ...user, id: row.id, role: row.role });
    });
  }

  async removeMember(actorId: string, id: string) {
    const { brandId } = await this.requireOwner(actorId);
    const result = await this.repository.removeMember(brandId, id);
    if (!result.count) throw notFound('Không tìm thấy thành viên.');
    return { success: true as const };
  }

  async submitVerification(userId: string, input: { version: number; fileIds: string[] }) {
    return this.repository.transaction(async (tx) => {
      const { brand } = await this.requireMembership(userId, tx);
      if (!brand.legalName || !brand.taxCode) {
        throw ruleViolation('INCOMPLETE_PROFILE', 'Thêm tên pháp lý và mã số thuế trước khi gửi xác minh.');
      }
      const files = [...new Set(input.fileIds)];
      for (const id of files) await this.files.requireOwnedReady(id, userId, 'brand_verification', tx);
      const result = await this.identity.submit({ type: 'brand', id: brand.id });
      return this.change(tx, brand, input.version, result.status, userId, undefined, files);
    });
  }

  async pending() {
    return (await this.repository.pending()).map((row) => this.verification(row));
  }

  async evidence(brandId: string, fileId: string) {
    const brand = await this.repository.profile(brandId);
    if (!brand?.verificationFileIds.includes(fileId)) throw notFound();
    return this.files.getLinkedUrl(fileId, 'brand_verification');
  }

  async decide(id: string, version: number, to: 'approved' | 'rejected', actorId: string, reason?: string) {
    return this.repository.transaction(async (tx) => {
      const row = await this.repository.profile(id, tx);
      if (!row) throw notFound();
      return this.change(tx, row, version, to, actorId, reason);
    });
  }

  private async requireOwner(userId: string, tx?: Prisma.TransactionClient) {
    const membership = await this.requireMembership(userId, tx);
    if (membership.role !== 'brand_owner') throw new ApiError(403, 'FORBIDDEN', 'Chỉ chủ thương hiệu quản lý được thành viên.');
    return membership;
  }

  private async change(
    tx: Prisma.TransactionClient, row: Brand, version: number, to: 'pending' | 'approved' | 'rejected',
    actorId: string, reason?: string, files?: string[],
  ) {
    const allowed = to === 'pending' ? ['draft', 'rejected'].includes(row.verificationStatus) : row.verificationStatus === 'pending';
    if (!allowed || !await this.repository.update(tx, row.id, version, { verificationStatus: to, verificationFileIds: files })) {
      throw conflict();
    }
    await this.audit.record(tx, { entity: 'brand_verification', entityId: row.id, from: row.verificationStatus, to, actorId, reason });
    return this.verification({ ...row, verificationStatus: to, version: version + 1, verificationFileIds: files ?? row.verificationFileIds });
  }

  private verification(row: Brand) {
    return verificationItemSchema.parse({ ...row, type: 'brand', simulated: true, fileIds: row.verificationFileIds });
  }
}
