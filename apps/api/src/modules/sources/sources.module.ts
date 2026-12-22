import { Inject, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { remainingModelAllowance } from '../knowledge/model-allowance';
import { actorInput, limitsOf, readItem, sourceActors, sourceQuerySchema, type SourceQuery } from './actors';
import { ApifyProvider } from './apify';
import { SOURCE_PROVIDER, type SourceItem, type SourceProvider } from './source-provider';

/** no_key, no_allowance and already: nothing ran and nothing was spent. */
export type SourceRun = { status: 'no_key' | 'no_allowance' | 'already' | 'error'; items: [] } | { status: 'ok' | 'partial'; items: SourceItem[] };

/**
 * Runs a paid source for one research (design 6.3), within its ceilings and the brand's allowance. Nothing calls it yet:
 * no screen, chat tool or job offers it. Whoever does must run it outside the brand lock, since it takes minutes.
 */
@Injectable()
export class SourceRunner {
  constructor(private readonly database: Database, @Inject(SOURCE_PROVIDER) private readonly provider: SourceProvider) {}

  get ready() {
    return this.provider.ready;
  }

  async run(brandId: string, researchId: string, raw: SourceQuery, wanted?: number): Promise<SourceRun> {
    const query = sourceQuerySchema.parse(raw);
    if (!this.ready) return { status: 'no_key', items: [] };
    const limits = limitsOf(query, wanted);
    if (await remainingModelAllowance(this.database, brandId) < limits.maxChargeMicroUsd) return { status: 'no_allowance', items: [] };
    const actor = sourceActors[query.source].id;
    let call;
    try {
      // Written first: a job tried again, or two at once, finds the row and starts nothing.
      call = await this.database.externalCall.create({ data: { provider: this.provider.name, actor, brandId, researchId }, select: { id: true } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { status: 'already', items: [] };
      throw error;
    }
    const started = Date.now();
    const result = await this.provider.run({ actor, input: actorInput(query, limits.maxItems), limits, read: (row) => readItem(query.source, row) });
    await this.database.externalCall.updateMany({ where: { id: call.id, status: 'running' }, data: {
      status: result.status, items: result.items.length, costMicroUsd: result.costMicroUsd, runId: result.runId, detail: result.detail?.slice(0, 500) ?? null,
      charged: result.items.length > 0, latencyMs: Date.now() - started,
    } });
    return result.status === 'error' ? { status: 'error', items: [] } : { status: result.status, items: result.items };
  }
}

@Module({ providers: [ApifyProvider, { provide: SOURCE_PROVIDER, useExisting: ApifyProvider }, SourceRunner], exports: [SourceRunner] })
export class SourcesModule {}
