import { Inject, Injectable } from '@nestjs/common';
import {
  aiEffortSchema, aiProviderSchema, aiRoutesSchema, aiTasks,
  type AiRouteInput, type AiRouteValue, type AiTaskKey,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { MODEL_CLIENT, modelProviders, type ModelClient } from './model-client';

const describe = (route: AiRouteValue | null) => route
  ? route.enabled ? `${route.provider}/${route.model}/${route.effort}` : 'fallback'
  : 'inherit';

/** Which provider and model run each task (plan section 9.4). Changing a route needs no deploy. */
@Injectable()
export class AiRouteService {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /**
   * The route a task runs on for a brand (`null`: the row for all brands). The brand's row wins over the row for all;
   * a disabled row, or no row, means the task uses its fallback.
   */
  async routeOf(task: AiTaskKey, brandId: string | null): Promise<AiRouteValue | null> {
    const rows = await this.database.aiRoute.findMany({ where: { task, scopeKey: { in: brandId ? ['all', brandId] : ['all'] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    if (!row?.enabled) return null;
    return {
      provider: aiProviderSchema.parse(row.provider), model: row.model, effort: aiEffortSchema.parse(row.effort), enabled: true,
    };
  }

  async list() {
    const rows = await this.database.aiRoute.findMany({ orderBy: [{ task: 'asc' }, { scopeKey: 'asc' }] });
    const brandIds = rows.flatMap((row) => row.brandId ? [row.brandId] : []);
    const [brands, users, prices] = await Promise.all([
      this.database.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, name: true } }),
      this.database.user.findMany({ where: { id: { in: rows.map((row) => row.updatedById) } }, select: { id: true, name: true } }),
      this.database.aiModelPrice.findMany({ select: { provider: true, model: true } }),
    ]);
    return aiRoutesSchema.parse({
      providers: modelProviders.map((provider) => ({ provider, ready: this.client.readyFor(provider) })),
      tasks: aiTasks.map((task) => ({ ...task, reads: [...task.reads] })),
      data: rows.map((row) => ({
        task: row.task, brandId: row.brandId, brandName: brands.find((brand) => brand.id === row.brandId)?.name ?? null,
        provider: row.provider, model: row.model, effort: row.effort, enabled: row.enabled,
        priced: prices.some((price) => price.provider === row.provider && price.model === row.model),
        updatedAt: row.updatedAt.toISOString(), updatedByName: users.find((user) => user.id === row.updatedById)?.name ?? null,
      })),
    });
  }

  async set(input: AiRouteInput, actorId: string) {
    await this.database.$transaction(async (tx: Prisma.TransactionClient) => {
      if (input.brandId && !await tx.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) throw notFound();
      const scopeKey = input.brandId ?? 'all';
      const where = { task_scopeKey: { task: input.task, scopeKey } };
      const before = await tx.aiRoute.findUnique({ where });
      const from = before ? describe({ ...before, provider: aiProviderSchema.parse(before.provider), effort: aiEffortSchema.parse(before.effort) }) : null;
      const reason = `${input.task} · ${input.brandId ? 'một quán' : 'mọi quán'} · ${input.reason}`;
      if (input.route === null) {
        if (!before) return;
        await tx.aiRoute.delete({ where });
        await this.audit.record(tx, { entity: 'ai_route', entityId: before.id, from, to: 'inherit', actorId, reason });
        return;
      }
      const row = await tx.aiRoute.upsert({
        where, update: { ...input.route, updatedById: actorId },
        create: { task: input.task, scopeKey, brandId: input.brandId, ...input.route, updatedById: actorId },
      });
      await this.audit.record(tx, { entity: 'ai_route', entityId: row.id, from, to: describe(input.route), actorId, reason });
    });
    return this.list();
  }
}
