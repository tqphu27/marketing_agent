import type { Database } from '../../core/database';

/** Calls paid from the same brand plan. Model trials with no brand are covered by the operator. */
const writingTasks = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write', 'script_judge', 'idea_suggest', 'strategy_draft', 'strategy_refresh', 'lesson_extract', 'research'];
/** Reading the owner's links and answers into the profile. */
const profileTasks = ['brand_extract', 'profile_extract'];
const coveredTasks = [...writingTasks, ...profileTasks, 'chat_reply', 'chat_attachment', 'chat_compact', 'fact_extract', 'chat_search'];

/** Tasks the gateway refuses once the allowance is spent; the chat's own tasks are stopped by the chat. */
export const writesFromAllowance = (task: string) => writingTasks.includes(task) || profileTasks.includes(task);

/** Below this share of the latest grant the owner is told in advance. */
const lowShare = 0.2;

/**
 * Actual provider cost, keeping the provider-specific cache price, plus paid data sources that brought something usable.
 * Calls on the brand's own key cost the plan nothing. The first grant starts the meter. "Low" is measured against the
 * latest grant, not everything ever granted, so a brand topped up many times is not warned while plenty is left.
 */
export async function modelAllowance(database: Database, brandId: string) {
  const grants = await database.brandModelGrant.findMany({ where: { brandId }, orderBy: { createdAt: 'asc' }, select: { microUsd: true, createdAt: true } });
  if (!grants.length) return { granted: 0, left: 0, low: false };
  const since = { gte: grants[0].createdAt };
  const [calls, sources] = await Promise.all([
    database.aiCall.aggregate({ where: { brandId, createdAt: since, task: { in: coveredTasks }, paidBy: 'system' }, _sum: { costMicroUsd: true } }),
    database.externalCall.aggregate({ where: { brandId, createdAt: since, charged: true }, _sum: { costMicroUsd: true } }),
  ]);
  const granted = grants.reduce((sum, grant) => sum + grant.microUsd, 0);
  const left = granted - (calls._sum.costMicroUsd ?? 0) - (sources._sum.costMicroUsd ?? 0);
  return { granted, left, low: left > 0 && left < grants[grants.length - 1].microUsd * lowShare };
}

export async function remainingModelAllowance(database: Database, brandId: string) {
  return (await modelAllowance(database, brandId)).left;
}
