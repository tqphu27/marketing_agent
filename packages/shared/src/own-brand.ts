import { z } from 'zod';
import { brandAnswerLimit, brandAnswerSourceSchema, brandFieldGroupOf, brandFieldGroups, brandFieldSchema, postFields } from './brand-fields';
import { channelTypeSchema, voicePayloadSchema } from './knowledge';
import { itemKindSchema, type ItemKind } from './video';

/**
 * A brand the signed-in user belongs to (brand_members), whatever their role in the whole system.
 * Staff with a brand of their own use it like any owner; on brands they do not belong to they only read.
 */
export const myBrandSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(['brand_owner', 'brand_member']),
  /** 'business' is a shop; 'personal' is a personal channel. */
  channelType: z.string().default('business'),
  /** Cards still waiting for the owner (pending, not expired): the same count as the brand's to-do list. */
  pendingCount: z.int().min(0).default(0),
});
export type MyBrand = z.infer<typeof myBrandSchema>;
export const myBrandListSchema = z.object({ data: z.array(myBrandSchema) });

export const myBrandCreateSchema = z.object({
  name: z.string().trim().min(1, 'Nhập tên thương hiệu.').max(120),
  channelType: channelTypeSchema.default('business'), industry: z.string().trim().min(1, 'Chọn ngành.').max(80).optional(),
});
export type MyBrandCreate = z.infer<typeof myBrandCreateSchema>;

/** "Tự duyệt kế hoạch" and "Tự soạn kế hoạch tuần" of one brand; only its owner changes them. */
export const brandSwitchInputSchema = z.object({ enabled: z.boolean() }).strict();
export type BrandSwitchInput = z.infer<typeof brandSwitchInputSchema>;
export const brandSwitchSchema = z.object({ enabled: z.boolean(), since: z.iso.datetime().nullable(), canChange: z.boolean() });
export type BrandSwitch = z.infer<typeof brandSwitchSchema>;

/** What a brand most likely adds next, so a form starts on the right kind; every kind stays open to every brand. */
export const usualItemKind = (channelType: string, industry: string): ItemKind =>
  channelType === 'personal' ? 'topic' : industry === 'fnb' ? 'dish' : serviceIndustries.includes(industry) ? 'service' : 'product';
const serviceIndustries = ['beauty', 'health', 'education', 'travel', 'services'];

/** What the "Làm bài mới" form chooses from. */
export const ideaOptionsSchema = z.object({
  usualKind: itemKindSchema,
  menuItems: z.array(z.object({ id: z.uuid(), name: z.string(), kind: itemKindSchema, priceVnd: z.int().nullable() })),
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), address: z.string() })),
  /** Profile questions still empty that the form asks along the way; leaving them empty does not stop the post. */
  ask: z.array(z.object({ field: z.enum(postFields), question: z.string(), hint: z.string().nullable() })),
});
export type IdeaOptions = z.infer<typeof ideaOptionsSchema>;

const text = (min: number, max: number, message: string) => z.string().trim().min(min, message).max(max, `Tối đa ${max} ký tự.`);

/** Something the brand makes posts about: a dish, product, service or topic. Only its name is required; a topic has no price. */
const itemInputSchema = z.object({
  name: text(1, 120, 'Nhập tên.'),
  kind: itemKindSchema.default('dish'),
  priceVnd: z.int('Giá là số nguyên, tính bằng đồng.').min(1000, 'Giá tối thiểu 1.000 đồng, hoặc để trống.').max(100_000_000, 'Giá quá lớn.').nullable().default(null),
  note: z.string().trim().max(300, 'Tối đa 300 ký tự.').nullable().default(null).transform((value) => value || null),
}).transform((item) => (item.kind === 'topic' ? { ...item, priceVnd: null } : item));

/** Profile answers typed in the new-post form. One already on file is left as it is. */
const postAnswers = z.array(z.object({ field: z.enum(postFields), text: text(1, brandAnswerLimit, 'Nhập câu trả lời.') })).max(postFields.length).optional();

/**
 * A new post the brand asks for. What it is about is picked from the brand's list or typed in. So is the address, which
 * may be left out: the post then names no place. The story is optional too: without it the team asks for one before writing.
 */
export const newIdeaInputSchema = z.object({
  menuItemId: z.uuid().optional(),
  newDish: itemInputSchema.optional(),
  branchId: z.uuid().optional(),
  newBranch: z.object({
    address: text(5, 500, 'Nhập địa chỉ.'),
    areaCode: z.string().trim().min(1, 'Chọn khu vực.').max(80),
  }).optional(),
  topic: text(5, 200, 'Chủ đề cần ít nhất 5 ký tự.'),
  keyMessage: text(10, 300, 'Thông điệp chính cần ít nhất 10 ký tự.'),
  story: z.string().trim().max(2000, 'Tối đa 2000 ký tự.').optional().transform((value) => value || undefined),
  answers: postAnswers,
}).refine((input) => Boolean(input.menuItemId) !== Boolean(input.newDish), { path: ['menuItemId'], message: 'Chọn nội dung cho bài.' })
  .refine((input) => !(input.branchId && input.newBranch), { path: ['branchId'], message: 'Chọn một địa chỉ.' })
  .refine((input) => !input.story || input.story.length >= 20, { path: ['story'], message: 'Câu chuyện cần ít nhất 20 ký tự, hoặc để trống.' });
export type NewIdeaInput = z.infer<typeof newIdeaInputSchema>;

/**
 * "Lên bài giúp mình": the team reads the brand's profile and past posts, then picks the dish, the angle and the message
 * itself. What to post about is sent only when the brand has nothing on file yet; an address may come with it.
 */
export const autoIdeaInputSchema = z.object({ newDish: newIdeaInputSchema.shape.newDish, newBranch: newIdeaInputSchema.shape.newBranch, answers: postAnswers });
export type AutoIdeaInput = z.infer<typeof autoIdeaInputSchema>;
export const ideaSuggestionSchema = z.object({ topic: newIdeaInputSchema.shape.topic, keyMessage: newIdeaInputSchema.shape.keyMessage });
export type IdeaSuggestion = z.infer<typeof ideaSuggestionSchema>;

export const newIdeaResponseSchema = z.object({ ideaId: z.uuid(), scheduledAt: z.iso.datetime() });
export const autoIdeaResponseSchema = newIdeaResponseSchema.extend({ dish: z.string(), topic: z.string() });
export type AutoIdeaResponse = z.infer<typeof autoIdeaResponseSchema>;

/** Kinds of shop inside an industry. The code is what knowledge of the `sub_industry` level is scoped to. */
export const subIndustryLabels: Record<string, Record<string, string>> = {
  fnb: {
    'quan-an': 'Quán ăn', 'nha-hang': 'Nhà hàng', 'ca-phe': 'Cà phê', 'tra-sua': 'Trà sữa, đồ uống',
    'banh-ngot': 'Tiệm bánh', 'an-vat': 'Ăn vặt', 'quan-nhau': 'Quán nhậu', 'bep-online': 'Bếp bán online',
  },
};

/** The "Hồ sơ" screen: what the team knows about a brand and picks posts from. */
export const profileBasicsInputSchema = z.object({
  name: text(1, 120, 'Nhập tên thương hiệu.'), channelType: channelTypeSchema,
  industry: z.string().trim().min(1, 'Chọn ngành.').max(80), subIndustry: z.string().trim().min(1).max(80).nullable(),
  version: z.int().nonnegative(),
});
export type ProfileBasicsInput = z.infer<typeof profileBasicsInputSchema>;
export const profileDishInputSchema = itemInputSchema;
export type ProfileDishInput = z.infer<typeof profileDishInputSchema>;
export const profileAddressInputSchema = newIdeaInputSchema.shape.newBranch.unwrap().extend({ name: text(1, 180, 'Nhập tên địa chỉ.') });
export type ProfileAddressInput = z.infer<typeof profileAddressInputSchema>;
export const profileStoryInputSchema = z.object({ text: text(20, 2000, 'Câu chuyện cần ít nhất 20 ký tự.') });
export type ProfileStoryInput = z.infer<typeof profileStoryInputSchema>;

/** `posts` counts posts made with a dish or address: with any, removing it only hides it from new posts. */
export const profileDishSchema = z.object({ id: z.uuid(), name: z.string(), kind: itemKindSchema, priceVnd: z.int().nullable(), note: z.string().nullable(), posts: z.int(), archived: z.boolean() });
export type ProfileDish = z.infer<typeof profileDishSchema>;
export const profileAddressSchema = z.object({ id: z.uuid(), name: z.string(), address: z.string(), areaCode: z.string(), posts: z.int(), archived: z.boolean() });
export type ProfileAddress = z.infer<typeof profileAddressSchema>;
export const profileStorySchema = z.object({ id: z.uuid(), text: z.string(), usedFor: z.string().nullable() });
export type ProfileStory = z.infer<typeof profileStorySchema>;
/** One question of the profile with what is on file. `proposal` is something the team picked up, waiting for a member's yes. */
export const profileFieldSchema = z.object({
  field: brandFieldSchema, question: z.string(), hint: z.string().nullable(), required: z.boolean(), optional: z.boolean(),
  answer: z.object({ id: z.uuid(), text: z.string(), source: brandAnswerSourceSchema }).nullable(),
  proposal: z.object({ id: z.uuid(), text: z.string(), source: brandAnswerSourceSchema }).nullable(),
});
export type ProfileField = z.infer<typeof profileFieldSchema>;
/** `seenId` is the answer the member was looking at, so an edit never overwrites a newer one unseen. Empty text clears it. */
export const profileAnswerInputSchema = z.object({
  text: z.string().trim().max(brandAnswerLimit, `Tối đa ${brandAnswerLimit} ký tự.`), seenId: z.uuid().nullable(),
}).strict();
export type ProfileAnswerInput = z.infer<typeof profileAnswerInputSchema>;
/** `version` is the voice the member was looking at; 0 when there was none. */
export const profileVoiceInputSchema = z.object({ payload: voicePayloadSchema, version: z.int().nonnegative() }).strict();
export type ProfileVoiceInput = z.infer<typeof profileVoiceInputSchema>;

export const brandProfileSchema = z.object({
  /** The team is reading links a member pasted; what it finds shows up as proposals. */
  readingLinks: z.boolean(),
  canEdit: z.boolean(), name: z.string(), channelType: channelTypeSchema, industry: z.string(), subIndustry: z.string().nullable(), version: z.int(),
  dishes: z.array(profileDishSchema), addresses: z.array(profileAddressSchema), stories: z.array(profileStorySchema),
  fields: z.array(profileFieldSchema), voice: z.object({ version: z.int(), payload: voicePayloadSchema }).nullable(),
});
export type BrandProfile = z.infer<typeof brandProfileSchema>;

/** The six parts of the profile (plan 14.2). */
export const profileParts = [...brandFieldGroups, 'voice'] as const;
export type ProfilePart = (typeof profileParts)[number];
export const profilePartLabels: Record<ProfilePart, string> = {
  facts: 'Dữ kiện', goals: 'Mong muốn và chất liệu', usp: 'Điểm khác biệt', resources: 'Nguồn lực quay', audience: 'Người xem và thị trường', voice: 'Giọng',
};
const voiceCore = ['selfPronoun', 'audiencePronoun', 'greeting', 'language', 'emotion', 'closing'] as const;

/** "Đã có done/total" of each part, and how many of the questions still empty are required. Optional questions are not counted. */
export function profileProgress(profile: BrandProfile): Record<ProfilePart, { done: number; total: number; missing: number }> {
  const count = (checks: boolean[], missing = 0) => ({ done: checks.filter(Boolean).length, total: checks.length, missing });
  const part = (group: (typeof brandFieldGroups)[number], more: boolean[] = []) => {
    const rows = profile.fields.filter((row) => brandFieldGroupOf(row.field) === group);
    return count([...more, ...rows.filter((row) => !row.optional || row.required).map((row) => row.answer !== null)], rows.filter((row) => row.required && !row.answer).length);
  };
  return {
    facts: part('facts', [profile.dishes.some((row) => !row.archived), ...(profile.channelType === 'personal' ? [] : [profile.addresses.some((row) => !row.archived)])]),
    goals: part('goals'), usp: part('usp'), resources: part('resources'), audience: part('audience'),
    voice: count(voiceCore.map((field) => Boolean(profile.voice?.payload[field]))),
  };
}
