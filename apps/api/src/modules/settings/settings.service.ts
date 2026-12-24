import { Injectable } from '@nestjs/common';
import {
  metaResponseSchema, repeatedCatalogIds, settingsResponseSchema, type BlockedDomainsInput, type BusinessPatch, type BusinessSettings,
  type CatalogName, type Meta,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { ruleViolation } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { removedInUse } from './catalog-usage';
import { defaultBusinessSettings, defaultMeta, settingKeys } from './defaults';
import { SettingsRepository } from './settings.repository';

@Injectable()
export class SettingsService {
  constructor(private readonly repository: SettingsRepository) {}

  async get(tx?: Prisma.TransactionClient) {
    const entries = await this.repository.read(tx);
    const business: Record<string, unknown> = { ...defaultBusinessSettings };
    let meta: unknown = defaultMeta;
    for (const { key, value } of entries) {
      if (key === settingKeys.meta) meta = value;
      if (Object.hasOwn(defaultBusinessSettings, key)) business[key] = value;
    }
    return settingsResponseSchema.parse({ business, meta });
  }

  async update(input: { business: BusinessSettings; meta: Meta }, actorId: string) {
    this.requireTaxRule(input.business);
    await this.repository.locked(async (tx) => {
      await this.keepUsed(tx, (await this.get(tx)).meta, input.meta);
      await this.repository.update(tx, { ...input.business, [settingKeys.meta]: input.meta }, actorId);
    });
    return input;
  }

  /** Writes only the settings sent, so the ones the screen hides keep their value. */
  async patchBusiness(patch: BusinessPatch, actorId: string) {
    this.requireTaxRule(patch);
    return this.repository.locked(async (tx) => {
      await this.repository.update(tx, patch, actorId);
      return this.get(tx);
    });
  }

  /** Replaces one catalogue and leaves the others as they are. */
  async saveCatalog(name: CatalogName, items: unknown[], actorId: string) {
    const parsed = metaResponseSchema.shape[name].safeParse(items);
    if (!parsed.success) {
      throw new ApiError(400, 'INVALID_INPUT', 'Kiểm tra lại danh mục.', parsed.error.issues.map(
        ({ path, message }) => ({ path: path.join('.'), message })));
    }
    const rows = parsed.data as unknown[];
    const repeated = [rows, ...(name === 'knowledgeSources' ? (rows as Meta['knowledgeSources']).map((row) => row.sections) : [])]
      .flatMap(repeatedCatalogIds);
    if (repeated.length) throw ruleViolation('DUPLICATE_CODE', `Có hai mục trùng nhau: ${repeated.join(', ')}.`);
    return this.repository.locked(async (tx) => {
      const { meta } = await this.get(tx);
      const next = { ...meta, [name]: rows } as Meta;
      await this.keepUsed(tx, meta, next);
      await this.repository.update(tx, { [settingKeys.meta]: next }, actorId);
      return this.get(tx);
    });
  }

  usage() {
    return this.repository.usage();
  }

  async blockDomains(domains: string[], actorId: string): Promise<BlockedDomainsInput> {
    await this.repository.locked(async (tx) => {
      const { meta } = await this.get(tx);
      await this.repository.update(tx, { [settingKeys.meta]: { ...meta, researchBlockedDomains: domains } }, actorId);
    });
    return { domains };
  }

  private requireTaxRule(business: BusinessPatch) {
    if (business.TAX_WITHHOLDING_ENABLED) {
      throw new ApiError(422, 'TAX_RULE_REQUIRED', 'Cần cấu hình quy tắc khấu trừ đã được kế toán xác nhận.');
    }
  }

  private async keepUsed(tx: Prisma.TransactionClient, current: Meta, next: Meta) {
    const problems = removedInUse(current, next, await this.repository.usage(tx));
    if (problems.length) throw ruleViolation('CATALOG_IN_USE', `Không xoá được mục đang dùng: ${problems.join('; ')}.`);
  }
}
