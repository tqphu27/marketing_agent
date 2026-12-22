import { z } from 'zod';
import { researchKinds, researchKindSchema } from './research';

/** How a post comes at its subject. A week mixes them, so posts do not all open the same way. */
export const ideaAngles = ['why', 'craft', 'people', 'first', 'behind', 'question'] as const;
export const ideaAngleSchema = z.enum(ideaAngles);
export type IdeaAngle = z.infer<typeof ideaAngleSchema>;
export const ideaAngleLabels: Record<IdeaAngle, string> = {
  why: 'Lý do', craft: 'Cách làm', people: 'Người thật', first: 'Lần đầu', behind: 'Hậu trường', question: 'Hỏi đáp',
};

/** `new`: ready to use. `kept`: the owner wants it, so it goes first. `dropped`: never offered again. `used`: a post was made from it. */
export const ideaBankStatuses = ['new', 'kept', 'dropped', 'used'] as const;
export const ideaBankItemSchema = z.object({
  id: z.uuid(), topic: z.string(), keyMessage: z.string(), about: z.string(), angle: ideaAngleSchema.nullable(), hasStory: z.boolean(), status: z.enum(ideaBankStatuses),
});
export type IdeaBankItemView = z.infer<typeof ideaBankItemSchema>;
export const ideaBankSchema = z.object({ data: z.array(ideaBankItemSchema) });
export const ideaBankChangeSchema = z.object({ status: z.enum(['new', 'kept', 'dropped']) }).strict();
export type IdeaBankChange = z.infer<typeof ideaBankChangeSchema>;

export const maxWeekPosts = 7;
export const defaultWeekPosts = 3;
/** "Soạn kế hoạch tuần". Without a week the team takes the nearest one with enough days left. */
export const weekDraftInputSchema = z.object({
  weekStart: z.iso.date().optional(),
  count: z.int().min(1, 'Chọn ít nhất 1 bài.').max(maxWeekPosts, `Tối đa ${maxWeekPosts} bài mỗi tuần.`).optional(),
  note: z.string().trim().min(3, 'Viết ít nhất 3 ký tự, hoặc để trống.').max(500, 'Tối đa 500 ký tự.').optional(),
  /** Looked into first; the week is drafted once the owner has answered what was found. */
  research: z.array(researchKindSchema).max(researchKinds.length).optional(),
}).strict();
export type WeekDraftInput = z.infer<typeof weekDraftInputSchema>;
/** `drafting`: the team is on it, now or from an earlier request. `waiting`: a card for that week already waits for the owner. */
export const weekDraftResponseSchema = z.object({ status: z.enum(['drafting', 'waiting']), already: z.boolean(), weekStart: z.iso.date(), count: z.int(), cardId: z.uuid().nullable(),
  /** Posts a week in the confirmed strategy; null while it says none. */
  usual: z.int().nullable().default(null),
  /** The week waits for what the team is looking into. */
  researching: z.boolean().default(false),
});
/** Said when a week is asked for with another number of posts than the owner approved; null when they agree. */
export const rhythmNote = (count: number, usual: number | null | undefined) => (usual && usual !== count ? `Nhịp đăng bạn đã duyệt là ${usual} bài mỗi tuần, lần này là ${count} bài.` : null);
export const weekOptionsSchema = z.object({ usual: z.int().nullable() });
export type WeekDraftResponse = z.infer<typeof weekDraftResponseSchema>;
