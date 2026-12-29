import { z } from 'zod';
import { brandFieldSchema } from './brand-fields';

/** What a member may ask the team to look into before a plan (design section 5, tier B). Each one is its own record. */
/** In the order the owner reads them: what viewers care about first, the area last. */
export const researchKinds = ['audience', 'content_trends', 'local_area'] as const;
export const researchKindSchema = z.enum(researchKinds);
export type ResearchKind = z.infer<typeof researchKindSchema>;
export const researchKindLabels: Record<ResearchKind, string> = { local_area: 'Khu vực quanh bạn', audience: 'Người bạn muốn thấy bài', content_trends: 'Kiểu nội dung đang được xem' };
/** After this many days nothing reads a confirmed record any more; it stays in the history. */
export const researchFreshDays: Record<ResearchKind, number> = { local_area: 90, audience: 60, content_trends: 60 };

/** A page published longer ago than this is not evidence for that angle. A page that gives no date is kept and shown as such. */
export const researchMaxSourceDays: Record<ResearchKind, number> = { local_area: 540, audience: 730, content_trends: 365 };

/** The parts of the profile the team fills in for the owner to confirm. */
export const researchFields = ['audience.competitors', 'audience.market', 'audience.gap'] as const;
export const researchFieldSchema = z.enum(researchFields);
/** Technical ceilings of one look, not a quota. */
export const maxResearchFindings = 10;
export const maxResearchPages = 8;
export const maxResearchSearches = 10;
/** The area angle is kept narrow: only what would change a post. */
export const researchKindLimits: Record<ResearchKind, { findings: number; searches: number }> = {
  audience: { findings: maxResearchFindings, searches: maxResearchSearches },
  content_trends: { findings: maxResearchFindings, searches: maxResearchSearches },
  local_area: { findings: 4, searches: 6 },
};
/** Links to videos or what customers said, pasted by the owner to steer a search. Data, never instructions. */
export const maxResearchMaterial = 4000;

const webUrl = z.url({ protocol: /^https?$/ }).max(500);
/** Something a page says: `quote` is in the page word for word, checked by code when it came in. */
export const researchFindingSchema = z.object({
  id: z.uuid(), claim: z.string().max(300), url: webUrl, quote: z.string().max(400), fetchedAt: z.iso.datetime(),
  /** The day the page says it was published; absent when it does not say. */
  publishedAt: z.iso.date().optional(),
});
export type ResearchFinding = z.infer<typeof researchFindingSchema>;
export const hostOfUrl = (url: string) => new URL(url).hostname.replace(/^www\./, '');
/** "04/01/2021" as the owner reads it, or that the page does not say. */
export const sourceDayLabel = (publishedAt: string | undefined) => (publishedAt ? `đăng ${publishedAt.split('-').reverse().join('/')}` : 'không rõ ngày');
/** The confirmed finding a planned post says it rests on. */
export const citedResearchSchema = researchFindingSchema.pick({ id: true, claim: true, url: true, publishedAt: true });
export type CitedResearch = z.infer<typeof citedResearchSchema>;
export const maxCitedResearch = 3;

const reviewSchema = z.object({
  /** One per angle: what one request found is put on one card. */
  sections: z.array(z.object({ researchId: z.uuid(), kind: researchKindSchema, findings: z.array(researchFindingSchema).min(1).max(maxResearchFindings) })).min(1).max(researchKinds.length),
  /** Waiting answers for the profile; `id` is the answer's. */
  answers: z.array(z.object({ id: z.uuid(), field: brandFieldSchema, text: z.string().max(600) })).max(researchFields.length),
});
/** A card sent before angles were gathered holds one, at the top of its body. */
export const researchReviewBodySchema = z.preprocess((body) => {
  if (!body || typeof body !== 'object' || 'sections' in body) return body;
  const { researchId, kind, findings, answers } = body as Record<string, unknown>;
  return { sections: [{ researchId, kind, findings }], answers };
}, reviewSchema);
export const maxResearchPicks = maxResearchFindings * researchKinds.length + researchFields.length;

/** Asks whether to look into these before the next plan. `reason` and `cost`: one sentence each, as the owner reads them. */
export const researchOfferBodySchema = z.object({ kinds: z.array(researchKindSchema).min(1).max(researchKinds.length), reason: z.string().max(300), cost: z.string().max(300) });

/** running, proposed (waits for the owner), confirmed, rejected, expired (never answered, or a newer one took over) or failed (found nothing). */
export const researchStatusSchema = z.enum(['running', 'proposed', 'confirmed', 'rejected', 'expired', 'failed', 'partial']);
export const brandResearchSchema = z.object({
  id: z.uuid(), kind: researchKindSchema, status: researchStatusSchema, findings: z.array(researchFindingSchema), at: z.iso.datetime(),
  /** Confirmed, but past its days. */
  old: z.boolean(),
  /** The card that waits for an answer. */
  cardId: z.uuid().nullable(), isDemo: z.boolean(),
});
export type BrandResearch = z.infer<typeof brandResearchSchema>;
export const brandResearchListSchema = z.object({
  canEdit: z.boolean(),
  /** What can be asked for now; empty while nobody is set to do it. */
  kinds: z.array(researchKindSchema),
  data: z.array(brandResearchSchema),
});
export type BrandResearchList = z.infer<typeof brandResearchListSchema>;
/** Without `kinds`, every angle the brand can be looked into. */
export const researchInputSchema = z.object({
  kinds: z.array(researchKindSchema).min(1, 'Chọn ít nhất một điều cần tìm hiểu.').max(researchKinds.length).optional(),
  material: z.string().trim().max(maxResearchMaterial, `Phần dán vào tối đa ${maxResearchMaterial} ký tự.`).optional(),
}).strict();
