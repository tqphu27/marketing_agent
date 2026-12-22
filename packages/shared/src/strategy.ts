import { z } from 'zod';
import { learningSchema } from './learning';

/**
 * A brand's strategy (design section 3): one page of decisions on top of the profile. Seven sections are stored, each
 * with its own history; the eighth, voice, only points to the shop's voice and what to avoid, which already have a home.
 */
export const strategySections = ['goal', 'audience', 'position', 'pillars', 'rhythm', 'tried', 'assumptions'] as const;
export const strategySectionSchema = z.enum(strategySections);
export type StrategySection = z.infer<typeof strategySectionSchema>;
export const strategySectionLabels: Record<StrategySection | 'voice', string> = {
  goal: 'Mục tiêu 90 ngày', audience: 'Khách mục tiêu', position: 'Định vị', pillars: 'Trụ cột nội dung', voice: 'Giọng và điều cấm',
  rhythm: 'Nhịp đăng', tried: 'Đã thử gì, kết quả', assumptions: 'Điều đội đang đoán',
};
/** What an empty section will hold, in one line. */
export const strategySectionHints: Record<StrategySection, string> = {
  goal: 'Ba tháng tới muốn thấy gì thay đổi, đo bằng gì.', audience: 'Hai, ba nhóm người xem: ai, cần gì, ở đâu.', position: 'Khác nơi khác ở điểm nào, có gì chứng minh.',
  pillars: 'Ba đến năm mảng nội dung và tỉ lệ mỗi mảng.', rhythm: 'Mỗi tuần mấy bài, kênh nào, ngày nào.', tried: 'Bài nào khách thích, bài nào không.',
  assumptions: 'Những điều đội chưa chắc và sẽ hỏi bạn dần.',
};

/** Who reads a confirmed section (design 3.5). `plan`: picking posts; `words`: script and caption; the chat reads all. */
export type StrategyUse = 'plan' | 'words' | 'chat';
const readBy: Record<Exclude<StrategyUse, 'chat'>, readonly StrategySection[]> = {
  plan: ['goal', 'pillars', 'rhythm', 'tried'], words: ['audience', 'position', 'tried'],
};
export const strategyReadBy = (section: StrategySection, use: StrategyUse) => use === 'chat' || readBy[use].includes(section);

export const strategyBodyLimit = 1200;
/** A proposal nobody answered by then is no longer offered; it stays in the history. */
export const strategyWaitDays = 14;
/** `superseded`: a newer version took its place. */
export const strategyStatusSchema = z.enum(['proposed', 'confirmed', 'rejected', 'superseded']);

export const strategySourceTypeSchema = z.enum(['owner', 'research', 'metric', 'lesson']);
export type StrategySourceType = z.infer<typeof strategySourceTypeSchema>;
export const strategySourceLabels: Record<StrategySourceType, string> = { owner: 'Từ bạn', research: 'Từ tìm hiểu thêm', metric: 'Từ số liệu', lesson: 'Từ bài học' };
/** `ref`: what it came from, such as a profile answer's id. `quote`: its own words. */
export const strategySourceSchema = z.object({ type: strategySourceTypeSchema, ref: z.string().max(100), quote: z.string().max(300).optional() });
export type StrategySource = z.infer<typeof strategySourceSchema>;

const percentTotal = (rows: readonly { percent: number }[]) => rows.reduce((sum, row) => sum + row.percent, 0);
export const pillarSchema = z.object({
  name: z.string().trim().min(2).max(60), percent: z.int().min(1).max(100),
  purpose: z.string().trim().min(2).max(160), angles: z.array(z.string().trim().min(2).max(80)).max(4),
});
export type Pillar = z.infer<typeof pillarSchema>;
export const minPillars = 3;
export const maxPillars = 5;
export const percentsAddUp = (percents: readonly number[]) => percents.reduce((sum, value) => sum + value, 0) === 100;
export const pillarsSchema = z.array(pillarSchema).min(minPillars, `Cần từ ${minPillars} trụ cột.`).max(maxPillars, `Tối đa ${maxPillars} trụ cột.`)
  .refine((rows) => percentTotal(rows) === 100, 'Tỉ lệ các trụ cột phải cộng đúng 100%.');

/** Any positive shares as whole percents that add up to exactly 100, each at least 1. */
export function sharePercents(shares: readonly number[]): number[] {
  const total = shares.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (!shares.length) return [];
  const exact = shares.map((value) => (total ? (Math.max(0, value) / total) * 100 : 100 / shares.length));
  const whole = exact.map((value) => Math.max(1, Math.floor(value)));
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let left = 100 - whole.reduce((sum, value) => sum + value, 0), at = 0; left > 0; left -= 1, at += 1) whole[order[at % order.length].index] += 1;
  while (whole.reduce((sum, value) => sum + value, 0) > 100) whole[whole.indexOf(Math.max(...whole))] -= 1;
  return whole;
}

export const pillarsText = (pillars: readonly Pillar[]) => pillars
  .map((row) => `${row.name} (${row.percent}%): ${row.purpose}${/[.!?…]$/.test(row.purpose) ? '' : '.'}${row.angles.length ? ` Góc kể: ${row.angles.join(', ')}.` : ''}`).join('\n');

/**
 * Something the team is not sure of. `guess`: it wrote this down without proof; `gap`: a section it left empty. The
 * chat asks `question` on another day; the answer goes to the brand's notes and closes the item.
 */
export const assumptionSchema = z.object({
  id: z.uuid(), kind: z.enum(['guess', 'gap']), section: strategySectionSchema.nullable(),
  text: z.string().trim().min(2).max(240), question: z.string().trim().min(5).max(240), status: z.enum(['open', 'answered']),
});
export type Assumption = z.infer<typeof assumptionSchema>;
export const maxAssumptions = 6;
export const assumptionsText = (items: readonly Assumption[]) => items.map((row) => `- ${row.text}`).join('\n');

/** The part of a section code works with; `body` is always its text. */
export const strategyDataSchema = z.object({
  pillars: pillarsSchema.optional(), assumptions: z.array(assumptionSchema).max(maxAssumptions).optional(),
  /** Of `rhythm`: how many posts a week, used when the owner does not say. */
  perWeek: z.int().min(1).max(7).optional(),
});
export type StrategyData = z.infer<typeof strategyDataSchema>;

/** Sections the chat asks about once the profile is complete, while they are empty (design 4). */
export const askedSections = ['goal', 'tried'] as const satisfies readonly StrategySection[];
export const askedSectionSchema = z.enum(askedSections);
export type AskedSection = z.infer<typeof askedSectionSchema>;
/** Used until a question for the section is published in the store. */
export function strategyQuestion(section: AskedSection, channelType: string) {
  if (section === 'goal') return 'Ba tháng tới bạn muốn thấy điều gì thay đổi? Đo bằng gì?';
  return channelType === 'personal' ? 'Bạn từng đăng kiểu nào mà người xem có phản ứng?' : 'Bạn từng đăng kiểu nào mà khách có phản ứng?';
}

const iso = z.iso.datetime({ offset: true });
export const strategyVersionSchema = z.object({
  id: z.uuid(), body: z.string(), pillars: pillarsSchema.nullable(), sources: z.array(strategySourceTypeSchema), reason: z.string().nullable(),
  at: iso, byName: z.string().nullable(), isDemo: z.boolean(),
});
export type StrategyVersion = z.infer<typeof strategyVersionSchema>;
export const brandStrategySchema = z.object({
  brandName: z.string(), canEdit: z.boolean(),
  sections: z.array(z.object({ section: strategySectionSchema, confirmed: strategyVersionSchema.nullable(), proposed: strategyVersionSchema.nullable() })),
  /** The eighth section, read from where it lives. */
  voice: z.object({ text: z.string().nullable(), avoid: z.string().nullable() }),
  /** Needed profile fields still empty: the team drafts nothing until there are none. */
  missing: z.int().nonnegative(),
  drafting: z.boolean(),
  /** Whether the team can draft now, for the button. */
  canDraft: z.boolean(),
  /** The card with the waiting sections, where the percents can be changed. */
  cardId: z.uuid().nullable(),
  learning: learningSchema,
});
export type BrandStrategy = z.infer<typeof brandStrategySchema>;
export const strategyConfirmInputSchema = z.object({ ids: z.array(z.uuid()).min(1).max(strategySections.length) }).strict();
export type StrategyConfirmInput = z.infer<typeof strategyConfirmInputSchema>;

/** The staff's view across brands: for each section, brands that confirmed it, are being asked, or left it past its date. */
export const strategyOverviewSchema = z.array(z.object({ section: strategySectionSchema, confirmed: z.int(), waiting: z.int(), overdue: z.int() }));
