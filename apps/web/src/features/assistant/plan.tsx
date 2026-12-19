'use client';

import { channelLabels, maxPostDaysAhead, planWeekSchema, postMoveInputSchema, postStatusLabels, postTypeLabels, type PlanItemView } from '@campaign/shared';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, Images, Image as ImageIcon, Type, Video } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, ErrorText, Field, LinkButton, Load, Modal, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useMinute } from './due';
import { WeekDraftButton } from './week-draft';
import { BrandFilter, brandInitials, useBrandScope } from '@/features/brand/brand-switch';

const number = new Intl.NumberFormat('vi-VN');
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });
const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const weekdayNames = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
const planStatus: Record<string, string> = { draft: 'Nháp', review: 'Chờ bạn duyệt', approved: 'Đã duyệt', running: 'Đang chạy', done: 'Đã xong', cancelled: 'Đã huỷ' };
const statusOrder: PlanItemView['status'][] = ['posted', 'approved', 'review', 'making', 'draft', 'cancelled'];
const typeIcons = { video: Video, image: ImageIcon, slide: Images, text: Type } as const;

/** Vietnam calendar dates as YYYY-MM-DD strings. */
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const vnDate = (iso: string | Date) => new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const vnMinutes = (iso: string | Date | number) => { const d = new Date(new Date(iso).getTime() + 7 * 3_600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const weekLabel = (start: string) => `${dm(start)} – ${dm(addDays(start, 6))}`;
const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthOf = (date: string) => `${date.slice(0, 7)}-01`;
const addMonths = (date: string, months: number) => {
  const d = new Date(`${monthOf(date)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};
const monthTitle = (date: string) => `Tháng ${Number(date.slice(5, 7))}/${date.slice(0, 4)}`;

type View = 'week' | 'month';
const HOUR = 48;
const EVENT_MIN = 140; // minutes an event block covers on the grid (a post is a moment; the block needs room to read)

function Status({ status }: { status: PlanItemView['status'] }) {
  return <span className="ai-post-status" data-status={status}>{postStatusLabels[status]}</span>;
}

function Thumb({ item, className }: { item: PlanItemView; className: string }) {
  const Icon = typeIcons[item.type];
  return item.thumbUrl
    ? <span className={className}><img src={item.thumbUrl} alt="" loading="lazy" />{item.type === 'video' && <i aria-hidden className="cal-play" />}</span>
    : <span className={className} data-empty aria-hidden><Icon className="size-4" /></span>;
}

/** A post on the calendar, with the brand it belongs to: the screen can show several brands at once. */
type PlanPost = PlanItemView & { brandId: string };

export function PlanScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const now = useMinute();
  const today = vnDate(new Date(now));
  const [view, setView] = useState<View>('week');
  const [anchor, setAnchor] = useState(today);
  const [open, setOpen] = useState<PlanPost | null>(null);
  const weekStart = mondayOf(anchor);
  const base = (brandId: string) => `/brands/${brandId}/plans`;

  const monthWeeks = useMemo(() => {
    const first = monthOf(anchor);
    const last = addDays(addMonths(anchor, 1), -1);
    const weeks: string[] = [];
    for (let start = mondayOf(first); start <= last; start = addDays(start, 7)) weeks.push(start);
    return weeks;
  }, [anchor]);
  // One query per brand and week shown; the week view is the month view's single-week case.
  const shown = view === 'week' ? [weekStart] : monthWeeks;
  const pairs = scope.ids.flatMap((brandId) => shown.map((start) => ({ brandId, start })));
  const queries = useQueries({
    queries: pairs.map(({ brandId, start }) => ({
      queryKey: [`${base(brandId)}?week=${start}`],
      queryFn: ({ signal }: { signal: AbortSignal }) => api(`${base(brandId)}?week=${start}`, { schema: planWeekSchema, signal }),
    })),
  });

  const loading = scope.list.isLoading || queries.some((query) => query.isLoading);
  const error = scope.list.error ?? queries.find((query) => query.error)?.error;
  const items = queries.flatMap((query, index) => (query.data?.plan?.items ?? []).map((row): PlanPost => {
    const item = { ...row, brandId: pairs[index].brandId };
    // Calendar cells are small: the brand goes in as its initials (the full name shows on hover and in the detail).
    return scope.tagged ? { ...item, topic: `${brandInitials(scope.nameOf(pairs[index].brandId))} · ${item.topic}` } : item;
  })).filter((item) => view === 'week' || vnDate(item.scheduledAt).slice(0, 7) === anchor.slice(0, 7));
  const singlePlan = view === 'week' && scope.ids.length === 1 ? queries[0]?.data?.plan : undefined;
  const step = (direction: 1 | -1) => setAnchor(view === 'week' ? addDays(anchor, direction * 7) : addMonths(anchor, direction));
  const atToday = view === 'week' ? weekStart === mondayOf(today) : monthOf(anchor) === monthOf(today);
  const counts = statusOrder.map((status) => ({ status, count: items.filter((item) => item.status === status).length })).filter((row) => row.count);
  const credits = items.reduce((sum, item) => sum + (item.status === 'cancelled' && !item.delivered ? 0 : item.estimateCredits), 0);

  // A week can be drafted while it still has a day after today.
  const draftWeeks = Array.from({ length: 5 }, (_, index) => addDays(mondayOf(today), index * 7)).filter((start) => addDays(start, 6) > today)
    .map((start) => ({ start, label: `${start === mondayOf(today) ? 'Tuần này' : start === addDays(mondayOf(today), 7) ? 'Tuần sau' : 'Tuần'} ${dm(start)}` }));

  // The week on screen, unless it is past or has too few days left to be worth drafting.
  const draftWeek = draftWeeks.find((week) => view === 'week' && week.start === weekStart && addDays(week.start, 4) > today) ?? draftWeeks.find((week) => addDays(week.start, 4) > today)!;

  return <>
    <PageHeader title="Kế hoạch" compact action={scope.ids.length > 0 && <WeekDraftButton brands={scope.ids.map((id) => ({ id, name: scope.nameOf(id) }))} weeks={draftWeeks} initialWeek={draftWeek.start} />} />
    <div className="cal-bar">
      <div className="cal-nav">
        <Button variant="ghost" className="header-icon" aria-label={view === 'week' ? 'Tuần trước' : 'Tháng trước'} onClick={() => step(-1)}><ChevronLeft className="size-4" aria-hidden /></Button>
        <Button variant="ghost" className="header-icon" aria-label={view === 'week' ? 'Tuần sau' : 'Tháng sau'} onClick={() => step(1)}><ChevronRight className="size-4" aria-hidden /></Button>
        <h2 className="cal-title">{monthTitle(view === 'week' ? addDays(weekStart, 3) : anchor)}{view === 'week' && <span>{weekLabel(weekStart)}</span>}</h2>
        {!atToday && <button type="button" className="cal-today" onClick={() => setAnchor(today)}>Hôm nay</button>}
      </div>
      <div className="cal-legend" aria-live="polite">
        {items.length ? <>
          {counts.map(({ status, count }) => <span key={status} data-status={status} title={postStatusLabels[status]}><i aria-hidden />{postStatusLabels[status]} <b>{count}</b></span>)}
          <span className="cal-legend-credit" title={singlePlan ? `Kế hoạch: ${planStatus[singlePlan.status] ?? singlePlan.status}` : undefined}>{number.format(credits)} credit</span>
        </> : !loading && <span className="cal-legend-empty">Chưa có bài</span>}
      </div>
      <BrandFilter place="inline" brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
      <div className="cal-seg" role="group" aria-label="Kiểu xem">
        {(['week', 'month'] as const).map((id) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{id === 'week' ? 'Tuần' : 'Tháng'}</button>)}
      </div>
    </div>
    <Load loading={loading} error={error} retry={() => queries.forEach((query) => void query.refetch())}>
      {view === 'week'
        ? <>
          <WeekGrid start={weekStart} items={items} today={today} now={now} onOpen={setOpen} />
          <Agenda start={weekStart} items={items} today={today} onOpen={setOpen} />
        </>
        : <MonthGrid anchor={anchor} weeks={monthWeeks} items={items} today={today} onOpen={setOpen}
          onDay={(date) => { setAnchor(date); setView('week'); }} />}
    </Load>
    <Modal open={Boolean(open)} setOpen={(value) => { if (!value) setOpen(null); }} title={open?.topic ?? ''}>
      {open && <PostDetail key={open.id} item={open} today={today} close={() => setOpen(null)} />}
    </Modal>
  </>;
}

/** Google-calendar style week: hour gutter, seven day columns, posts placed at their time, a line at the current time. */
function WeekGrid({ start, items, today, now, onOpen }: { start: string; items: PlanPost[]; today: string; now: number; onOpen: (item: PlanPost) => void }) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const minutes = items.map((item) => vnMinutes(item.scheduledAt));
  const first = Math.min(6, ...minutes.map((value) => Math.floor(value / 60)));
  const last = Math.max(22, ...minutes.map((value) => Math.ceil((value + EVENT_MIN) / 60)));
  const hours = Array.from({ length: last - first }, (_, index) => first + index);
  const nowMinutes = vnMinutes(now);
  const nowTop = ((nowMinutes - first * 60) / 60) * HOUR;
  return <div className="cal-week" style={{ '--hour': `${HOUR}px` } as React.CSSProperties}>
    <div className="cal-week-head" role="row">
      <span className="cal-gutter-head" aria-hidden>GMT+7</span>
      {days.map((date, index) => {
        return <div key={date} className="cal-day-head" role="columnheader" data-today={date === today ? '' : undefined} data-past={date < today ? '' : undefined}>
          <span>{weekdays[index]}</span>
          <strong aria-label={`${weekdayNames[index]} ${dm(date)}`}>{Number(date.slice(8))}</strong>
        </div>;
      })}
    </div>
    <div className="cal-week-body">
      <div className="cal-gutter" aria-hidden style={{ height: hours.length * HOUR }}>
        {hours.map((hour) => <span key={hour} style={{ top: (hour - first) * HOUR }}>{String(hour).padStart(2, '0')}:00</span>)}
      </div>
      {days.map((date, index) => {
        const dayItems = items.filter((item) => vnDate(item.scheduledAt) === date).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
        const lanes = layoutLanes(dayItems);
        return <div key={date} className="cal-col" role="gridcell" aria-label={`${weekdayNames[index]} ${dm(date)}: ${dayItems.length ? `${dayItems.length} bài` : 'không có bài'}`}
          data-today={date === today ? '' : undefined} data-past={date < today ? '' : undefined} style={{ height: hours.length * HOUR }}>
          {dayItems.map((item) => {
            const top = ((vnMinutes(item.scheduledAt) - first * 60) / 60) * HOUR;
            const { lane, of } = lanes.get(item.id)!;
            return <button key={item.id} type="button" className="cal-event" data-status={item.status} onClick={() => onOpen(item)}
              style={{ top: top + 1, height: (EVENT_MIN / 60) * HOUR - 4, left: `calc(${(lane / of) * 100}% + 3px)`, width: `calc(${100 / of}% - 6px)` }}>
              <Thumb item={item} className="cal-event-thumb" />
              <span className="cal-event-text">
                <span className="cal-event-time">{clock.format(new Date(item.scheduledAt))} · {channelLabels[item.channel]}</span>
                <strong>{item.topic}</strong>
                <Status status={item.status} />
              </span>
            </button>;
          })}
          {date === today && nowTop >= 0 && nowTop <= hours.length * HOUR && <span className="cal-now" style={{ top: nowTop }} aria-label={`Bây giờ ${clock.format(new Date(now))}`} />}
        </div>;
      })}
    </div>
  </div>;
}

/** Side-by-side lanes for posts whose blocks would overlap. */
function layoutLanes(items: PlanPost[]) {
  const result = new Map<string, { lane: number; of: number }>();
  let cluster: { id: string; lane: number }[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => { const of = Math.max(1, laneEnds.length); cluster.forEach(({ id, lane }) => result.set(id, { lane, of })); cluster = []; laneEnds = []; };
  for (const item of items) {
    const start = vnMinutes(item.scheduledAt);
    if (start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= start);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = start + EVENT_MIN;
    clusterEnd = Math.max(clusterEnd, start + EVENT_MIN);
    cluster.push({ id: item.id, lane });
  }
  flush();
  return result;
}

/** Phones: the same week as a day-by-day list. */
function Agenda({ start, items, today, onOpen }: { start: string; items: PlanPost[]; today: string; onOpen: (item: PlanPost) => void }) {
  return <ol className="cal-agenda">
    {Array.from({ length: 7 }, (_, index) => addDays(start, index)).map((date, index) => {
      const dayItems = items.filter((item) => vnDate(item.scheduledAt) === date).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
      return <li key={date} data-today={date === today ? '' : undefined} data-empty={dayItems.length ? undefined : ''}>
        <div className="cal-agenda-date"><span>{weekdays[index]}</span><strong>{Number(date.slice(8))}</strong></div>
        {dayItems.length ? <ul>{dayItems.map((item) => <li key={item.id}>
          <button type="button" className="cal-agenda-item" data-status={item.status} onClick={() => onOpen(item)}>
            <Thumb item={item} className="cal-agenda-thumb" />
            <span className="cal-event-text">
              <span className="cal-event-time">{clock.format(new Date(item.scheduledAt))} · {postTypeLabels[item.type]} · {channelLabels[item.channel]}</span>
              <strong>{item.topic}</strong>
              <Status status={item.status} />
            </span>
          </button>
        </li>)}</ul> : <p className="cal-agenda-none">Không có bài</p>}
      </li>;
    })}
  </ol>;
}

function MonthGrid({ anchor, weeks, items, today, onOpen, onDay }: {
  anchor: string; weeks: string[]; items: PlanPost[]; today: string; onOpen: (item: PlanPost) => void; onDay: (date: string) => void;
}) {
  const month = anchor.slice(0, 7);
  return <div className="cal-month">
    <div className="cal-month-head" aria-hidden>{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
    {weeks.map((start) => <div key={start} className="cal-month-row">
      {Array.from({ length: 7 }, (_, index) => addDays(start, index)).map((date, index) => {
        const dayItems = items.filter((item) => vnDate(item.scheduledAt) === date).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
        const outside = date.slice(0, 7) !== month;
        return <div key={date} className="cal-month-cell" data-today={date === today ? '' : undefined} data-outside={outside ? '' : undefined} data-past={date < today ? '' : undefined}>
          <button type="button" className="cal-month-date" aria-label={`Xem tuần có ${weekdayNames[index]} ${dm(date)}`} onClick={() => onDay(date)}>{Number(date.slice(8))}</button>
          {!outside && <>
            <ul>{dayItems.slice(0, 3).map((item) => <li key={item.id}>
              <button type="button" className="cal-pill" data-status={item.status} onClick={() => onOpen(item)} title={`${clock.format(new Date(item.scheduledAt))} ${item.topic} · ${postStatusLabels[item.status]}`}>
                <i aria-hidden />
                <span className="cal-pill-time">{clock.format(new Date(item.scheduledAt))}</span>
                <span className="cal-pill-topic">{item.topic}</span>
              </button>
            </li>)}</ul>
            {dayItems.length > 3 && <button type="button" className="cal-more" onClick={() => onDay(date)}>+{dayItems.length - 3} bài nữa</button>}
            {dayItems.length > 0 && <span className="cal-dots" aria-hidden>{dayItems.slice(0, 4).map((item) => <i key={item.id} data-status={item.status} />)}</span>}
          </>}
        </div>;
      })}
    </div>)}
  </div>;
}

function PostDetail({ item, today, close }: { item: PlanPost; today: string; close: () => void }) {
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const date = vnDate(item.scheduledAt);
  const index = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return <div className="cal-detail">
    <Thumb item={item} className="cal-detail-thumb" />
    <div className="cal-detail-body">
      <Status status={item.status} />
      <dl className="ai-facts">
        <dt>Giờ đăng</dt><dd>{weekdayNames[index]}, {dm(date)} lúc {clock.format(new Date(item.scheduledAt))}</dd>
        <dt>Kênh</dt><dd>{channelLabels[item.channel]}</dd>
        <dt>Loại bài</dt><dd>{postTypeLabels[item.type]}</dd>
        <dt>Credit dự kiến</dt><dd>{number.format(item.estimateCredits)}</dd>
      </dl>
      {mode === 'move' ? <MovePost item={item} today={today} back={() => setMode('view')} done={close} />
        : mode === 'cancel' ? <CancelPost item={item} back={() => setMode('view')} done={close} />
        : <div className="cal-detail-actions">
        {item.status !== 'posted' && item.status !== 'cancelled' && <>
          <Button onClick={() => setMode('move')}>Đổi ngày</Button>
          <Button variant="ghost" onClick={() => setMode('cancel')}>Huỷ bài</Button>
        </>}
        {item.postUrl && <a className="ui-button ui-secondary" href={item.postUrl} target="_blank" rel="noreferrer">Xem bài đã đăng<ExternalLink className="size-3.5" aria-hidden /></a>}
        <LinkButton href="/brand/content" variant="ghost">Xem trong Nội dung</LinkButton>
      </div>}
    </div>
  </div>;
}

/** Sends the change, then refreshes every screen of that brand: the plan, its content, the chat and the to-do list. */
function useChangePost(item: PlanPost, done: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { action: 'move' | 'cancel'; body: unknown }) => api(`/brands/${item.brandId}/posts/${item.id}/${input.action}`, { method: 'POST', body: input.body }),
    onSuccess: done,
    onSettled: () => client.invalidateQueries({ predicate: ({ queryKey }) => String(queryKey[0]).startsWith(`/brands/${item.brandId}/`) }),
  });
}

function MovePost({ item, today, back, done }: { item: PlanPost; today: string; back: () => void; done: () => void }) {
  const [day, setDay] = useState(vnDate(item.scheduledAt));
  const [time, setTime] = useState(clock.format(new Date(item.scheduledAt)));
  const [invalid, setInvalid] = useState<string | null>(null);
  const change = useChangePost(item, done);
  return <form className="cal-change" onSubmit={(event) => {
    event.preventDefault();
    const checked = postMoveInputSchema.safeParse({ day, time });
    if (!checked.success) { setInvalid(checked.error.issues[0].message); return; }
    setInvalid(null);
    change.mutate({ action: 'move', body: checked.data });
  }}>
    <div className="cal-change-fields">
      <Field label="Ngày đăng">{(props) => <input {...props} className="control" type="date" required min={today} max={addDays(today, maxPostDaysAhead)} value={day} onChange={(event) => setDay(event.currentTarget.value)} />}</Field>
      <Field label="Giờ đăng">{(props) => <input {...props} className="control" type="time" required value={time} onChange={(event) => setTime(event.currentTarget.value)} />}</Field>
    </div>
    {item.delivered && <p className="ai-muted">Nội dung bài giữ nguyên. Nếu trong bài có nhắc ngày cũ, bạn gửi thêm yêu cầu sửa nhé.</p>}
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={change.error} />
    <div className="cal-detail-actions">
      <Button type="submit" variant="primary" pending={change.isPending}>Lưu ngày mới</Button>
      <Button variant="ghost" disabled={change.isPending} onClick={back}>Giữ như cũ</Button>
    </div>
  </form>;
}

function CancelPost({ item, back, done }: { item: PlanPost; back: () => void; done: () => void }) {
  const change = useChangePost(item, done);
  return <div className="cal-change">
    <p>{item.delivered ? 'Huỷ bài này? Bài đã giao rồi nên credit đã trừ không được hoàn lại. Bạn vẫn xem được nội dung ở mục Nội dung.' : 'Huỷ bài này? Đội sẽ dừng làm và không trừ credit.'}</p>
    <ErrorText error={change.error} />
    <div className="cal-detail-actions">
      <Button variant="primary" pending={change.isPending} onClick={() => change.mutate({ action: 'cancel', body: { delivered: item.delivered } })}>Huỷ bài</Button>
      <Button variant="ghost" disabled={change.isPending} onClick={back}>Giữ lại</Button>
    </div>
  </div>;
}
