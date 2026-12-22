import { z } from 'zod';

/** What a request to change a post was about (design 7). One request can be about several; `other` is never grouped. */
export const revisionKinds = ['voice', 'length', 'opening', 'wrong_item', 'wrong_detail', 'shots', 'caption', 'other'] as const;
export const revisionKindSchema = z.enum(revisionKinds);
export type RevisionKind = z.infer<typeof revisionKindSchema>;
export const revisionKindLabels: Record<RevisionKind, string> = {
  voice: 'Giọng và cách xưng hô', length: 'Độ dài', opening: 'Câu mở đầu', wrong_item: 'Sai món hoặc sản phẩm', wrong_detail: 'Chi tiết chưa đúng',
  shots: 'Cảnh quay và dựng', caption: 'Caption', other: 'Khác',
};

/** Below these the team proposes nothing (design 7). */
export const revisionsForLesson = 3;
export const revisionWindowDays = 60;
export const postsForLesson = 8;
/** The strategy is looked at again after this long, or after `postsForLesson` more posts with numbers, whichever comes first. */
export const strategyRefreshDays = 30;

/** What the team has learnt so far, beside "Đã thử gì" on the strategy page. */
export const learningSchema = z.object({
  /** Posts whose numbers can be compared with each other, and how many are needed. */
  posts: z.int().nonnegative(), needed: z.int(),
  lessons: z.array(z.object({
    id: z.uuid(), text: z.string(), status: z.enum(['proposed', 'confirmed']), basedOnPosts: z.int().nonnegative(), topics: z.array(z.string()),
    /** The card still waiting for a yes or no. */
    cardId: z.uuid().nullable(),
  })),
});
export type Learning = z.infer<typeof learningSchema>;
