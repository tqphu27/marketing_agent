import { Inject, Injectable } from '@nestjs/common';
import { chatTokensCounted } from '@campaign/shared';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { lockBrand } from '../assistant/credit-balance';
import { vnDate } from '../assistant/week';
import type { ModelUsage } from '../knowledge/model-client';

const today = () => new Date(`${vnDate(new Date())}T00:00:00Z`);

/** The chat's daily token cap and what each brand has used of it (plan 10.7). Replies and summaries both count. */
@Injectable()
export class ChatBudget {
  constructor(private readonly database: Database, @Inject(CONFIG) private readonly config: Config) {}

  /** The limits that apply to a brand: its own row, else the row for all brands, else the server's defaults. */
  async limitFor(brandId: string) {
    const rows = await this.database.chatLimit.findMany({ where: { scopeKey: { in: ['all', brandId] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    return row
      ? { dailyTokenCap: row.dailyTokenCap, maxToolSteps: row.maxToolSteps }
      : { dailyTokenCap: this.config.CHAT_DAILY_TOKEN_CAP, maxToolSteps: this.config.CHAT_MAX_TOOL_STEPS };
  }

  async today(brandId: string) {
    const [used, limit] = await Promise.all([
      this.database.chatUsageDaily.findUnique({ where: { brandId_day: { brandId, day: today() } } }),
      this.limitFor(brandId),
    ]);
    return { ...limit, spentOut: Boolean(used && chatTokensCounted(used) >= limit.dailyTokenCap) };
  }

  /** Adds tokens and cost to the brand's day, under the brand lock like every balance write. A summary is no turn. */
  async record(brandId: string, spent: ModelUsage[], turns: 0 | 1) {
    const day = today();
    const sum = (pick: (usage: ModelUsage) => number) => spent.reduce((total, usage) => total + pick(usage), 0);
    const add = {
      // Writing to the cache costs at least as much as plain input, so only reading from it counts as cached.
      inputTokens: sum((usage) => usage.inputTokens + usage.cacheWriteTokens), outputTokens: sum((usage) => usage.outputTokens),
      cacheTokens: sum((usage) => usage.cacheReadTokens), costMicroUsd: sum((usage) => usage.costMicroUsd),
    };
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await tx.chatUsageDaily.upsert({
        where: { brandId_day: { brandId, day } },
        create: { brandId, day, ...add, turns },
        update: {
          inputTokens: { increment: add.inputTokens }, outputTokens: { increment: add.outputTokens },
          cacheTokens: { increment: add.cacheTokens }, costMicroUsd: { increment: add.costMicroUsd }, turns: { increment: turns },
        },
      });
    });
  }
}
