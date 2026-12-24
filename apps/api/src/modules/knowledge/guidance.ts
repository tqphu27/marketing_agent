import type { KnowledgeLevel, KnowledgeRef } from '@campaign/shared';
import type { BuiltPrompt } from './context-builder';

/** One piece of knowledge as a writer reads it, with the version it came from. */
export type GuidanceItem = { text: string; ref: KnowledgeRef };
/** What decides whether a piece suits a task: its group, its tier, and whether it was written for this channel type or line of work. */
export type GuidanceCandidate = GuidanceItem & { group?: 'mindset' | 'strategy' | 'script' | 'feedback'; forChannel: boolean; forStream: boolean };

export type GuidanceTask = 'script' | 'caption' | 'shoot' | 'idea' | 'strategy';
/**
 * What each task takes from the principles. `main` groups are about the task itself; `also` groups hold advice for every
 * task, of which only the pieces that speak of this one (`about`) are taken. Few on purpose: a page of advice drowns the brief.
 */
const tasks: Record<GuidanceTask, { main: string[]; also: string[]; about: string[]; limit: number }> = {
  script: { main: ['script'], also: ['mindset', 'feedback'], about: ['hook', 'flow', 'kịch bản', 'thông điệp', 'key chính', 'chi tiết', 'nhân vật', 'một video'], limit: 8 },
  caption: { main: [], also: ['mindset', 'feedback'], about: ['thông điệp', 'nhớ', 'khách hàng', 'giọng', 'truyền thông'], limit: 4 },
  shoot: { main: [], also: ['mindset', 'feedback'], about: ['quay', 'bối cảnh', 'hiện trường', 'nguồn lực', 'concept'], limit: 4 },
  idea: { main: ['strategy'], also: ['mindset'], about: ['ý tưởng', 'chủ đề', 'khán giả', 'chất liệu', 'khai thác', 'mối quan tâm', 'thông điệp'], limit: 6 },
  strategy: { main: ['strategy'], also: ['mindset'], about: ['mục tiêu', 'khoảng trống', 'khách hàng', 'usp', 'keywin', 'điểm mạnh', 'mối quan tâm'], limit: 8 },
};
const tier: Record<KnowledgeLevel, number> = { system: 0, industry: 1, sub_industry: 2, brand: 3 };

/** Narrower knowledge first, then what was written for this kind of channel, then by key, so the same store always gives the same prompt. */
const closest = (a: GuidanceCandidate, b: GuidanceCandidate) => tier[b.ref.level] - tier[a.ref.level]
  || Number(b.forChannel) - Number(a.forChannel) || a.ref.key.localeCompare(b.ref.key);
const plain = ({ text, ref }: GuidanceCandidate): GuidanceItem => ({ text, ref });

/** The few principles that suit a task. Nothing in the store, or nothing that suits, gives an empty list and the task goes on without. */
export function principlesFor(task: GuidanceTask, principles: GuidanceCandidate[]): GuidanceItem[] {
  const { main, also, about, limit } = tasks[task];
  return principles.flatMap((item) => {
    const text = item.text.normalize('NFC').toLocaleLowerCase('vi-VN');
    const hits = about.filter((word) => text.includes(word)).length;
    // One with no group says nothing of where it belongs, so its words decide.
    const fits = item.group && main.includes(item.group) ? 2 : (!item.group || also.includes(item.group)) && hits ? 1 : 0;
    return fits ? [{ item, score: fits * 10 + hits + Number(item.forStream) }] : [];
  }).sort((a, b) => tier[b.item.ref.level] - tier[a.item.ref.level] || b.score - a.score || closest(a.item, b.item)).slice(0, limit).map((row) => plain(row.item));
}

export const closestFew = (items: GuidanceCandidate[], limit: number) => [...items].sort(closest).slice(0, limit).map(plain);

/** The block of principles for a task that is no step of a post. */
export const guidanceBlock = (items: GuidanceItem[] | undefined) => items?.length
  ? ['Nguyên tắc của đội, dùng khi hợp với thương hiệu này:', ...items.map((item) => `- ${item.text.replace(/\n/g, '\n  ')}`)].join('\n') : null;

/** Such a task has no run to keep refs on, so the versions it read go with what the call or the waiting task records as read. */
export const recordingRefs = (built: BuiltPrompt, items: GuidanceItem[] | undefined): BuiltPrompt =>
  ({ ...built, reads: [...built.reads, ...(items ?? []).map(({ ref }) => `${ref.key}@v${ref.version}`)] });
