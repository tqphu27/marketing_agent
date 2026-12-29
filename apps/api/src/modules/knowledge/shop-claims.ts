/**
 * A written post may not say how a shop works when the shop never said so ("ở đây không bẻ cổ"). Meaning cannot be checked
 * by code, so only two signs together are: the sentence speaks of the shop itself, and it names a practice in one of the
 * shapes below. What passes: a claim worded another way, one that never says "ở đây" or "bên mình", and any claim that is
 * neither a refusal, a "chỉ", nor a "tự làm". The owner reading the post stays the last check.
 */
export const shopClaimRule = 'Không khẳng định cách làm, cam kết hay điểm riêng của chính thương hiệu (ví dụ «ở đây không…», «bên mình chỉ dùng…», «quán tự rang…») khi hồ sơ hay lời họ kể không nói vậy. Điều tìm được về ngành là chuyện của nơi khác, không phải của họ.';
export const shopClaimWhy = 'nói về cách làm của bạn mà hồ sơ và chuyện bạn kể chưa ghi';

const start = '(?<![\\p{L}\\p{M}\\p{N}])';
const end = '(?![\\p{L}\\p{M}\\p{N}])';
const refusal = '(?:không|chẳng|chưa bao giờ|nói không với)';
/** The sentence is about this shop: it says so, or "mình" is the one refusing. */
const ourselves = `(?:ở đây|tại đây|(?:quán|tiệm|spa|lớp|shop|bên|tụi|bọn|chúng) (?:mình|em|tôi)|(?:ở|tại) (?:quán|tiệm|spa|shop)|(?<!(?:cho|giúp|của|bạn|nhà) )mình(?= (?:không|chẳng|chỉ|tự)${end}))`;
/** Things a business does to or for its customer, across industries. */
const deeds = '(?:sử dụng|dùng|bẻ|vặn|nặn|ép|chèo kéo|mời mua|bán|pha|thêm|trộn|tẩm|phụ thu|thu thêm|tính thêm|bắt|giục|đuổi|chép|chấm điểm|so sánh|mắng)';
const made = '(?:rang|xay|ủ|nấu|phơi|trồng|muối|may|nướng|ngâm|sấy)';
/** `about`: saying it of something else is another claim, so the thing it is done to has to be told too. */
const claims: { pattern: string; lead: string; about: boolean }[] = [
  { pattern: `${refusal}\\s+(?:bao giờ\\s+|hề\\s+|có\\s+|tự ý\\s+)?(${deeds})`, lead: '(?:không|chẳng|chưa|đừng|tránh)', about: true },
  { pattern: `chỉ\\s+(${deeds})`, lead: 'chỉ', about: true },
  { pattern: `tự\\s+(?:tay\\s+)?(${made})`, lead: 'tự', about: false },
];
/** Words after the deed that do not say what it is done to. */
const vague = new Set(['khách', 'con', 'bé', 'bạn', 'ai', 'gì', 'thêm', 'đâu', 'và', 'hay', 'khi', 'nhé', 'đồ']);

const sentences = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi-VN').match(/[^.!?\n]+[.!?]*/g) ?? [];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first sentence saying how the shop works that nothing it told (`told`) says too, or null. A question claims nothing. */
export function shopClaimIn(text: string, told: readonly (string | null | undefined)[], brandName?: string | null): string | null {
  const name = brandName?.trim().normalize('NFC').toLocaleLowerCase('vi-VN');
  const us = new RegExp(`${start}(?:${ourselves}${name ? `|${escape(name)}` : ''})${end}`, 'u');
  const known = told.flatMap((row) => sentences(row ?? ''));
  for (const sentence of sentences(text)) {
    if (sentence.trimEnd().endsWith('?') || !us.test(sentence)) continue;
    for (const { pattern, lead, about } of claims) {
      for (const match of sentence.matchAll(new RegExp(`${start}${pattern}${end}(?:\\s+([\\p{L}\\p{M}]+))?`, 'gu'))) {
        const [, deed, object] = match;
        const same = new RegExp(`${start}${lead}${end}[^,;]{0,30}?${start}${deed}${end}`, 'u');
        const backed = known.some((row) => same.test(row) && (!about || !object || vague.has(object) || new RegExp(`${start}${object}${end}`, 'u').test(row)));
        if (!backed) return sentence.trim();
      }
    }
  }
  return null;
}
