/** Vietnam calendar helpers: weeks start on Monday at 00:00 in Asia/Ho_Chi_Minh (UTC+7, no daylight saving). */
const OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

/** A week's draft still waiting after this long was lost with its job. */
export const draftLostAfterMs = 15 * 60_000;

export const vnDate = (at: Date) => new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);
export const startOfVnDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS);

/** The Monday (as YYYY-MM-DD) of the week that holds `at`. */
export function weekStartOf(at: Date) {
  const date = vnDate(at);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** [start, end) instants of the week beginning on `weekStart`. */
export function weekRange(weekStart: string) {
  const start = startOfVnDay(weekStart);
  return { start, end: new Date(start.getTime() + 7 * DAY_MS) };
}
