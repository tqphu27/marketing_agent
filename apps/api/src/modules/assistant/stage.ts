import { journeyStages, type JourneyStage } from '@campaign/shared';

/** Which stage of the five-step progress bar a brand is in, from the cards it already settled. */
export function stageOf(done: Set<string>): JourneyStage {
  if (!done.has('brand_review')) return 'profile';
  if (!done.has('plan_review') && !done.has('week_review')) return 'plan';
  if (!done.has('asset_review')) return 'content';
  if (!done.has('publish_pack')) return 'publish';
  return journeyStages[4];
}
