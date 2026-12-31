/**
 * Checks on what the owner typed, done by code so they do not rest on the model (plan 10.2): a message meant for another
 * brand of the same account, and whether the owner really named a post.
 */
const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const unmarked = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/** Whole words only. Marks are ignored only when the owner typed without any ("banh cuon"), so "trả" is never "trà". */
function mentions(text: string, name: string) {
  const [said, wanted] = [plain(text), plain(name)];
  if (!wanted) return false;
  if (` ${said} `.includes(` ${wanted} `)) return true;
  return unmarked(said) === said && ` ${said} `.includes(` ${unmarked(wanted)} `);
}

const words = (name: string) => plain(name).split(' ').filter(Boolean).length;

export type BrandWords = { id: string; name: string; dishes: string[] };

/**
 * The other brand a message seems meant for: it names that brand, or a dish only that brand sells. Null when the open
 * brand is named too, or when the open brand has no menu to compare with.
 */
export function wrongBrandOf(text: string, current: BrandWords, others: BrandWords[]): BrandWords | null {
  if (mentions(text, current.name)) return null;
  // A one-word name ("Mai") is also an ordinary word, so it counts only after "quán", "kênh", "tiệm" or "bên".
  const named = others.find((brand) => words(brand.name) > 1
    ? mentions(text, brand.name)
    : ['quán', 'kênh', 'tiệm', 'bên'].some((lead) => mentions(text, `${lead} ${brand.name}`)));
  if (named) return named;
  if (!current.dishes.length) return null;
  const own = [current.name, ...current.dishes].map(plain);
  const sharesName = (dish: string) => own.some((name) => ` ${name} `.includes(` ${dish} `) || ` ${dish} `.includes(` ${name} `));
  const hits = others.flatMap((brand) => brand.dishes
    .filter((dish) => words(dish) > 1 && mentions(text, dish) && !sharesName(plain(dish)))
    .map((dish) => ({ brand, size: dish.length })));
  return hits.sort((a, b) => b.size - a.size)[0]?.brand ?? null;
}

/** The one name equal to `said`, marks ignored only when that still leaves a single match. */
export function pickByName<T>(said: string, items: T[], nameOf: (item: T) => string): T | null {
  const exact = items.filter((item) => plain(nameOf(item)) === plain(said));
  if (exact.length) return exact[0];
  const loose = items.filter((item) => unmarked(plain(nameOf(item))) === unmarked(plain(said)));
  return loose.length === 1 ? loose[0] : null;
}

/** Words that point at a post without saying which one. */
const vague = new Set(('bài video clip caption kịch bản nội dung kế hoạch cái con đó này kia ấy nọ đấy đây hôm trước nãy vừa rồi mới sửa đổi viết lại làm xem '
  + 'giúp cho chị anh em mình bạn tôi đội nhé nha với ạ đi của là thì tuần').split(' '));

export const ownerSaid = (quote: string, ownerMessages: string[]) =>
  Boolean(plain(quote)) && ownerMessages.some((text) => ` ${plain(text)} `.includes(` ${plain(quote)} `));

/** True when nearly every word of `text` (or the given share) is in `sources`: spelling may be fixed, nothing may be added. */
export function wordsFrom(text: string, sources: string[], share = 0.85) {
  const known = new Set(sources.flatMap((source) => unmarked(plain(source)).split(' ')));
  const said = unmarked(plain(text)).split(' ').filter(Boolean);
  return said.length > 0 && said.filter((word) => known.has(word)).length / said.length >= share;
}

/** The words to look for in old messages, without marks. */
export const searchWords = (text: string) => [...new Set(unmarked(plain(text)).split(' ').filter(Boolean))];

const units: Record<string, number> = { k: 1e3, nghìn: 1e3, nghin: 1e3, ngàn: 1e3, ngan: 1e3, tr: 1e6, triệu: 1e6, trieu: 1e6 };
/** Every number the owner wrote, as they mean it: "1.250", "12,5k", "1k2", "3 nghìn". */
export function ownerNumbers(texts: string[]) {
  const said = new Set<number>();
  for (const text of texts) {
    for (const [, digits, unit, rest] of text.normalize('NFC').toLowerCase().matchAll(/(\d{1,3}(?:[.,]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)(?:\s*(nghìn|nghin|ngàn|ngan|triệu|trieu|tr|k)(\d{1,3})?(?![\p{L}\p{N}]))?/gu)) {
      const grouped = /^\d{1,3}([.,]\d{3})+$/.test(digits) && !unit;
      const value = Number(grouped ? digits.replace(/[.,]/g, '') : digits.replace(',', '.'));
      const size = unit ? units[unit] : 1;
      said.add(Math.round(value * size + (rest ? Number(rest) * size / 10 ** rest.length : 0)));
    }
  }
  return said;
}

const bareLink = (link: string) => link.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.,;!?)]+$/, '');

/** The link as the owner sent it, with a scheme; null when it is not in their own messages, so none is ever made up. */
export function ownerLink(link: string, ownerMessages: string[]): string | null {
  const wanted = bareLink(link);
  const sent = ownerMessages.flatMap((text) => text.split(/[\s<>"']+/)).map((word) => word.replace(/^[(]+|[.,;!?)]+$/g, '')).find((word) => wanted.includes('.') && bareLink(word) === wanted);
  return sent ? (/^https?:\/\//i.test(sent) ? sent : `https://${sent}`) : null;
}

/** True when `quote` is really in the owner's own messages and says more than "bài đó". */
export function ownerNamedIt(quote: string, ownerMessages: string[]) {
  if (!ownerSaid(quote, ownerMessages)) return false;
  const said = plain(quote);
  const loose = new Set([...vague].map(unmarked));
  const typedPlain = unmarked(said) === said;
  return said.split(' ').some((word) => !vague.has(word) && !(typedPlain && loose.has(word)));
}

const writeRequest = /(?<![\p{L}\p{M}])(?:viết|làm|soạn|lên|tạo|ra)\s+(?:(?:giúp|hộ|giùm|cho)\s+(?:mình|tôi|em|chị|anh|quán|shop)?\s*)?(?:[\p{L}\p{M}\p{N}]+\s+){0,3}?(?:caption|bài|video|clip|content|kịch bản|status)(?![\p{L}\p{M}])/iu;
const profileChange = /(?<![\p{L}\p{M}])(?:(?:đổi|sửa|cập nhật|tăng|hạ|chỉnh)\s+(?:lại\s+)?giá|giá mới|lên giá|từ\s+(?:nay|giờ|hôm nay|mai|tuần|tháng)|hồ sơ|(?:bây giờ|giờ)\s+(?:giá|là|bán))(?![\p{L}\p{M}])/iu;

/** "Viết caption ghi bún bò 25 nghìn": a price inside a request for a post is what to write, not a new price on file. */
export const onlyAsksForPost = (text: string) => writeRequest.test(text.normalize('NFC')) && !profileChange.test(text.normalize('NFC'));

const advice = /(?<![\p{L}\p{M}])(?:(?:nên|cần|phải)\s+(?:bắt đầu\s+)?(?:(?:làm|đăng|quay|viết)\s+)?(?:[\p{L}\p{M}\p{N}]+\s+){0,4}?(?:gì|nào|sao|thế nào)|(?:làm|đăng|quay)\s+(?:bài\s+|video\s+)?(?:về\s+)?gì\s+(?:trước|bây giờ|được|thì)|bắt đầu\s+(?:từ đâu|thế nào|sao)|có nên)(?![\p{L}\p{M}])/iu;
const doIt = /(?<![\p{L}\p{M}])(?:(?:làm|lên|viết|soạn|tạo|quay)\s+(?:luôn|giúp|hộ|giùm|cho)|(?:làm|lên|viết|soạn|tạo)\s+(?:\d+|một|hai|ba)\s+(?:bài|video)|(?:làm|lên|soạn)\s+(?:bài|video|kế hoạch|lịch)\s+(?:[\p{L}\p{M}\p{N}]+\s+){0,5}?(?:đi|nhé|nha)|đội (?:tự|chọn))(?![\p{L}\p{M}])/iu;

/** "Giờ nên bắt đầu làm bài gì?": asking what to do, with nothing asked to be made. */
export const asksWhatToDo = (text: string) => advice.test(text.normalize('NFC')) && !doIt.test(text.normalize('NFC'));

