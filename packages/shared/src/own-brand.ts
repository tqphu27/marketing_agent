import { z } from 'zod';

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

export const myBrandCreateSchema = z.object({ name: z.string().trim().min(1, 'Nhập tên quán.').max(120) });

/** What the "Làm bài mới" form chooses from. */
export const ideaOptionsSchema = z.object({
  menuItems: z.array(z.object({ id: z.uuid(), name: z.string(), priceVnd: z.int() })),
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), address: z.string() })),
});
export type IdeaOptions = z.infer<typeof ideaOptionsSchema>;

const text = (min: number, max: number, message: string) => z.string().trim().min(min, message).max(max, `Tối đa ${max} ký tự.`);

/**
 * A new post the brand asks for. The dish and the address are picked from the brand's lists, or typed in once when
 * the brand has none yet. The story is optional: without it the team asks for one before writing.
 */
export const newIdeaInputSchema = z.object({
  menuItemId: z.uuid().optional(),
  newDish: z.object({
    name: text(1, 120, 'Nhập tên món.'),
    priceVnd: z.int('Giá là số nguyên, tính bằng đồng.').min(1000, 'Nhập giá, tối thiểu 1.000 đồng.').max(100_000_000, 'Giá quá lớn.'),
  }).optional(),
  branchId: z.uuid().optional(),
  newBranch: z.object({
    address: text(5, 500, 'Nhập địa chỉ quán.'),
    areaCode: z.string().trim().min(1, 'Chọn khu vực.').max(80),
  }).optional(),
  topic: text(5, 200, 'Chủ đề cần ít nhất 5 ký tự.'),
  keyMessage: text(10, 300, 'Thông điệp chính cần ít nhất 10 ký tự.'),
  story: z.string().trim().max(2000, 'Tối đa 2000 ký tự.').optional().transform((value) => value || undefined),
}).refine((input) => Boolean(input.menuItemId) !== Boolean(input.newDish), { path: ['menuItemId'], message: 'Chọn một món.' })
  .refine((input) => Boolean(input.branchId) !== Boolean(input.newBranch), { path: ['branchId'], message: 'Chọn địa chỉ quán.' })
  .refine((input) => !input.story || input.story.length >= 20, { path: ['story'], message: 'Câu chuyện cần ít nhất 20 ký tự, hoặc để trống.' });
export type NewIdeaInput = z.infer<typeof newIdeaInputSchema>;

/**
 * "Lên bài giúp mình": the team reads the brand's profile and past posts, then picks the dish, the angle and the message
 * itself. The dish or address is sent only when the brand has none yet.
 */
export const autoIdeaInputSchema = z.object({ newDish: newIdeaInputSchema.shape.newDish, newBranch: newIdeaInputSchema.shape.newBranch });
export type AutoIdeaInput = z.infer<typeof autoIdeaInputSchema>;
export const ideaSuggestionSchema = z.object({ topic: newIdeaInputSchema.shape.topic, keyMessage: newIdeaInputSchema.shape.keyMessage });
export type IdeaSuggestion = z.infer<typeof ideaSuggestionSchema>;

export const newIdeaResponseSchema = z.object({ ideaId: z.uuid(), scheduledAt: z.iso.datetime() });
export const autoIdeaResponseSchema = newIdeaResponseSchema.extend({ dish: z.string(), topic: z.string() });
export type AutoIdeaResponse = z.infer<typeof autoIdeaResponseSchema>;
