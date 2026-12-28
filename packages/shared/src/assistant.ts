import { z } from 'zod';
import { adminProposalToolSchema } from './chat-agent';
import { brandFieldSchema } from './brand-fields';
import { citedResearchSchema, maxCitedResearch, maxResearchFindings, researchFields, researchOfferBodySchema, researchReviewBodySchema } from './research';
import { ideaAngleSchema } from './week-plan';
import { askedSectionSchema, percentsAddUp, pillarsSchema, strategyBodyLimit, strategySections, strategySectionSchema, strategySourceTypeSchema } from './strategy';
import { itemKindSchema, videoEditSpecSchema, videoScriptSchema } from './video';

/** Action cards of the AI marketing team (spec 2.3). Labels live here so API and web always agree. */
export const cardKinds = [
  'link_input', 'question', 'brand_review', 'plan_review', 'asset_request',
  'asset_review', 'publish_pack', 'metrics_request', 'budget_raise', 'weekly_report', 'fact_review', 'link_review', 'post_change', 'week_review', 'admin_proposal', 'strategy_review', 'research_review', 'research_offer', 'post_stopped',
] as const;
export const cardKindSchema = z.enum(cardKinds);
export type CardKind = z.infer<typeof cardKindSchema>;
export const cardStateSchema = z.enum(['pending', 'confirmed', 'expired']);

type Labels = { primary: string; secondary?: string; todo: string; done: Record<'primary' | 'secondary', string> };
export const cardLabels: Record<CardKind, Labels> = {
  link_input: { primary: 'Phân tích', secondary: 'Bỏ qua link, nhập tay', todo: 'Dán link', done: { primary: 'Đã gửi link', secondary: 'Đã bỏ qua link' } },
  question: { primary: 'Tiếp', secondary: 'Bỏ qua', todo: 'Trả lời', done: { primary: 'Đã trả lời', secondary: 'Đã bỏ qua' } },
  brand_review: { primary: 'Đúng rồi', secondary: 'Sửa', todo: 'Xem hồ sơ', done: { primary: 'Đã xác nhận hồ sơ', secondary: 'Đã yêu cầu sửa hồ sơ' } },
  plan_review: { primary: 'Duyệt kế hoạch', secondary: 'Chỉnh', todo: 'Duyệt', done: { primary: 'Đã duyệt kế hoạch', secondary: 'Đã yêu cầu chỉnh kế hoạch' } },
  asset_request: { primary: 'Gửi clip', secondary: 'Dùng ảnh có sẵn', todo: 'Gửi clip', done: { primary: 'Đã gửi clip', secondary: 'Đã chọn ảnh có sẵn' } },
  asset_review: { primary: 'Duyệt', secondary: 'Yêu cầu sửa', todo: 'Duyệt', done: { primary: 'Đã duyệt', secondary: 'Đã yêu cầu sửa' } },
  publish_pack: { primary: 'Đã đăng', secondary: 'Nhắc lại sau', todo: 'Đăng', done: { primary: 'Đã đăng', secondary: 'Sẽ nhắc lại' } },
  metrics_request: { primary: 'Gửi số liệu', secondary: 'Không có số', todo: 'Nhập số', done: { primary: 'Đã gửi số liệu', secondary: 'Không có số' } },
  budget_raise: { primary: 'Nạp thêm', secondary: 'Để sau', todo: 'Nạp thêm', done: { primary: 'Đã nạp thêm', secondary: 'Để sau' } },
  weekly_report: { primary: 'Lập kế hoạch tuần sau', secondary: 'Để sau', todo: 'Xem', done: { primary: 'Đã lập kế hoạch tuần sau', secondary: 'Để sau' } },
  fact_review: { primary: 'Đúng', secondary: 'Không đúng', todo: 'Xác nhận', done: { primary: 'Đã xác nhận', secondary: 'Không đúng' } },
  link_review: { primary: 'Lưu vào hồ sơ', secondary: 'Bỏ hết', todo: 'Xem điều đội tìm được', done: { primary: 'Đã lưu vào hồ sơ', secondary: 'Đã bỏ' } },
  post_change: { primary: 'Đồng ý', secondary: 'Giữ như cũ', todo: 'Xác nhận', done: { primary: 'Đã đồng ý', secondary: 'Giữ như cũ' } },
  week_review: { primary: 'Duyệt kế hoạch tuần', secondary: 'Soạn lại', todo: 'Duyệt tuần', done: { primary: 'Đã duyệt kế hoạch tuần', secondary: 'Đã nhờ soạn lại' } },
  strategy_review: { primary: 'Duyệt mục đã chọn', secondary: 'Bỏ hết', todo: 'Duyệt chiến lược', done: { primary: 'Đã duyệt chiến lược', secondary: 'Đã bỏ' } },
  research_review: { primary: 'Xác nhận điều đã chọn', secondary: 'Bỏ hết', todo: 'Xem điều đội tìm được', done: { primary: 'Đã xác nhận', secondary: 'Đã bỏ' } },
  research_offer: { primary: 'Tìm hiểu', secondary: 'Để sau', todo: 'Chọn', done: { primary: 'Đã nhờ đội tìm hiểu', secondary: 'Để sau' } },
  post_stopped: { primary: 'Thử lại', secondary: 'Bỏ bài, đổi ý khác', todo: 'Xem bài đang dừng', done: { primary: 'Đã nhờ đội thử lại', secondary: 'Đã bỏ bài' } },
  admin_proposal: { primary: 'Đồng ý', secondary: 'Từ chối', todo: 'Xem đề xuất', done: { primary: 'Đã đồng ý đề xuất', secondary: 'Đã từ chối đề xuất' } },
};

const line = z.string().max(300);
/** A change to the profile the owner asked for in the chat. `set` holds only what changes, so a later edit elsewhere is kept. */
export const profileChangeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('item'), id: z.uuid().nullable(),
    set: z.object({ name: z.string().min(1).max(120), kind: itemKindSchema, priceVnd: z.int().min(1000).max(100_000_000).nullable(), note: z.string().max(300).nullable() }).partial(),
  }),
  z.object({ type: z.literal('item_stop'), id: z.uuid() }),
  z.object({ type: z.literal('story'), text: z.string().min(20).max(2000) }),
  z.object({
    type: z.literal('address'), id: z.uuid().nullable(),
    set: z.object({ name: z.string().min(1).max(180), address: z.string().min(5).max(500), areaCode: z.string().min(1).max(80) }).partial(),
  }),
  z.object({ type: z.literal('address_stop'), id: z.uuid() }),
]);
export type ProfileChange = z.infer<typeof profileChangeSchema>;
/** A planned post moved to another time, or cancelled. `delivered`: what the card said about credit when the owner agreed. */
export const postChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), at: z.iso.datetime() }),
  z.object({ type: z.literal('cancel'), delivered: z.boolean() }),
]);
export type PostChange = z.infer<typeof postChangeSchema>;
/** How far ahead a post can be planned. */
export const maxPostDaysAhead = 60;
export const postMoveInputSchema = z.object({
  day: z.iso.date('Chọn ngày đăng.'), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Chọn giờ đăng.'),
}).strict();
export type PostMoveInput = z.infer<typeof postMoveInputSchema>;
export const postCancelInputSchema = z.object({ delivered: z.boolean() }).strict();
const figureCount = z.int().nonnegative();
export const postFiguresSchema = z.object({ views: figureCount, likes: figureCount, comments: figureCount, shares: figureCount, saves: figureCount });
export type PostFigures = z.infer<typeof postFiguresSchema>;
export const cardBodySchemas = {
  /** `reading`: the team is still opening the links. */
  link_input: z.object({ reading: z.boolean().default(false) }),
  /**
   * `field`: the answer goes into that part of the profile. `section`: into that part of the strategy. `assumptionId`: it
   * settles something the team only guessed. `reactionTo`: how customers took that post (`contents.id`).
   */
  question: z.object({ field: brandFieldSchema.optional(), section: askedSectionSchema.optional(), assumptionId: z.uuid().optional(), reactionTo: z.uuid().optional(), question: line, options: z.array(line).max(6).default([]), long: z.boolean().default(false), hint: line.optional() }),
  brand_review: z.object({
    name: line, description: line, topItems: z.array(line).max(5), tone: line, audience: line, banned: z.array(line),
    unconfirmed: z.array(line).default([]),
  }),
  plan_review: z.object({
    days: z.array(z.object({ day: line, items: z.array(z.object({ type: line, channel: line, time: line, topic: line })) })),
    estimateCredits: z.number().int().nonnegative(), balance: z.number().int().nonnegative(),
  }),
  asset_request: z.object({ scenes: z.array(line) }),
  asset_review: z.object({ caption: z.string().max(2200), checks: z.array(line), revisionsLeft: z.number().int().nonnegative(), revisionCredits: z.number().int().nonnegative().default(0) }),
  /** `reported`: the owner said in the chat that it is up; `draftUrl` and `postedAt` are what they told. */
  publish_pack: z.object({
    caption: z.string().max(2200), hashtags: z.array(line), suggestedAt: z.string().max(100),
    reported: z.boolean().optional(), draftUrl: z.string().max(500).optional(), postedAt: z.iso.datetime().optional(),
  }),
  /** `draft`: numbers the owner typed in the chat, to check before sending. */
  metrics_request: z.object({ draft: postFiguresSchema.partial().optional() }),
  budget_raise: z.object({ need: z.number().int().nonnegative(), have: z.number().int().nonnegative() }),
  weekly_report: z.object({ headline: line, views: z.number(), engagement: z.number(), credits: z.number(), suggestion: line, series: z.array(z.object({ label: z.string(), views: z.number() })).optional() }),
  /** A loose note (`factId`), an answer for the profile (`answerId`) or a lesson (`lessonId`); `basis`: what a lesson rests on. */
  fact_review: z.object({ factId: z.uuid().optional(), answerId: z.uuid().optional(), lessonId: z.uuid().optional(), basis: z.string().max(500).optional(), change: profileChangeSchema.optional(), text: z.string().max(2000) }),
  /** What the pasted links say. `id` is the waiting answer's id, or the row's own for an `item` to put on the list. */
  link_review: z.object({
    hosts: z.array(line).max(5),
    found: z.array(z.object({
      id: z.uuid(), label: line, text: line,
      item: z.object({ name: z.string().min(1).max(120), kind: itemKindSchema, priceVnd: z.int().positive().nullable() }).optional(),
    })).min(1).max(30),
  }),
  post_change: z.object({ postId: z.uuid(), change: postChangeSchema, text: z.string().max(1000) }),
  /** Sections waiting for the owner. `before`: what the section says now; `percents` of the pillars can be changed here. */
  strategy_review: z.object({
    sections: z.array(z.object({
      id: z.uuid(), section: strategySectionSchema, body: z.string().max(strategyBodyLimit), pillars: pillarsSchema.optional(),
      before: z.string().max(strategyBodyLimit).nullable(), reason: line.nullable(), sources: z.array(strategySourceTypeSchema),
    })).min(1).max(strategySections.length),
  }),
  /** What the web says, each with its page and the words on it, and what it would fill in the profile. */
  research_review: researchReviewBodySchema,
  /** Sent with a week asked for in the chat; nothing is looked into until the owner says so. */
  research_offer: researchOfferBodySchema,
  /** A post the team could not finish: why, and what the owner can do. */
  post_stopped: z.object({ topic: line, text: z.string().max(1000) }),
  admin_proposal: z.object({
    tool: adminProposalToolSchema, input: z.record(z.string(), z.json()), details: z.array(z.string().max(2200)).max(10),
  }),
  /** One week the team drafted: every post with its own price, so the owner can leave some out. `note` is said when it could not follow the request. */
  week_review: z.object({
    draftId: z.uuid(), planId: z.uuid(), balance: z.number().int().nonnegative(), note: line.optional(),
    posts: z.array(z.object({
      postId: z.uuid(), at: z.iso.datetime(), topic: line, about: line, angle: ideaAngleSchema.nullable(), pillar: line.nullish(), occasion: line.nullish(), hasStory: z.boolean(), credits: z.number().int().nonnegative(),
      /** What the post rests on, among what the owner confirmed from the web; absent when it rests on none. */
      research: z.array(citedResearchSchema).max(maxCitedResearch).optional(),
    })).min(1).max(14),
  }),
} as const;

/** A video or photo shown in the page: a signed file link plus, for videos, the poster frame. */
export const mediaViewSchema = z.object({
  kind: z.enum(['video', 'image', 'slide']),
  url: z.string(),
  posterUrl: z.string().nullable(),
  durationSec: z.int().nullable(),
  width: z.int(),
  height: z.int(),
});
export type MediaView = z.infer<typeof mediaViewSchema>;

export const actionCardSchema = z.object({
  id: z.uuid(),
  kind: cardKindSchema,
  state: cardStateSchema,
  title: z.string(),
  context: z.string().nullable(),
  dueAt: z.iso.datetime().nullable(),
  body: z.record(z.string(), z.unknown()),
  primaryLabel: z.string(),
  secondaryLabel: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime().nullable(),
  result: z.object({
    action: z.enum(['primary', 'secondary']), label: z.string(), note: z.string().nullable(), actedBy: z.string().nullable(),
    data: z.record(z.string(), z.unknown()).nullable(),
  }).nullable(),
  createdAt: z.iso.datetime(),
  /** Files of the post the card is about (asset_review, publish_pack, metrics_request). */
  media: z.array(mediaViewSchema).optional(),
});
/**
 * What a message is about (plan 10.2): one planned post (`plan_items.id`) or one week's plan (`plans.id`). Campaigns join
 * in GĐ7. The owner sees it as the "Đang nói về" chip.
 */
export const chatSubjectTypeSchema = z.enum(['post', 'plan', 'item']);
export const chatSubjectSchema = z.object({ type: chatSubjectTypeSchema, id: z.uuid() });
export type ChatSubject = z.infer<typeof chatSubjectSchema>;
export const chatSubjectViewSchema = chatSubjectSchema.extend({
  label: z.string(),
  /** For an item: a dish, product, service or topic. */
  itemKind: itemKindSchema.optional(),
  /** For a post in the list to pick from: its card waiting for approval, where a change can be asked for. */
  reviewCardId: z.uuid().optional(),
});
export type ChatSubjectView = z.infer<typeof chatSubjectViewSchema>;
export const chatSubjectListSchema = z.object({ data: z.array(chatSubjectViewSchema) });
/** A button under a message: ask the next profile question, open the brand the owner probably meant, or the card the message talks about. */
export const chatMessageActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open_brand'), brandId: z.uuid(), brandName: z.string(), text: z.string() }),
  z.object({ type: z.literal('open_card'), cardId: z.uuid(), label: z.string() }),
  z.object({ type: z.literal('ask_next') }),
  /** A link to the strategy screen, under a message that talks about it. */
  z.object({ type: z.literal('open_strategy') }),
  /** A link to the brand's credit page, under a message that says the plan is spent. */
  z.object({ type: z.literal('open_billing') }),
]);
/** The question card "Trả lời tiếp" opened; null when the profile has nothing left to ask. */
export const nextQuestionSchema = z.object({ cardId: z.uuid().nullable() });
/** The publishing card of an approved post, sent again after the old one ran out. */
export const publishPackSchema = z.object({ cardId: z.uuid() });
export type ChatMessageAction = z.infer<typeof chatMessageActionSchema>;
/** What the owner attached to a message: a photo or a PDF they uploaded for the chat. The team reads it; the file itself is not shown back. */
export const chatAttachmentKindSchema = z.enum(['image', 'pdf', 'word']);
export const chatAttachmentViewSchema = z.object({ name: z.string(), kind: chatAttachmentKindSchema, previewUrl: z.string().nullable().default(null) });
export const assistantMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  /** Name of the member who wrote it (user messages only), so a shared workspace shows who said what. */
  author: z.string().nullable(),
  mine: z.boolean(),
  createdAt: z.iso.datetime(),
  replyToId: z.uuid().nullable().default(null),
  card: actionCardSchema.nullable(),
  subject: chatSubjectViewSchema.nullable(),
  action: chatMessageActionSchema.nullable(),
  attachments: z.array(chatAttachmentViewSchema).default([]),
});
export const journeyStages = ['profile', 'plan', 'content', 'publish', 'results'] as const;
export const teamWork = ['strategy', 'plan', 'write'] as const;
export const teamWorkLabels: Record<(typeof teamWork)[number], string> = {
  strategy: 'Đội đang soạn chiến lược', plan: 'Đội đang soạn kế hoạch', write: 'Đội đang viết bài',
};
export const assistantThreadSchema = z.object({
  brandId: z.uuid(),
  brandName: z.string(),
  balance: z.number().int(),
  stage: z.enum(journeyStages),
  canWrite: z.boolean(),
  /** What this brand mostly sells or talks about, for the words on the chat screen. */
  usualKind: itemKindSchema.default('product'),
  planExhausted: z.boolean().default(false),
  /** The plan is nearly spent; said in advance, without a second number beside the credit. */
  planLow: z.boolean().default(false),
  /** Credit left once posts already approved are paid for: what a new plan can count on. */
  creditFree: z.number().int().nonnegative().optional(),
  /** What the team is doing for this brand right now; null when nothing is running. */
  working: z.enum(teamWork).nullable().default(null),
  messages: z.array(assistantMessageSchema),
  /** Cards changed since the `after` cursor (their messages may be older than the page). Empty on full loads. */
  cards: z.array(actionCardSchema),
  /** Pass back as `after` on the next poll. */
  syncedAt: z.iso.datetime(),
  hasOlder: z.boolean(),
});
export const assistantTodoSchema = z.object({
  cardId: z.uuid(),
  kind: cardKindSchema,
  title: z.string(),
  context: z.string().nullable(),
  dueAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime(),
  actionLabel: z.string(),
});
/** clientId lets a retry after a dropped stream reuse the stored message instead of sending it twice. */
/** Files sent with a message: uploaded first for the purpose `chat`, then named here. */
export const chatAttachmentInputSchema = z.object({ fileId: z.uuid(), name: z.string().trim().min(1).max(80) });
export const chatAttachmentLimit = 3;
/** Put an earlier version of a delivered post back as the one the owner reviews. */
export const useVersionInputSchema = z.object({ version: z.int().min(1).max(1000) }).strict();
export const assistantChatInputSchema = z.object({
  text: z.string().trim().max(2000), clientId: z.uuid().optional(),
  attachments: z.array(chatAttachmentInputSchema).max(chatAttachmentLimit, `Mỗi tin nhắn gửi tối đa ${chatAttachmentLimit} tệp.`).default([]),
  /** The "Đang nói về" chip as the owner saw it when sending; it wins over what the team would guess. */
  subject: chatSubjectSchema.nullish(),
  /** The owner was asked "Bạn muốn nhắn cho …?" and said no: this message is for this brand. */
  keepBrand: z.boolean().optional(),
}).refine((value) => value.text.length > 0 || value.attachments.length > 0, { path: ['text'], message: 'Nhập nội dung tin nhắn.' });
export type AssistantChatInput = z.infer<typeof assistantChatInputSchema>;
export const creditEntrySchema = z.object({
  id: z.uuid(), type: z.enum(['topup', 'hold', 'charge', 'release', 'refund']), credits: z.number().int(), balanceAfter: z.number().int(),
  note: z.string().nullable(), createdAt: z.iso.datetime(),
});
/** What an admin gives a brand: model allowance (internal, in micro-USD) and credit. Either may be 0, not both. */
export const brandGrantInputSchema = z.object({
  microUsd: z.int().min(0).max(100_000_000, 'Mỗi lần cấp tối đa 100 USD.'),
  credits: z.int().min(0).max(100_000, 'Mỗi lần cấp tối đa 100.000 credit.'),
  reason: z.string().trim().min(5, 'Ghi lý do, tối thiểu 5 ký tự.').max(500),
}).strict().refine((value) => value.microUsd > 0 || value.credits > 0, 'Nhập hạn mức hoặc số credit muốn cấp.');
export type BrandGrantInput = z.infer<typeof brandGrantInputSchema>;
export const brandAllowanceSchema = z.object({ grantedMicroUsd: z.int(), leftMicroUsd: z.int(), credits: z.int() });
export const billingSchema = z.object({ balance: z.number().int(), entries: z.array(creditEntrySchema) });
const httpsUrl = z.url({ protocol: /^https?$/, error: 'Link phải bắt đầu bằng https:// hoặc http://' }).max(500);
const number = z.coerce.number({ error: 'Nhập số.' }).int('Nhập số nguyên.').min(0, 'Số không được âm.').max(1_000_000_000);
/** z.coerce turns '' into 0, so blanks are mapped first: required counts reject them, optional ones read them as 0. */
const blank = (value: unknown) => value === '' || value === null || value === undefined;
const requiredCount = z.preprocess((value) => (blank(value) ? Number.NaN : value), number);
const optionalCount = z.preprocess((value) => (blank(value) ? 0 : value), number);
export const linksInputSchema = z.object({ links: z.array(httpsUrl).min(1, 'Dán ít nhất một link.').max(5, 'Tối đa 5 link.') });
export type LinksInput = z.infer<typeof linksInputSchema>;
const leftOut = z.preprocess((value) => (blank(value) ? undefined : value), number.optional());
/** Numbers entered on a posted post itself, not on a card: what is left out keeps what is already on file. */
export const figuresInputSchema = z.object({ views: requiredCount, likes: leftOut, comments: leftOut, shares: leftOut, saves: leftOut });
export type FiguresInput = z.infer<typeof figuresInputSchema>;
/** What the primary button of each card must carry (spec 2.3). Kinds missing here carry nothing. */
export const cardActionDataSchemas = {
  link_input: linksInputSchema,
  link_review: z.object({ keep: z.array(z.uuid()).min(1, 'Chọn ít nhất một điều, hoặc bấm Bỏ hết.').max(30) }),
  question: z.object({ answer: z.string().trim().min(1, 'Chọn hoặc nhập câu trả lời.').max(1000, 'Tối đa 1.000 ký tự.') }),
  metrics_request: z.object({ views: requiredCount, likes: optionalCount, comments: optionalCount, shares: optionalCount, saves: optionalCount }),
  publish_pack: z.object({ postUrl: httpsUrl.nullable().default(null) }),
  week_review: z.object({ drop: z.array(z.uuid()).max(14).default([]) }),
  strategy_review: z.object({
    keep: z.array(z.uuid()).min(1, 'Chọn ít nhất một mục, hoặc bấm Bỏ hết.').max(strategySections.length),
    /** The pillars' shares in the card's order, when the owner changed them. */
    percents: z.array(z.coerce.number({ error: 'Nhập số.' }).int('Nhập số nguyên.').min(1, 'Mỗi trụ cột từ 1%.').max(100)).max(5).refine(percentsAddUp, 'Tỉ lệ các trụ cột phải cộng đúng 100%.').optional(),
  }),
  research_review: z.object({ keep: z.array(z.uuid()).min(1, 'Chọn ít nhất một điều, hoặc bấm Bỏ hết.').max(maxResearchFindings + researchFields.length) }),
  budget_raise: z.object({ credits: z.preprocess((value) => (blank(value) ? Number.NaN : value), z.coerce.number({ error: 'Chọn số credit muốn nạp.' }).int()).pipe(z.number().min(50, 'Nạp tối thiểu 50 credit.').max(5000, 'Nạp tối đa 5.000 credit mỗi lần.')) }),
} as const satisfies Partial<Record<CardKind, z.ZodType>>;
/** Secondary actions that need the customer to say what to change. */
export const noteRequiredOnSecondary: readonly CardKind[] = ['brand_review', 'plan_review', 'asset_review', 'week_review'];
export const cardActionInputSchema = z.object({
  action: z.enum(['primary', 'secondary']),
  note: z.string().trim().max(1000).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
/** Cards a change can be written into from the chat: they wait on one post and take a note. */
export const addressableCardKinds = ['plan_review', 'asset_review'] as const satisfies readonly CardKind[];
/** One server-sent event of POST /brands/:id/chat. */
export const assistantEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('user'), message: assistantMessageSchema }),
  z.object({ type: z.literal('text'), delta: z.string() }),
  /** Drop the text shown so far: the reply is being written again. */
  z.object({ type: z.literal('reset') }),
  z.object({ type: z.literal('done'), message: assistantMessageSchema }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type ActionCard = z.infer<typeof actionCardSchema>;
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;
export type AssistantThread = z.infer<typeof assistantThreadSchema>;
export type AssistantTodo = z.infer<typeof assistantTodoSchema>;
export type JourneyStage = (typeof journeyStages)[number];

/** Ops/admin overview of every brand's AI team: what is stuck and who needs a nudge. */
export const brandAttentionReasons = ['overdue', 'expired', 'low_balance', 'inactive'] as const;
export const brandAttentionLabels: Record<(typeof brandAttentionReasons)[number], string> = {
  overdue: 'Việc quá hạn', expired: 'Thẻ hết hạn 7 ngày qua', low_balance: 'Số dư thấp', inactive: 'Không hoạt động 7 ngày',
};
export const brandOverviewSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  ownerName: z.string().nullable(),
  ownerContact: z.string().nullable(),
  createdAt: z.iso.datetime(),
  stage: z.enum(journeyStages),
  pending: z.int().nonnegative(),
  overdue: z.int().nonnegative(),
  expiredRecent: z.int().nonnegative(),
  balance: z.int(),
  /** Last message or card action by the brand's own people. */
  lastBrandActivityAt: z.iso.datetime().nullable(),
  lastActivityAt: z.iso.datetime().nullable(),
  attention: z.array(z.enum(brandAttentionReasons)),
});
export type BrandOverview = z.infer<typeof brandOverviewSchema>;
export const brandOverviewQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  filter: z.enum(['all', 'attention']).default('all'),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export const brandOverviewPageSchema = z.object({
  data: z.array(brandOverviewSchema),
  meta: z.object({ page: z.int().positive(), pageSize: z.int().positive(), total: z.int().nonnegative(), attention: z.int().nonnegative() }),
});

/* Plans, posts and results (spec 3, 4.3, 8.2, 8.3) */
export const planChannels = ['tiktok', 'facebook', 'instagram'] as const;
export const channelLabels: Record<(typeof planChannels)[number], string> = { tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram' };
export const postTypes = ['video', 'image', 'slide', 'text'] as const;
export const postTypeLabels: Record<(typeof postTypes)[number], string> = { video: 'Video', image: 'Ảnh', slide: 'Slide', text: 'Chỉ chữ' };
/** What a plan item shows, worked out from the plan, the item and its content (spec 3: nháp, đang làm, chờ duyệt, đã duyệt, đã đăng). */
export const postStatuses = ['draft', 'making', 'review', 'approved', 'posted', 'cancelled'] as const;
export const postStatusLabels: Record<(typeof postStatuses)[number], string> = {
  draft: 'Nháp', making: 'Đang làm', review: 'Chờ duyệt', approved: 'Đã duyệt', posted: 'Đã đăng', cancelled: 'Đã huỷ',
};
export const checkpointHours = [0, 24, 72, 168] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const planItemViewSchema = z.object({
  id: z.uuid(),
  type: z.enum(postTypes),
  channel: z.enum(planChannels),
  scheduledAt: z.iso.datetime(),
  topic: z.string(),
  status: z.enum(postStatuses),
  estimateCredits: z.int().nonnegative(),
  /** The content was handed over, so its credit is charged. */
  delivered: z.boolean(),
  postUrl: z.string().nullable(),
  thumbUrl: z.string().nullable(),
});
export type PlanItemView = z.infer<typeof planItemViewSchema>;
export const planWeekSchema = z.object({
  weekStart: isoDate,
  plan: z.object({ id: z.uuid(), status: z.string(), estimateCredits: z.int().nonnegative(), items: z.array(planItemViewSchema) }).nullable(),
  /** Weeks around this one that have a plan, for the week switcher. */
  weeksWithPlans: z.array(isoDate),
});
export type PlanWeek = z.infer<typeof planWeekSchema>;

export const weekOverviewSchema = z.object({
  weekStart: isoDate,
  days: z.array(z.object({ date: isoDate, planned: z.int().nonnegative(), posted: z.int().nonnegative() })).length(7),
  views: z.int().nonnegative(),
  engagement: z.int().nonnegative(),
  posted: z.int().nonnegative(),
  planned: z.int().nonnegative(),
  creditsUsed: z.int().nonnegative(),
});
export type WeekOverview = z.infer<typeof weekOverviewSchema>;

const snapshotSchema = z.object({
  views: z.int().nonnegative(), likes: z.int().nonnegative(), comments: z.int().nonnegative(), shares: z.int().nonnegative(), saves: z.int().nonnegative(), source: z.string(),
});
export const resultsQuerySchema = z.object({ days: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(30) });
export const resultsSchema = z.object({
  days: z.int(),
  totals: z.object({ views: z.int().nonnegative(), engagement: z.int().nonnegative(), posted: z.int().nonnegative(), creditsUsed: z.int().nonnegative() }),
  /** The same totals for the period just before, to show the change. */
  previous: z.object({ views: z.int().nonnegative(), engagement: z.int().nonnegative(), posted: z.int().nonnegative(), creditsUsed: z.int().nonnegative() }),
  /** Posts and latest views grouped by channel and by type. */
  byChannel: z.array(z.object({ channel: z.enum(planChannels), posts: z.int().nonnegative(), views: z.int().nonnegative() })),
  byType: z.array(z.object({ type: z.enum(postTypes), posts: z.int().nonnegative(), views: z.int().nonnegative() })),
  posts: z.array(z.object({
    contentId: z.uuid(), topic: z.string(), type: z.enum(postTypes), channel: z.enum(planChannels),
    postedAt: z.iso.datetime(), postUrl: z.string().nullable(), thumbUrl: z.string().nullable(),
    /** One entry per checkpoint in `checkpointHours` order; null when no numbers were entered for it. */
    checkpoints: z.array(snapshotSchema.nullable()).length(4),
  })),
  /** `proposed` lessons wait for the owner (or an admin) to say they are right; only confirmed ones shape later posts. */
  lessons: z.array(z.object({ id: z.uuid(), text: z.string(), basedOnPosts: z.int().nonnegative(), expiresAt: z.iso.datetime(), status: z.enum(['proposed', 'confirmed']) })),
});
export type Results = z.infer<typeof resultsSchema>;

export const contentStatuses = ['making', 'review', 'approved', 'posted', 'cancelled'] as const;
export const contentListQuerySchema = z.object({ status: z.enum(contentStatuses).optional() });
export const contentViewSchema = z.object({
  id: z.uuid(),
  status: z.enum(contentStatuses),
  topic: z.string(),
  type: z.enum(postTypes),
  channel: z.enum(planChannels),
  scheduledAt: z.iso.datetime(),
  postedAt: z.iso.datetime().nullable(),
  postUrl: z.string().nullable(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  checks: z.array(z.string()),
  script: videoScriptSchema.nullable().optional(),
  editSpec: videoEditSpecSchema.nullable().optional(),
  revisionCount: z.int().nonnegative(),
  /** The change being made right now, in the owner's words. */
  revising: z.string().nullable(),
  /** Versions before the current one, newest first; `request` is what the owner asked that led to the next one. */
  earlier: z.array(z.object({
    version: z.int(), at: z.iso.datetime(), caption: z.string(), lines: z.array(z.string()), request: z.string().nullable(),
    /** That version's brief for filming: one line per shot. */
    shots: z.array(z.string()).default([]),
  })),
  media: z.array(mediaViewSchema),
  /** Latest numbers when posted. */
  views: z.int().nonnegative().nullable(),
  engagement: z.int().nonnegative().nullable(),
  /** The pending card for this post, if it is waiting on the brand. */
  cardId: z.uuid().nullable(),
});
export type ContentView = z.infer<typeof contentViewSchema>;
export const contentListSchema = z.object({
  data: z.array(contentViewSchema),
  counts: z.object({ all: z.int(), making: z.int(), review: z.int(), approved: z.int(), posted: z.int() }),
});

export const libraryQuerySchema = z.object({ kind: z.enum(['video', 'image']).optional() });
export const libraryItemViewSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  labels: z.array(z.string()),
  createdAt: z.iso.datetime(),
  media: mediaViewSchema,
});
export type LibraryItemView = z.infer<typeof libraryItemViewSchema>;
export const libraryListSchema = z.object({
  data: z.array(libraryItemViewSchema),
  counts: z.object({ all: z.int(), video: z.int(), image: z.int() }),
});
