/** What a web page says, read by code alone. Everything here is somebody else's text: data, never instructions. */
export type PageItem = { name: string; priceVnd: number | null };
export type PageContent = { title: string; description: string; text: string; phone: string | null; hours: string | null; items: PageItem[];
  /** The day the page says it was published, as YYYY-MM-DD, from its head or schema.org data only. */
  published: string | null };

const maxText = 12_000;
const maxTag = 5_000;
const raw = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'textarea', 'select']);
const inline = new Set(['a', 'b', 'i', 'em', 'strong', 'span', 'small', 'u', 'font', 'mark', 'sup', 'sub', 'wbr', 'abbr']);
const marks: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303' };
const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•' };

function decode(text: string) {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,10}));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) {
      const mark = /^([a-z])(grave|acute|circ|tilde)$/i.exec(name);
      return mark ? (mark[1] + marks[mark[2].toLowerCase()]).normalize('NFC') : named[name.toLowerCase()] ?? whole;
    }
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

const publishedKeys = ['article:published_time', 'og:published_time', 'pubdate', 'publishdate', 'publish_date', 'datepublished', 'parsely-pub-date', 'sailthru.date', 'dc.date.issued'];

/**
 * A date as sites write it (2021-01-04T17:48:06+07:00 or 04/01/2021), kept as the day the site means. Text on the page is
 * never read for one: a header there shows today's date. A day that does not exist, or lies ahead, is no date.
 */
export function publishedDay(value: unknown, now = new Date()): string | null {
  if (typeof value !== 'string') return null;
  const iso = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
  const local = /^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(value);
  if (!iso && !local) return null;
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(local![3]), Number(local![2]), Number(local![1])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1995 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || date.getTime() > now.getTime() + 2 * 86_400_000) return null;
  return date.toISOString().slice(0, 10);
}

/** No angle brackets, so a page can never close the block it is quoted in; no control, zero-width or bidi characters. */
const clean = (text: string) => decode(text).normalize('NFC').replace(/</g, '‹').replace(/>/g, '›')
  .replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === '\n' || char === '\t' ? char : '')).replace(/[^\S\n]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim();

const oneLine = (value: unknown, limit: number) => {
  const text = typeof value === 'string' ? clean(value.slice(0, 5_000)).replace(/\n/g, ' ') : '';
  return text.length <= limit ? text : `${text.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
};

function attributes(tag: string) {
  const found: Record<string, string> = {};
  for (const [, name, double, single, bare] of tag.matchAll(/([a-z][\w:-]{0,40})=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) found[name.toLowerCase()] ??= double ?? single ?? bare ?? '';
  return found;
}

const days: [string, string][] = [['Mo', 'T2'], ['Tu', 'T3'], ['We', 'T4'], ['Th', 'T5'], ['Fr', 'T6'], ['Sa', 'T7'], ['Su', 'CN']];
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

function hoursOf(node: Record<string, unknown>) {
  const written = listOf(node.openingHours).filter((row): row is string => typeof row === 'string')
    .map((row) => days.reduce((text, [code, name]) => text.replace(new RegExp(`\\b${code}\\b`, 'g'), name), oneLine(row, 80)));
  if (written.length) return written.slice(0, 7).join('; ');
  const specs = listOf(node.openingHoursSpecification).slice(0, 7).flatMap((row) => {
    const { dayOfWeek, opens, closes } = (row ?? {}) as Record<string, unknown>;
    if (![opens, closes].every((time) => typeof time === 'string' && /^\d{1,2}:\d{2}/.test(time))) return [];
    const open = listOf(dayOfWeek).map((day) => days.find(([code]) => String(day).replace(/^.*\//, '').startsWith(code))?.[1]).filter(Boolean);
    return [`${open.length && open.length < 7 ? open.join(', ') : 'Mỗi ngày'}: ${(opens as string).slice(0, 5)}–${(closes as string).slice(0, 5)}`];
  });
  return specs.join('; ') || null;
}

function itemOf(node: Record<string, unknown>): PageItem | null {
  if (!listOf(node['@type']).some((type) => type === 'Product' || type === 'MenuItem' || type === 'Service')) return null;
  const name = oneLine(node.name, 120);
  if (!name) return null;
  const offer = (listOf(node.offers)[0] ?? {}) as Record<string, unknown>;
  const price = Number(offer.price);
  return { name, priceVnd: offer.priceCurrency === 'VND' && Number.isInteger(price) && price >= 1000 && price <= 100_000_000 ? price : null };
}

/**
 * One pass over the page, always moving forward, so a hostile page costs no more than its length. Not a full HTML
 * parser: it only needs readable text, the head's descriptions and the schema.org data shops publish for search engines.
 */
export function readHtml(html: string, limit = maxText): PageContent {
  const meta: Record<string, string> = {};
  const data: string[] = [];
  const lower = html.toLowerCase().length === html.length ? html.toLowerCase() : html;
  let title = '';
  let body = '';
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    const chunk = html.slice(at, open < 0 ? html.length : open);
    if (body.length < limit * 3) body += chunk;
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const end = html.indexOf('>', open + 1);
    if (end < 0) break;
    const name = /^<\/?([a-z][a-z0-9]{0,15})/.exec(lower.slice(open, open + 20))?.[1] ?? '';
    if (!name && !/[!?/]/.test(html[open + 1] ?? '')) { body += ' '; at = open + 1; continue; }
    const tag = html.slice(open, Math.min(end, open + maxTag));
    at = end + 1;
    if (html[open + 1] !== '/' && (raw.has(name) || name === 'title')) {
      const stop = lower.indexOf(`</${name}`, at);
      // Never closed: the browser would treat the rest as its content too.
      if (stop < 0) break;
      const inside = html.slice(at, Math.min(stop, at + 200_000));
      if (name === 'title') title ||= inside;
      if (name === 'script' && /application\/ld\+json/i.test(tag) && data.length < 10) data.push(inside);
      at = stop;
      continue;
    }
    if (name === 'meta') {
      const { property, name: key, itemprop, content } = attributes(tag);
      const label = (property ?? key ?? itemprop ?? '').toLowerCase();
      if (label && content) meta[label] ??= content;
    }
    if (!inline.has(name)) body += '\n';
  }

  let phone: string | null = null;
  let hours: string | null = null;
  let about = '';
  let published = publishedKeys.map((key) => publishedDay(meta[key])).find(Boolean) ?? null;
  const items: PageItem[] = [];
  const queue: unknown[] = data.flatMap((text) => { try { return [JSON.parse(text) as unknown]; } catch { return []; } });
  for (let seen = 0; queue.length && seen < 500; seen += 1) {
    const node = queue.shift();
    if (Array.isArray(node)) { queue.push(...node.slice(0, 100)); continue; }
    if (!node || typeof node !== 'object') continue;
    const row = node as Record<string, unknown>;
    published ??= publishedDay(row.datePublished);
    const item = itemOf(row);
    if (item && items.length < 10 && !items.some((other) => other.name === item.name)) items.push(item);
    if (!item) {
      const number = oneLine(row.telephone, 30);
      if (/^[+\d][\d\s().-]{7,}$/.test(number)) phone ??= number;
      hours ??= hoursOf(row);
      if (row.telephone || row.address) about ||= oneLine(row.description, 300);
    }
    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item', 'hasMenu', 'hasMenuSection', 'hasMenuItem', 'makesOffer', 'itemOffered']) if (row[key]) queue.push(row[key]);
  }
  return {
    title: oneLine(meta['og:title'] ?? title, 200),
    description: oneLine(meta['og:description'] ?? meta.description ?? '', 300) || about,
    text: clean(body).slice(0, limit), phone, hours, items, published,
  };
}
