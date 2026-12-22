import { z } from 'zod';
import type { SourceItem, SourceLimits } from './source-provider';

/** Technical ceilings of one run (design 5.1, tier C), not a quota. */
export const maxSourceItems = 300;
export const maxSourceChargeMicroUsd = 2_000_000;
export const sourceTimeoutMs = 5 * 60_000;

const onHost = (hosts: string[]) => z.url({ protocol: /^https$/ }).max(300).refine((value) => {
  const host = new URL(value).hostname.replace(/^(www|m)\./, '');
  return hosts.includes(host);
}, 'Địa chỉ không thuộc nguồn này.');
const words = z.string().trim().min(2).max(100);

export const sourceQuerySchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('facebook_pages'), pages: z.array(onHost(['facebook.com'])).min(1).max(5) }).strict(),
  z.object({ source: z.literal('tiktok'), searches: z.array(words).min(1).max(5) }).strict(),
  z.object({ source: z.literal('google_maps'), searches: z.array(words).min(1).max(5), area: words }).strict(),
]);
export type SourceQuery = z.infer<typeof sourceQuerySchema>;

type Actor = {
  id: string;
  /**
   * The dearest published price of one result and of a start, in micro-USD, read from Apify's public listing on
   * 22/12/2026 and not checked against a bill. Only used to size the run; what is recorded is what Apify reports.
   */
  perItem: number; perStart: number;
  /** The least the actor lets a run be capped at. */
  leastCharge: number;
};

/** The only actors that may run. Chosen here, never by a model or an owner. */
export const sourceActors: Record<SourceQuery['source'], Actor> = {
  facebook_pages: { id: 'apify/facebook-posts-scraper', perItem: 5_000, perStart: 1_000, leastCharge: 6_200 },
  tiktok: { id: 'clockworks/tiktok-scraper', perItem: 3_700, perStart: 1_000, leastCharge: 500_000 },
  google_maps: { id: 'compass/crawler-google-places', perItem: 4_000, perStart: 1_000, leastCharge: 500_000 },
};

/** The actor's own input, with every paid extra off. Names are those of its published input schema (22/12/2026). */
export function actorInput(query: SourceQuery, maxItems: number): Record<string, unknown> {
  // The actors count per page or per search, so the ceiling is shared out.
  if (query.source === 'facebook_pages') return { startUrls: query.pages.map((url) => ({ url })), resultsLimit: Math.max(1, Math.floor(maxItems / query.pages.length)), captionText: false };
  const each = Math.max(1, Math.floor(maxItems / query.searches.length));
  if (query.source === 'tiktok') {
    return {
      searchQueries: query.searches, searchSection: '/video', resultsPerPage: each, commentsPerPost: 0, scrapeRelatedVideos: false, scrapeAdditionalAuthorMeta: false,
      shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadAvatars: false, shouldDownloadSlideshowImages: false, shouldDownloadMusicCovers: false,
    };
  }
  return {
    searchStringsArray: query.searches, locationQuery: query.area, maxCrawledPlacesPerSearch: each, language: 'vi',
    maxReviews: 0, maxImages: 0, maxQuestions: 0, scrapeReviewsPersonalData: false, scrapePlaceDetailPage: false, scrapeContacts: false, maximumLeadsEnrichmentRecords: 0,
  };
}

/** How much one run may use: no more than asked for, never over the ceilings. */
export function limitsOf(query: SourceQuery, wanted = maxSourceItems): SourceLimits {
  const actor = sourceActors[query.source];
  const maxItems = Math.max(1, Math.min(wanted, maxSourceItems));
  return { maxItems, maxChargeMicroUsd: Math.min(maxSourceChargeMicroUsd, Math.max(actor.leastCharge, actor.perStart + maxItems * actor.perItem)), timeoutMs: sourceTimeoutMs };
}

const contacts = /(?<!\d)(?:\+?84|0)[\s.-]?\d(?:[\s.-]?\d){7,9}(?!\d)|[\w.+-]+@[\w-]+\.[\w.]+/gu;
const mentions = /(^|\s)@[\p{L}\p{N}._]+/gu;
/** A post's words without the people and contacts in them, on one line. */
const publicText = (value: unknown) => (typeof value === 'string' ? value : '').replace(contacts, '[ẩn]').replace(mentions, '$1[ẩn]').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 1_000);
const figuresOf = (row: Record<string, unknown>, names: Record<string, string>) => Object.fromEntries(Object.entries(names)
  .flatMap(([from, to]) => { const value = row[from]; return typeof value === 'number' && Number.isFinite(value) ? [[to, value]] : []; }));
const dateOf = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);

/** Picks the few fields that are about the content. Authors, avatars, phones and everything unknown are left behind. */
export function readItem(source: SourceQuery['source'], raw: unknown): SourceItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const url = z.url({ protocol: /^https?$/ }).max(1_000).safeParse(source === 'tiktok' ? row.webVideoUrl : row.url).data;
  const item = source === 'facebook_pages' ? { text: publicText(row.text), at: dateOf(row.time), figures: figuresOf(row, { likes: 'likes', comments: 'comments', shares: 'shares' }) }
    : source === 'tiktok' ? { text: publicText(row.text), at: dateOf(row.createTimeISO), figures: figuresOf(row, { playCount: 'views', diggCount: 'likes', commentCount: 'comments', shareCount: 'shares', collectCount: 'saves' }) }
      : { text: [row.title, row.categoryName, row.price, row.address].map(publicText).filter(Boolean).join(' · '), at: null, figures: figuresOf(row, { totalScore: 'rating', reviewsCount: 'reviews' }) };
  return url && item.text ? { url, ...item } : null;
}
