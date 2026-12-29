import type { Prisma } from '@prisma/client';
import { ruleViolation } from '../../core/domain-error';

/**
 * Advertising for beauty and health may not promise a cure or an absolute result. Written as patterns, not single words,
 * so "cam kết đúng giờ" or "100% thảo dược" stay allowed, and so does a sentence saying they promise no such thing.
 */
export const healthIndustries: readonly string[] = ['beauty', 'health'];
/** Stands in a brand's banned phrases for every pattern below; the writers' rules show `healthClaimRule` for it. */
export const healthClaimMarker = '§health-claims';
export const healthClaimRule = 'Không cam kết chữa khỏi hay hiệu quả tuyệt đối (ví dụ «trị dứt điểm», «khỏi hẳn», «hết mụn sau 3 buổi», «cam kết hiệu quả», «an toàn 100%», «không tái phát»), kể cả khi hồ sơ có ghi.';
export const healthClaimWhy = 'quảng cáo làm đẹp, sức khoẻ không được cam kết chữa khỏi hay hiệu quả tuyệt đối';

const condition = '(?:mụn|nám|tàn nhang|sẹo|thâm|đau|viêm|hôi nách|rụng tóc|rạn da|mỡ)';
/** Up to `count` words, never across punctuation. */
const words = (count: number) => `(?:[\\p{L}\\p{M}\\p{N}]+\\s+){0,${count}}?`;
/** The same, stopping at a "không": "cam kết không làm trắng cấp tốc" promises nothing. */
const affirmed = '(?:(?!(?:không|chưa|chẳng)\\s)[\\p{L}\\p{M}\\p{N}]+\\s+){0,2}?';
const start = '(?<![\\p{L}\\p{M}\\p{N}])';
const end = '(?![\\p{L}\\p{M}\\p{N}])';
const patterns = [
  `(?:trị|chữa|hết|khỏi|xoá|xóa|đánh bay|sạch)\\s+${words(2)}dứt điểm`,
  `dứt điểm\\s+${words(1)}${condition}`,
  '(?:chữa|trị)\\s+khỏi',
  'khỏi\\s+(?:hẳn|hoàn toàn)',
  `(?:hết|sạch|khỏi)\\s+(?:hẳn\\s+|sạch\\s+)?${condition}\\s+${words(1)}(?:hẳn|vĩnh viễn|hoàn toàn|(?:chỉ\\s+)?(?:sau|trong)\\s+(?:đúng\\s+)?\\d+\\s*(?:buổi|lần|ngày|tuần|liệu trình))`,
  `(?:triệt|trị|tẩy|sạch|hết\\s+${condition}|trắng da|giảm béo|giảm mỡ)\\s+${words(3)}vĩnh viễn`,
  // Next to the figure only: "trị liệu 100% thảo dược" and "an toàn với 100% nguyên liệu sạch" say something else.
  `(?:khỏi|hiệu quả|thành công|an toàn|(?:trị|chữa|hết|sạch)\\s+${condition})\\s+(?:(?:đến|tới|lên đến|lên tới)\\s+)?100\\s*%`,
  `100\\s*%\\s*(?:khỏi|hiệu quả|thành công|an toàn|sạch mụn|hết\\s+${condition})`,
  '(?:an toàn|hiệu quả)\\s+tuyệt đối',
  'không\\s+(?:bao giờ\\s+|lo\\s+)?tái phát',
  `(?:cam kết|đảm bảo|bảo đảm)\\s+${affirmed}(?:khỏi|hiệu quả|hết\\s+${condition}|(?:trị|chữa)\\s+${condition}|trắng\\s+(?:da|sáng|hồng)|kết quả\\s+(?:rõ|sau|ngay)|giảm\\s+\\d+\\s*(?:kg|ký|cân|cm))`,
  // Said without "cam kết". Tied to a condition, so "khách không quay lại" stays.
  `${condition}\\s+${words(3)}không\\s+(?:bao giờ\\s+)?(?:quay|trở)\\s+lại`,
  `${condition}\\s+${words(2)}(?:biến mất|bay sạch|bay hết)`,
  `(?:đánh bay|sạch bóng|hết sạch|sạch hẳn|bao hết|bao khỏi)\\s+${condition}`,
  '(?:đẹp|trẻ|trắng)\\s+vĩnh viễn|trẻ mãi không già',
  'không\\s+(?:hề\\s+|có\\s+)?tác dụng phụ',
  'chữa\\s+(?:bách|mọi|tất cả)\\s+(?:loại\\s+)?bệnh|thần dược',
].map((source) => new RegExp(`${start}(?:${source})(?:(?<=%)|${end})`, 'giu'));
/** The words just before a claim that turn it into a refusal to claim: "mình không hứa trị dứt điểm". */
const denied = /(?<![\p{L}\p{M}])(?:không|chưa|chẳng|chả|đừng|tránh)(?:\s+(?:ai|thể|dám|hề|được|phải|có|nên|hứa|cam kết|đảm bảo|bảo đảm|nói|là|ghi|quảng cáo|việc|tin|nghĩ))*\s*[«"“]?$/iu;

/** The first cure or absolute-result promise in the text, in the owner's own words, or null. */
export function healthClaimIn(text: string): string | null {
  const value = text.normalize('NFC');
  const matches = patterns.flatMap((pattern) => [...value.matchAll(pattern)].map((match) => ({ index: match.index, end: match.index + match[0].length, words: match[0] })))
    // The longest claim that starts first says the most about what was refused.
    .sort((a, b) => a.index - b.index || b.end - a.end);
  let deniedUpTo = 0;
  let found: { words: string } | null = null;
  for (const match of matches) {
    // "không hứa trị dứt điểm mụn" denies «dứt điểm mụn» inside it too.
    if (match.index < deniedUpTo || denied.test(value.slice(0, match.index).split(/[.,;!?\n]/).pop()!)) { deniedUpTo = Math.max(deniedUpTo, match.end); continue; }
    found = match;
    break;
  }
  return found?.words ?? null;
}

type Db = Pick<Prisma.TransactionClient, 'brand'>;

/** The claim in any of these texts, when the brand is one the rule covers. */
export async function brandHealthClaim(db: Db, brandId: string, ...texts: (string | null | undefined)[]): Promise<string | null> {
  const claim = texts.map((text) => text ? healthClaimIn(text) : null).find(Boolean);
  if (!claim) return null;
  const brand = await db.brand.findUnique({ where: { id: brandId }, select: { industry: true } });
  return brand?.industry && healthIndustries.includes(brand.industry) ? claim : null;
}

/** Keeps a claim out of the profile, naming the words and why. */
export async function refuseHealthClaim(db: Db, brandId: string, ...texts: (string | null | undefined)[]) {
  const claim = await brandHealthClaim(db, brandId, ...texts);
  if (claim) throw ruleViolation('HEALTH_CLAIM', `Đội chưa lưu được vì có «${claim}»: ${healthClaimWhy}. Bạn viết lại theo quy trình, thời gian hay trải nghiệm thật, không hứa kết quả nhé.`);
}

type Told = { bannedPhrases: string[]; answers?: { field: string; text: string }[]; memory?: { text: string }[] };

/**
 * The knowledge a covered brand's post is written and checked with: the rule in force and no earlier promise among what
 * the writer is told. Applied to a run's snapshot too, so a post started before the rule is held to it.
 */
export function underHealthRule<T extends Told>(knowledge: T, industry: string | null): T {
  if (!industry || !healthIndustries.includes(industry)) return knowledge;
  return {
    ...knowledge,
    bannedPhrases: knowledge.bannedPhrases.includes(healthClaimMarker) ? knowledge.bannedPhrases : [...knowledge.bannedPhrases, healthClaimMarker],
    ...(knowledge.answers ? { answers: knowledge.answers.filter((row) => row.field === 'facts.avoid' || !healthClaimIn(row.text)) } : {}),
    ...(knowledge.memory ? { memory: knowledge.memory.filter((row) => !healthClaimIn(row.text)) } : {}),
  };
}
