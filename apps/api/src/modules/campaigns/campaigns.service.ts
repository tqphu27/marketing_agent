import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  briefSuggestionResponseSchema, campaignResponseSchema, pageResponseSchema, quoteResponseSchema,
  type CampaignAction, type CampaignDraft, type CampaignListQuery, type CampaignPatch, type Meta, type SessionUser,
} from '@campaign/shared';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AI_BRIEF_PROVIDER, type AiBriefProvider } from '../../integrations/brief';
import { AuditService } from '../audit/audit.service';
import { BrandsService } from '../brands/brands.service';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { PaymentsService } from '../payments/payments.service';
import { SettingsService } from '../settings/settings.service';
import { allowedCampaignActions, requireCampaignTarget, type CampaignTransition } from './campaigns.machine';
import { CampaignsRepository, type CampaignRecord } from './campaigns.repository';

type Actor = Pick<SessionUser, 'id' | 'role'>;
type Scope = 'brand' | 'admin';
const packageCost = (packages: { slots: number; fee: bigint }[]) =>
  packages.reduce((sum, work) => sum + BigInt(work.slots) * work.fee, 0n);

@Injectable()
export class CampaignsService {
  constructor(
    private readonly repository: CampaignsRepository,
    private readonly brands: BrandsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly payments: PaymentsService,
    private readonly files: FilesService,
    private readonly jobs: JobsService,
    @Inject(AI_BRIEF_PROVIDER) private readonly briefProvider: AiBriefProvider,
  ) {}

  async workPackage(id: string, tx?: Prisma.TransactionClient, lock = false) {
    const work = await this.repository.package(id, tx);
    if (!work) throw notFound('Không tìm thấy gói việc.');
    if (lock && tx) {
      await this.repository.lock(tx, work.campaignId);
      await this.repository.lockPackage(tx, id);
      const refreshed = await this.repository.package(id, tx);
      if (!refreshed) throw notFound('Không tìm thấy gói việc.');
      return refreshed;
    }
    return work;
  }

  workerCandidates() {
    return this.repository.progressCandidates();
  }

  async workerCampaign(tx: Prisma.TransactionClient, id: string) {
    await this.repository.lock(tx, id);
    return this.repository.get(id, undefined, tx);
  }

  async progress(tx: Prisma.TransactionClient, row: CampaignRecord, action: 'start' | 'reconcile' | 'complete') {
    const status = requireCampaignTarget(row, action);
    await this.change(tx, row, row.version, status, null, `campaign.${action}`);
  }

  async packageIds(id: string) {
    const campaign = await this.repository.get(id);
    return campaign?.packages.map((work) => work.id) ?? [];
  }

  async list(actor: Actor, scope: Scope, query: CampaignListQuery) {
    const brandId = await this.brandScope(actor, scope);
    const { data, meta } = await this.repository.list(query, brandId);
    return pageResponseSchema(campaignResponseSchema).parse({ data: data.map((row) => this.view(row, actor)), meta });
  }

  async detail(id: string, actor: Actor, scope: Scope) {
    return this.view(await this.requireCampaign(id, actor, scope), actor);
  }

  async create(input: CampaignDraft, actor: Actor) {
    return this.repository.transaction(async (tx) => {
      const { brandId } = await this.brands.requireMembership(actor.id, tx);
      if (input.briefImageId) await this.files.requireOwnedReady(input.briefImageId, actor.id, 'brief', tx);
      return this.view(await this.createDraft(tx, brandId, input, actor.id), actor);
    });
  }

  async patch(id: string, input: CampaignPatch, actor: Actor) {
    return this.repository.transaction(async (tx) => {
      const current = await this.requireCampaign(id, actor, 'brand', tx);
      if (current.status !== 'draft') throw conflict('Chỉ chỉnh sửa được chiến dịch nháp.');
      if (input.briefImageId && input.briefImageId !== current.briefImageId) {
        await this.files.requireOwnedReady(input.briefImageId, actor.id, 'brief', tx);
      }
      const values = await this.prepareDraft(tx, current.brandId, input);
      this.assertDateRange(input.startAt === undefined ? current.startAt : values.startAt, input.endAt === undefined ? current.endAt : values.endAt);
      const { version, packages, ...fields } = values;
      const feeRate = (await this.settings.get(tx)).business.PLATFORM_FEE_RATE;
      const quote = this.quoteFor(packages ?? current.packages, feeRate);
      await this.update(tx, current, version, { ...fields, feeRate, totalAmount: quote.total });
      if (packages) await this.repository.replacePackages(tx, current.id, packages);
      return this.view(await this.requireCampaign(id, actor, 'brand', tx), actor);
    });
  }

  async duplicate(id: string, version: number, actor: Actor) {
    return this.repository.transaction(async (tx) => {
      const row = await this.requireCampaign(id, actor, 'brand', tx);
      if (row.version !== version) throw conflict();
      const name = `${row.name.slice(0, 165)} (bản sao)`;
      const old = this.view(row, actor);
      const draft = await this.createDraft(tx, row.brandId, {
        name, branchId: row.branchId, template: row.template, brief: row.brief, briefUrl: row.briefUrl, briefImageId: row.briefImageId,
        checklist: row.checklist, forbidden: row.forbidden, areaCode: row.areaCode, minTier: row.minTier,
        selectionMode: row.selectionMode, packages: old.packages,
      }, actor.id);
      return this.view(draft, actor);
    });
  }

  async image(id: string, actor: Actor, scope: Scope) {
    const row = await this.requireCampaign(id, actor, scope);
    if (!row.briefImageId) throw notFound();
    return this.files.getLinkedUrl(row.briefImageId, 'brief');
  }

  async quote(id: string, actor: Actor) {
    const row = await this.requireCampaign(id, actor, 'brand');
    const feeRate = row.status === 'draft' ? (await this.settings.get()).business.PLATFORM_FEE_RATE : Number(row.feeRate);
    const quote = this.quoteFor(row.packages, feeRate);
    return quoteResponseSchema.parse({
      subtotal: Number(quote.subtotal), fee: Number(quote.fee), total: Number(quote.total), feeRate,
    });
  }

  async transition(
    id: string, version: number, action: Exclude<CampaignTransition, 'pay' | 'start' | 'reconcile' | 'complete'>,
    actor: Actor, scope: Scope, reason?: string,
  ) {
    return this.repository.transaction(async (tx) => {
      const current = await this.requireCampaign(id, actor, scope, tx);
      const destination = requireCampaignTarget(current, action);
      this.assertAction(current, actor, action);

      const fields: Prisma.CampaignUncheckedUpdateManyInput = {};
      if (action === 'submit') {
        if (!current.branchId || !current.template || !current.startAt || !current.endAt || !current.areaCode ||
          !current.brief.trim() || current.packages.length === 0) {
          throw ruleViolation('INCOMPLETE_CAMPAIGN', 'Hoàn thành thông tin, gói việc, brief và khu vực trước khi gửi duyệt.');
        }
        this.assertDateRange(current.startAt, current.endAt);
        if (current.endAt <= new Date() ||
          current.packages.some((work) => work.dueAt > current.endAt! || work.dueAt < current.startAt!)) {
          throw ruleViolation('INVALID_DUE_DATE', 'Hạn nộp phải nằm trong thời gian chiến dịch và chiến dịch chưa kết thúc.');
        }
        const { business, meta } = await this.settings.get(tx);
        this.assertCatalog({
          template: current.template, areaCode: current.areaCode, packages: current.packages,
        }, meta);
        fields.feeRate = business.PLATFORM_FEE_RATE;
        fields.totalAmount = this.quoteFor(current.packages, business.PLATFORM_FEE_RATE).total;
      }
      await this.change(tx, current, version, destination, actor.id, action, reason, fields);
      if (action === 'cancel') await this.jobs.send(tx, queues.campaignCancel, { id });
      if (action === 'resume') {
        for (const work of current.packages) await this.jobs.send(tx, queues.matching, { packageId: work.id });
      }
      return this.view(await this.requireCampaign(id, actor, scope, tx), actor);
    });
  }

  async pay(id: string, version: number, key: string, actor: Actor, scope: Scope) {
    return this.repository.transaction(async (tx) => {
      const current = await this.requireCampaign(id, actor, scope, tx, true);
      if (!['brand_owner', 'admin'].includes(actor.role)) throw new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền thanh toán.');
      const existing = await this.payments.previous(tx, current.id, key);
      if (existing) return existing;

      const destination = requireCampaignTarget(current, 'pay');
      this.assertAction(current, actor, 'pay');
      if (current.totalAmount <= 0n) throw ruleViolation('INVALID_TOTAL', 'Số tiền thanh toán phải lớn hơn 0.');
      await this.change(tx, current, version, destination, actor.id, 'pay');
      const payment = await this.payments.fund(tx, current.id, current.totalAmount, key, actor.id);
      for (const work of current.packages) await this.jobs.send(tx, queues.matching, { packageId: work.id });
      await this.jobs.send(tx, queues.notification, {
        userId: actor.id, type: 'campaign.paid', payload: { campaignId: id, campaignName: current.name }, key: `payment:${payment.id}`,
      });
      return payment;
    });
  }

  async suggest(template: string) {
    const { meta } = await this.settings.get();
    const item = meta.templates.find((value) => value.id === template);
    if (!item) throw ruleViolation('UNKNOWN_TEMPLATE', 'Mẫu brief không khả dụng.');
    return briefSuggestionResponseSchema.parse(await this.briefProvider.suggest({ brief: item.brief, adLabel: meta.adLabels[0] }));
  }

  async history(id: string, actor: Actor, scope: Scope) {
    await this.requireCampaign(id, actor, scope);
    return (await this.audit.timeline('campaign', id)).map(({ at, id, from, to, actorId, reason, rule }) => ({
      at: at.toISOString(), id, from, to, actorId, reason, rule,
    }));
  }

  async paymentHistory(actor: Actor) {
    const { brandId } = await this.brands.requireMembership(actor.id);
    return this.payments.list(brandId);
  }

  private async createDraft(tx: Prisma.TransactionClient, brandId: string, input: CampaignDraft, actorId: string) {
    const { packages, ...fields } = await this.prepareDraft(tx, brandId, input);
    this.assertDateRange(fields.startAt, fields.endAt);
    const feeRate = (await this.settings.get(tx)).business.PLATFORM_FEE_RATE;
    const quote = this.quoteFor(packages ?? [], feeRate);
    const result = await this.repository.create(tx, {
      ...fields, name: input.name, brandId, feeRate, totalAmount: quote.total,
      packages: packages ? { create: packages } : undefined,
    });
    await this.audit.record(tx, { entity: 'campaign', entityId: result.id, to: 'draft', actorId, rule: 'create' });
    return result;
  }

  private async prepareDraft<T extends Partial<CampaignDraft>>(tx: Prisma.TransactionClient, brandId: string, input: T) {
    const { packages, startAt, endAt, ...fields } = input;
    if (input.branchId) await this.brands.requireBranch(input.branchId, brandId, tx);
    this.assertCatalog(input, (await this.settings.get(tx)).meta);

    return {
      ...fields,
      startAt: startAt == null ? startAt : new Date(startAt),
      endAt: endAt == null ? endAt : new Date(endAt),
      packages: packages?.map((work) => ({ ...work, dueAt: new Date(work.dueAt), fee: BigInt(work.fee) })),
    };
  }

  private assertCatalog(input: {
    template?: string | null; areaCode?: string | null;
    packages?: { channel: string; contentType: string }[];
  }, meta: Meta) {
    if ((input.template && !meta.templates.some((item) => item.id === input.template)) ||
      (input.areaCode && !meta.areas.some((item) => item.id === input.areaCode)) ||
      input.packages?.some((work) => !meta.channels.some((item) => item.id === work.channel) ||
        !meta.contentTypes.some((item) => item.id === work.contentType))) {
      throw ruleViolation('UNKNOWN_CATALOG_VALUE', 'Kiểm tra lại khu vực, mẫu, kênh và loại nội dung đã chọn.');
    }
  }

  private assertDateRange(startAt?: Date | null, endAt?: Date | null) {
    if (startAt && endAt && startAt >= endAt) {
      throw ruleViolation('INVALID_DATE_RANGE', 'Ngày kết thúc phải sau ngày bắt đầu.');
    }
  }

  private quoteFor(packages: { slots: number; fee: bigint }[], rate: number) {
    const subtotal = packageCost(packages);
    const fee = BigInt(new Prisma.Decimal(String(rate)).mul(subtotal.toString()).toDecimalPlaces(0).toFixed(0));
    const total = subtotal + fee;
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw ruleViolation('AMOUNT_TOO_LARGE', 'Tổng ngân sách vượt số tiền được hỗ trợ.');
    }
    return { subtotal, fee, total };
  }

  private async brandScope(actor: Actor, scope: Scope, tx?: Prisma.TransactionClient) {
    if (scope === 'admin') {
      if (actor.role !== 'admin' && actor.role !== 'ops') throw new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền quản lý chiến dịch.');
      return undefined;
    }
    return (await this.brands.requireMembership(actor.id, tx)).brandId;
  }

  private async requireCampaign(id: string, actor: Actor, scope: Scope, tx?: Prisma.TransactionClient, lock = false) {
    const brandId = await this.brandScope(actor, scope, tx);
    if (lock && tx) await this.repository.lock(tx, id, brandId);
    const result = await this.repository.get(id, brandId, tx);
    if (!result) throw notFound('Không tìm thấy chiến dịch.');
    return result;
  }

  private assertAction(current: CampaignRecord, actor: Actor, action: CampaignAction) {
    if (action === 'submit' && current.brand.verificationStatus !== 'approved') {
      throw ruleViolation('BRAND_UNVERIFIED', 'Thương hiệu cần được xác minh trước khi gửi duyệt.');
    }
    const allowed = allowedCampaignActions(current, actor.role, current.brand.verificationStatus === 'approved');
    if (!allowed.includes(action)) throw new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
  }

  private async update(tx: Prisma.TransactionClient, row: CampaignRecord, version: number, values: Prisma.CampaignUncheckedUpdateManyInput) {
    if (version !== row.version || !await this.repository.update(tx, row.id, version, values)) throw conflict();
  }

  private async change(
    tx: Prisma.TransactionClient, from: CampaignRecord, version: number, to: CampaignRecord['status'],
    actorId: string | null, rule: string, reason?: string, fields: Prisma.CampaignUncheckedUpdateManyInput = {},
  ) {
    await this.update(tx, from, version, {
      ...fields, status: to, previousStatus: to === 'paused' ? from.status : null,
    });
    await this.audit.record(tx, { entity: 'campaign', entityId: from.id, from: from.status, to, actorId, rule, reason });
  }

  private view(row: CampaignRecord, actor: Actor) {
    return campaignResponseSchema.parse({
      ...row,
      startAt: row.startAt?.toISOString() ?? null, endAt: row.endAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      totalAmount: Number(row.totalAmount), feeRate: Number(row.feeRate),
      packages: row.packages.map((work) => ({ ...work, fee: Number(work.fee), dueAt: work.dueAt.toISOString() })),
      allowedActions: allowedCampaignActions(row, actor.role, row.brand.verificationStatus === 'approved'),
    });
  }
}
