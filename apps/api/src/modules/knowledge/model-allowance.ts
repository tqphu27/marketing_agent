import type { Database } from '../../core/database';

/** Calls paid from the same brand plan. Model trials with no brand are covered by the operator. */
const writingTasks = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write', 'script_judge', 'idea_suggest', 'strategy_draft', 'strategy_refresh', 'lesson_extract', 'research'];
const coveredTasks = [...writingTasks, 'chat_reply', 'chat_attachment', 'chat_compact', 'fact_extract', 'chat_search'];

export const writesFromAllowance = (task: string) => writingTasks.includes(task);

/**
 * Actual provider cost, keeping the provider-specific cache price, plus paid data sources that brought something usable.
 * Calls on the brand's own key cost the plan nothing. The first grant starts the meter.
 */
export async function remainingModelAllowance(database: Database, brandId: string) {
  const grants = await database.brandModelGrant.aggregate({ where: { brandId }, _min: { createdAt: true }, _sum: { microUsd: true } });
  if (!grants._min.createdAt) return 0;
  const since = { gte: grants._min.createdAt };
  const [calls, sources] = await Promise.all([
    database.aiCall.aggregate({ where: { brandId, createdAt: since, task: { in: coveredTasks }, paidBy: 'system' }, _sum: { costMicroUsd: true } }),
    database.externalCall.aggregate({ where: { brandId, createdAt: since, charged: true }, _sum: { costMicroUsd: true } }),
  ]);
  return (grants._sum.microUsd ?? 0) - (calls._sum.costMicroUsd ?? 0) - (sources._sum.costMicroUsd ?? 0);
}
