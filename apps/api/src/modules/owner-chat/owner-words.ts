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

/** True when `quote` is really in the owner's own messages and says more than "bài đó". */
export function ownerNamedIt(quote: string, ownerMessages: string[]) {
  if (!ownerSaid(quote, ownerMessages)) return false;
  const said = plain(quote);
  const loose = new Set([...vague].map(unmarked));
  const typedPlain = unmarked(said) === said;
  return said.split(' ').some((word) => !vague.has(word) && !(typedPlain && loose.has(word)));
}
