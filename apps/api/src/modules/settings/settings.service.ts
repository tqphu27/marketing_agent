import { Injectable } from '@nestjs/common';
import { settingsResponseSchema, type BlockedDomainsInput, type BusinessSettings, type Meta } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../../core/http';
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
    if (input.business.TAX_WITHHOLDING_ENABLED) {
      throw new ApiError(422, 'TAX_RULE_REQUIRED', 'Cần cấu hình quy tắc khấu trừ đã được kế toán xác nhận.');
    }
    await this.repository.update({ ...input.business, [settingKeys.meta]: input.meta }, actorId);
    return input;
  }

  async blockDomains(domains: string[], actorId: string): Promise<BlockedDomainsInput> {
    const { meta } = await this.get();
    await this.repository.update({ [settingKeys.meta]: { ...meta, researchBlockedDomains: domains } }, actorId);
    return { domains };
  }
}
