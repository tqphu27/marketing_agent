import { Prisma } from '@prisma/client';
import type { Database } from '../../core/database';
import { addDays, startOfVnDay, vnDate } from '../assistant/week';
import type { ChatArchive } from './chat-archive';
import { searchWords } from './owner-words';

const found = 8;
type Criteria = {
  words: string | null; from: string | null; to: string | null; except: string;
  subject?: { type: string; id: string } | null;
};
type Match = { id: string; role: string; text: string; createdAt: Date; hits: number };

/**
 * Old messages of one brand, word for word (plan 10.7). Marks are ignored, so "banh cuon" finds "bánh cuốn"; a message
 * must hold most of the words asked for. Best match first, then newest.
 */
export async function searchMessages(database: Database, archive: ChatArchive, brandId: string, asked: Criteria) {
  const words = searchWords(asked.words ?? '');
  const need = Math.ceil(words.length * 0.6);
  const matchingScope = Prisma.sql`
    brand_id = ${brandId}::uuid AND role IN ('user', 'assistant') AND card_id IS NULL
    AND action->>'type' IS DISTINCT FROM 'open_brand' AND id <> ${asked.except}::uuid
    ${asked.subject ? Prisma.sql`AND ((subject_type IS NULL AND subject_id IS NULL) OR (subject_type = ${asked.subject.type} AND subject_id = ${asked.subject.id}::uuid))` : Prisma.empty}
    ${asked.from ? Prisma.sql`AND created_at >= ${startOfVnDay(asked.from)}` : Prisma.empty}
    ${asked.to ? Prisma.sql`AND created_at < ${startOfVnDay(addDays(asked.to, 1))}` : Prisma.empty}`;
  const [recent, keys] = await Promise.all([
    database.$queryRaw<Match[]>`
      SELECT id, role, text, created_at AS "createdAt", hits FROM (
        SELECT m.*, (SELECT count(*)::int FROM unnest(${words}::text[]) AS word WHERE m.plain ~ ('\\m' || word || '\\M')) AS hits FROM (
          SELECT id, role, text, created_at, lower(unaccent(normalize(text, NFC))) AS plain FROM chat_messages
          WHERE archive_key IS NULL AND ${matchingScope}
        ) m
      ) ranked WHERE hits >= ${need} ORDER BY hits DESC, created_at DESC LIMIT ${found}`,
    database.$queryRaw<{ archiveKey: string }[]>`
      SELECT DISTINCT archive_key AS "archiveKey" FROM chat_messages WHERE archive_key IS NOT NULL AND ${matchingScope}
      ORDER BY archive_key DESC`,
  ]);
  let results = recent;
  const ordered = (left: Match, right: Match) => right.hits - left.hits || right.createdAt.getTime() - left.createdAt.getTime();
  for (const { archiveKey } of keys) {
    // A full page of perfect matches from newer months cannot be improved by older months.
    const oldest = results.at(-1);
    if (results.length === found && oldest?.hits === words.length && vnDate(oldest.createdAt).slice(0, 7) > archiveKey.split('/')[2]) break;
    const rows = await database.$queryRaw<Omit<Match, 'hits'>[]>`
      SELECT id, role, text, created_at AS "createdAt" FROM chat_messages WHERE archive_key = ${archiveKey} AND ${matchingScope}`;
    const stored = await archive.hydrate(brandId, rows.map((row) => ({ ...row, archiveKey })));
    const matches = stored.flatMap((row) => {
      const normalized = new Set(searchWords(row.text));
      const hits = words.filter((word) => normalized.has(word)).length;
      return hits >= need ? [{ ...row, hits }] : [];
    });
    results = [...results, ...matches].sort(ordered).slice(0, found);
  }
  return results;
}
