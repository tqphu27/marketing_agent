import { healthClaimIn, healthClaimMarker, healthClaimWhy } from './health-claims';

// In generated content, price and location are rendered from typed facts in dedicated slots. A story is
// quoted from the owner and a template is written by staff: neither may introduce its own prices, phone
// numbers or street addresses. JavaScript's \b only knows ASCII letters, so word ends use Unicode classes.
const wordEnd = String.raw`(?![\p{L}\p{N}])`;
const wordStart = String.raw`(?<![\p{L}\p{N}])`;
// "đường 50%" is a sugar level in drink orders, not a street.
const notPercent = String.raw`(?![\d.,]*\s*%)`;
const contactOrPrice = new RegExp([
  String.raw`\d[\d., ]*\s*(?:₫|đ|đồng|vnd|k|nghìn|ngàn)${wordEnd}`,
  String.raw`${wordStart}0\d{8,10}(?!\d)`,
  String.raw`(?:địa chỉ|số nhà|tại số|ở số|đường|phố|hẻm|ngõ)\s*\d${notPercent}`,
  String.raw`\d+\s+(?:đường|phố|hẻm|ngõ)${wordEnd}`,
].join('|'), 'iu');
export const hasContactOrPrice = (text: string) => contactOrPrice.test(text.normalize('NFC'));

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The first banned phrase found as a whole word or words, ignoring case. */
export function bannedPhraseIn(text: string, phrases: readonly string[]): string | null {
  const value = text.normalize('NFC');
  for (const phrase of phrases) {
    if (phrase === healthClaimMarker) {
      const claim = healthClaimIn(value);
      if (claim) return claim;
      continue;
    }
    const pattern = new RegExp(`${wordStart}${escape(phrase.normalize('NFC').trim()).replace(/\s+/g, '\\s+')}${wordEnd}`, 'iu');
    if (pattern.test(value)) return phrase;
  }
  return null;
}

/** Why a phrase `bannedPhraseIn` found is refused, to say to the owner. */
export const bannedReason = (phrase: string) => healthClaimIn(phrase) ? healthClaimWhy : 'quảng cáo không được so sánh tuyệt đối khi chưa có bằng chứng';

/** The numbers in a text, without their separators: "35.000đ" gives 35000. */
export const numbersIn = (text: string) => text.normalize('NFC').match(/\d+(?:[.,]\d+)*/g)?.map((value) => value.replace(/[.,]/g, '')) ?? [];

/** Why a team-written line may not be used, in words its writer can act on; null when nothing here stops it. */
export function refusalOf(text: string, bannedPhrases: readonly string[]): string | null {
  if (hasContactOrPrice(text)) return 'có giá, số điện thoại hoặc địa chỉ';
  const banned = bannedPhraseIn(text, bannedPhrases);
  return banned ? `có «${banned}»: ${bannedReason(banned)}` : null;
}

/** A dropped item as its writer reads it. */
export const droppedItem = (name: string, why: string) => `«${name.length > 60 ? `${name.slice(0, 59)}…` : name}»: ${why}`;

