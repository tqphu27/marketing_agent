/**
 * Routes that belong to the creator marketplace. While FEATURE_CREATOR_MARKET is off they answer 404
 * `feature_disabled` before authentication, so nothing is reachable and nothing is revealed.
 */
const creatorMarketRoutes = [
  /^\/creator(\/|$)/,
  /^\/chat(\/|$)/,
  /^\/showcase(\/|$)/,
  /^\/disputes(\/|$)/,
  /^\/brand\/(campaigns|reviews|submissions|payments|dashboard|reports)(\/|$)/,
  /^\/admin\/(queue|tasks|refunds|verifications|payouts|packages|flags|reviews|submissions|campaigns|disputes)(\/|$)/,
];

export const isCreatorMarketRoute = (path: string) => creatorMarketRoutes.some((pattern) => pattern.test(path));
