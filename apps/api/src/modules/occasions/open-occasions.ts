import type { Prisma } from '@prisma/client';

/** One a post may be about. `endsOn` is the last day such a post still makes sense. */
export type OpenOccasion = { name: string; startsOn: string; endsOn: string; note: string };

/** The nearest ones are enough for one call. */
const mostAtOnce = 10;
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Occasions for posts going out between two days (YYYY-MM-DD): starting on or after the first, already within their lead
 * days by the last, and meant for the industry. Nearest first.
 */
export async function openOccasions(db: Prisma.TransactionClient, industry: string, from: string, to = from): Promise<OpenOccasion[]> {
  const rows = await db.occasion.findMany({
    where: { startsOn: { gte: dateOf(from) }, OR: [{ industries: { isEmpty: true } }, { industries: { has: industry } }] },
    orderBy: [{ startsOn: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  });
  const last = dateOf(to).getTime();
  return rows.filter((row) => row.startsOn.getTime() - row.leadDays * 86_400_000 <= last).slice(0, mostAtOnce)
    .map((row) => ({ name: row.name, startsOn: dayOf(row.startsOn), endsOn: dayOf(row.endsOn), note: row.note }));
}

const shown = (day: string) => day.split('-').reverse().join('/');

/** The `occasions` block of a prompt, numbered so the model can say which one an idea is for; null with none. */
export function occasionsBlock(occasions: readonly OpenOccasion[]) {
  if (!occasions.length) return null;
  return ['Dịp sắp tới:', ...occasions.map((row, index) => {
    const days = row.endsOn === row.startsOn ? `ngày ${shown(row.startsOn)}` : `từ ${shown(row.startsOn)} đến ${shown(row.endsOn)}`;
    return `${index + 1}. ${row.name}, ${days}${row.note ? `. Gợi ý góc kể: ${row.note}` : ''}`;
  })].join('\n');
}
