/** Mirrors the API flag FEATURE_CREATOR_MARKET (mapped to NEXT_PUBLIC_ in next.config.ts). */
export const creatorMarket = process.env.NEXT_PUBLIC_FEATURE_CREATOR_MARKET === 'true';
