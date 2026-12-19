import { Prisma } from '@prisma/client';
import type { Database } from '../../core/database';
import { addDays, startOfVnDay } from '../assistant/week';
import { searchWords } from './owner-words';

const found = 8;

/**
 * Old messages of one brand, word for word (plan 10.7). Marks are ignored, so "banh cuon" finds "bánh cuốn"; a message
 * must hold most of the words asked for. Best match first, then newest.
 */
export async function searchMessages(database: Database, brandId: string, asked: { words: string | null; from: string | null; to: string | null; except: string }) {
  const words = searchWords(asked.words ?? '');
  const need = Math.ceil(words.length * 0.6);
  return database.$queryRaw<{ id: string; role: string; text: string; createdAt: Date }[]>`
    SELECT id, role, text, created_at AS "createdAt" FROM (
      SELECT m.*, (SELECT count(*) FROM unnest(${words}::text[]) AS word WHERE m.plain ~ ('\\m' || word || '\\M')) AS hits FROM (
        SELECT id, role, text, created_at, lower(unaccent(normalize(text, NFC))) AS plain FROM chat_messages
        WHERE brand_id = ${brandId}::uuid AND role IN ('user', 'assistant') AND card_id IS NULL AND action->>'type' IS DISTINCT FROM 'open_brand' AND id <> ${asked.except}::uuid
        ${asked.from ? Prisma.sql`AND created_at >= ${startOfVnDay(asked.from)}` : Prisma.empty}
        ${asked.to ? Prisma.sql`AND created_at < ${startOfVnDay(addDays(asked.to, 1))}` : Prisma.empty}
      ) m
    ) ranked WHERE hits >= ${need} ORDER BY hits DESC, created_at DESC LIMIT ${found}`;
}
