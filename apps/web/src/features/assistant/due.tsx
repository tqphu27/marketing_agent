'use client';

import { Clock3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dateTime } from '@/lib/format';

/** "Còn 5 giờ" / "Quá hạn 1 ngày": a span people read at a glance; the exact time stays in the tooltip. */
export function relativeDue(at: string, now: number) {
  const minutes = Math.round((new Date(at).getTime() - now) / 60_000);
  const span = Math.abs(minutes);
  const amount = span < 60 ? `${Math.max(span, 1)} phút` : span < 48 * 60 ? `${Math.round(span / 60)} giờ` : `${Math.round(span / 1440)} ngày`;
  return minutes < 0 ? `Quá hạn ${amount}` : `Còn ${amount}`;
}

/** Deadline chip: grey until close, amber under 24h, red once overdue (status colour only, spec 2). */
export function DueChip({ at }: { at: string }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  const hours = (new Date(at).getTime() - now) / 3_600_000;
  const tone = !now ? 'idle' : hours < 0 ? 'late' : hours < 24 ? 'soon' : 'idle';
  return <span className="ai-due" data-tone={tone} title={`Hạn ${dateTime(at)}`}>
    <Clock3 className="size-3.5" aria-hidden />{now ? relativeDue(at, now) : `Hạn ${dateTime(at)}`}
  </span>;
}

export type DueGroup = 'late' | 'today' | 'soon' | 'none';
export const dueGroupLabels: Record<DueGroup, string> = { late: 'Quá hạn', today: 'Hôm nay', soon: 'Sắp tới', none: 'Chưa có hạn' };
const vnDay = (value: number) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

/** Spec 2.4: one list ordered by urgency, split into overdue, today and later (Vietnam calendar day). */
export function dueGroup(dueAt: string | null, now: number): DueGroup {
  if (!dueAt) return 'none';
  const at = new Date(dueAt).getTime();
  if (at < now) return 'late';
  return vnDay(at) === vnDay(now) ? 'today' : 'soon';
}

/** Splits an already-sorted list into the groups above, keeping order and dropping empty groups. */
export function groupByDue<T extends { dueAt: string | null }>(items: T[], now: number) {
  const order: DueGroup[] = ['late', 'today', 'soon', 'none'];
  return order.map((group) => ({ group, label: dueGroupLabels[group], items: items.filter((item) => dueGroup(item.dueAt, now) === group) }))
    .filter((entry) => entry.items.length);
}

/** Ticks once a minute so relative times and groups stay current without a refetch. */
export function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
