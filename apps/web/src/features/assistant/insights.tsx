'use client';

import {
  channelLabels, checkpointHours, planWeekSchema, postStatusLabels, postTypeLabels, postsForLesson, resultsSchema, revisionsForLesson, weekOverviewSchema,
  type PlanItemView, type Results,
} from '@campaign/shared';
import { ChevronLeft, ChevronRight, ExternalLink, TrendingDown, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Empty, ErrorText, LinkButton, Load, PageHeader, TabStrip, Table } from '@/components/ui';
import { useApi, useApiAction } from '@/lib/use-api';
import { BrandFilter, useBrandQueries, useBrandScope } from '@/features/brand/brand-switch';
import { FiguresButton } from './figures';

const number = new Intl.NumberFormat('vi-VN');
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });
const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const weekdayNames = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
const planStatus: Record<string, string> = { draft: 'Nháp', review: 'Chờ bạn duyệt', approved: 'Đã duyệt', running: 'Đang chạy', done: 'Đã xong', cancelled: 'Đã huỷ' };
const openChat = <LinkButton href="/brand" variant="primary">Mở chat</LinkButton>;

/** YYYY-MM-DD helpers on Vietnam calendar dates (no time zone maths needed once the date is a string). */
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const vnDate = (iso: string | Date) => new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const weekLabel = (start: string) => `${dm(start)} – ${dm(addDays(start, 6))}`;
const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

function PostStatus({ status }: { status: PlanItemView['status'] }) {
  return <span className="ai-post-status" data-status={status}>{postStatusLabels[status]}</span>;
}

/** Right column on the chat page (spec 2.1): this week at a glance, above the to-do list. */
export function WeekSummary({ brandId, staff }: { brandId: string; staff: boolean }) {
  const week = useApi(`/brands/${brandId}/week`, weekOverviewSchema);
  const today = vnDate(new Date());
  if (!week.data) return null;
  const data = week.data;
  return <section className="ai-week ai-side-block" aria-label="Tuần này">
    <h2>Tuần này<span>{weekLabel(data.weekStart)}</span></h2>
    <ol className="ai-week-days">{data.days.map((day, index) => <li key={day.date} data-today={day.date === today ? '' : undefined}
      aria-label={`${weekdayNames[index]} ${dm(day.date)}: ${day.planned ? `${day.posted}/${day.planned} bài đã đăng` : 'không có bài'}`}>
      <span>{weekdays[index]}</span>
      <span className="ai-week-dots" aria-hidden>{Array.from({ length: Math.min(day.planned, 3) }, (_, dot) => <i key={dot} data-done={dot < day.posted ? '' : undefined} />)}</span>
    </li>)}</ol>
    {data.planned ? <dl className="ai-week-kpis">
      <div><dt>Đã đăng</dt><dd>{data.posted}/{data.planned}</dd></div>
      <div><dt>Lượt xem</dt><dd>{number.format(data.views)}</dd></div>
      <div><dt>Tương tác</dt><dd>{number.format(data.engagement)}</dd></div>
      <div><dt>Credit</dt><dd>{number.format(data.creditsUsed)}</dd></div>
    </dl> : <p className="ai-muted">Tuần này chưa có bài nào trong kế hoạch.</p>}
    {!staff && <Link className="inline-link" href="/brand/plan">Xem lịch tuần</Link>}
  </section>;
}

const ranges = [{ id: 7, label: '7 ngày' }, { id: 30, label: '30 ngày' }, { id: 90, label: '90 ngày' }];
type Post = Results['posts'][number];

function Checkpoint({ value }: { value: Post['checkpoints'][number] }) {
  return value ? <span title={`${number.format(value.likes)} thích · ${number.format(value.comments)} bình luận · ${number.format(value.shares)} chia sẻ · ${number.format(value.saves)} lưu`}>
    {number.format(value.views)}
  </span> : <span className="text-muted">—</span>;
}

function Kpi({ label, value, before, days, plain }: { label: string; value: number; before: number; days: number; plain?: boolean }) {
  const change = before ? Math.round(((value - before) / before) * 100) : null;
  return <div>
    <dt>{label}</dt>
    <dd>{number.format(value)}</dd>
    <span className="ai-kpi-delta" data-plain={plain ? '' : undefined}>
      {change === null ? 'Kỳ trước chưa có số'
        : <>{change > 0 ? <TrendingUp className="size-3.5" aria-hidden /> : change < 0 ? <TrendingDown className="size-3.5" aria-hidden /> : null}
          {change === 0 ? 'Bằng' : `${change > 0 ? '+' : ''}${change}%`} so với {days} ngày trước</>}
    </span>
  </div>;
}

/** One bar per post in posting order: a single series in ink, the best post labelled, every bar explained on hover. */
function PostBars({ posts }: { posts: Post[] }) {
  const ordered = [...posts].reverse();
  const values = ordered.map((post) => post.checkpoints.reduce<number>((last, point) => point?.views ?? last, 0));
  const max = Math.max(1, ...values);
  const best = values.indexOf(Math.max(...values));
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? best;
  return <figure className="ai-chart">
    <figcaption><strong>Lượt xem từng bài</strong><span>theo ngày đăng, mốc đo gần nhất</span></figcaption>
    <div className="ai-chart-tip" aria-live="polite">
      {ordered[shown] && <><strong>{number.format(values[shown])}</strong> lượt xem · {ordered[shown].topic} · {dm(vnDate(ordered[shown].postedAt))}</>}
    </div>
    <ol className="ai-postbars" onMouseLeave={() => setHover(null)}>
      {ordered.map((post, index) => <li key={post.contentId} onMouseEnter={() => setHover(index)} data-active={index === shown ? '' : undefined}
        aria-label={`${post.topic}, ${dm(vnDate(post.postedAt))}: ${number.format(values[index])} lượt xem`}>
        <i style={{ height: `${Math.max(2, (values[index] / max) * 100)}%` }} data-type={post.type} />
      </li>)}
    </ol>
    <div className="ai-chart-axis"><span>{ordered[0] && dm(vnDate(ordered[0].postedAt))}</span><span>{ordered.at(-1) && dm(vnDate(ordered.at(-1)!.postedAt))}</span></div>
  </figure>;
}

function HBars({ title, rows }: { title: string; rows: { key: string; label: string; value: number; note: string }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <figure className="ai-chart">
    <figcaption><strong>{title}</strong></figcaption>
    <ul className="ai-hbars">{[...rows].sort((a, b) => b.value - a.value).map((row) => <li key={row.key} title={`${row.label}: ${number.format(row.value)} lượt xem, ${row.note}`}>
      <span className="ai-hbars-label">{row.label}</span>
      <span className="ai-hbars-track"><i style={{ width: `${(row.value / max) * 100}%` }} /></span>
      <span className="ai-hbars-value"><strong>{number.format(row.value)}</strong> · {row.note}</span>
    </li>)}</ul>
  </figure>;
}

/** Views at 0, 24, 72 and 168 hours as a tiny line; gaps where the shop gave no numbers. */
function Spark({ points }: { points: (number | null)[] }) {
  const known = points.filter((point): point is number => point !== null);
  if (known.length < 2) return <span className="text-muted">—</span>;
  const max = Math.max(...known);
  const xy = points.map((point, index) => (point === null ? null : [4 + index * 24, 22 - (point / max) * 18] as const));
  const path = xy.filter(Boolean).map((point, index) => `${index ? 'L' : 'M'}${point![0]},${point![1].toFixed(1)}`).join(' ');
  return <svg className="ai-spark" viewBox="0 0 80 26" width="80" height="26" role="img" aria-label={`Lượt xem qua các mốc: ${known.map((point) => number.format(point)).join(', ')}`}>
    <path d={path} />
    {xy.map((point, index) => point && <circle key={index} cx={point[0]} cy={point[1]} r={index === xy.length - 1 || !xy[index + 1] ? 2.5 : 1.5} />)}
  </svg>;
}

/**
 * Results of one brand in detail; with every brand in view, the totals and one comparison row per brand, each opening
 * that brand's detail.
 */
export function ResultsScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const [days, setDays] = useState(30);
  const results = useBrandQueries(scope.ids, (id) => `/brands/${id}/results?days=${days}`, resultsSchema);
  const data = scope.tagged ? undefined : results.results[0]?.data;
  return <>
    <PageHeader title="Kết quả" compact />
    <BrandFilter brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
    <TabStrip label="Khoảng thời gian" items={ranges} value={days} onChange={setDays} />
    <Load loading={scope.list.isLoading || results.isLoading} error={scope.list.error ?? results.error} retry={results.refetch}>
      {scope.tagged && results.results.length > 0 && <ResultsByBrand rows={results.results} days={days} nameOf={scope.nameOf} onOpen={scope.setBrand} />}
      {data && (data.totals.posted ? <>
        <dl className="ai-kpis">
          <Kpi label="Lượt xem" value={data.totals.views} before={data.previous.views} days={days} />
          <Kpi label="Tương tác" value={data.totals.engagement} before={data.previous.engagement} days={days} />
          <Kpi label="Bài đã đăng" value={data.totals.posted} before={data.previous.posted} days={days} />
          <Kpi label="Credit đã dùng" value={data.totals.creditsUsed} before={data.previous.creditsUsed} days={days} plain />
        </dl>
        <p className="ai-muted ai-kpi-note">Lượt xem và tương tác lấy theo mốc đo gần nhất của mỗi bài. Tương tác gồm thích, bình luận, chia sẻ, lưu.</p>
        <div className="ai-charts">
          <PostBars posts={data.posts} />
          <div className="ai-chart-stack">
            <HBars title="Lượt xem theo kênh" rows={data.byChannel.map((row) => ({ key: row.channel, label: channelLabels[row.channel], value: row.views, note: `${row.posts} bài` }))} />
            <HBars title="Trung bình mỗi bài theo loại" rows={data.byType.map((row) => ({ key: row.type, label: postTypeLabels[row.type], value: Math.round(row.views / row.posts), note: `${row.posts} bài` }))} />
          </div>
        </div>
        <h2 className="ai-section-title">Bài đã đăng</h2>
        <Table rows={data.posts} keyOf={(post) => post.contentId} columns={[
          { label: 'Bài', render: (post) => <span className="ai-post-cell">
            {post.thumbUrl ? <img src={post.thumbUrl} alt="" loading="lazy" /> : <span aria-hidden />}
            <span><strong>{post.topic}</strong><span>{postTypeLabels[post.type]} · {channelLabels[post.channel]}</span></span>
          </span> },
          { label: 'Ngày đăng', render: (post) => `${dm(vnDate(post.postedAt))} ${clock.format(new Date(post.postedAt))}` },
          { label: 'Diễn biến', render: (post) => <Spark points={post.checkpoints.map((point) => point?.views ?? null)} /> },
          ...checkpointHours.map((hours, index) => ({ label: hours ? `Sau ${hours} giờ` : 'Lúc đăng', numeric: true, render: (post: Post) => <Checkpoint value={post.checkpoints[index]} /> })),
          { label: 'Số liệu', render: (post) => <FiguresButton brandId={results.results[0].brandId} contentId={post.contentId} topic={post.topic} postedAt={post.postedAt} /> },
          { label: 'Link', render: (post) => post.postUrl ? <a className="inline-link" href={post.postUrl} target="_blank" rel="noreferrer">Mở<ExternalLink className="size-3" aria-hidden /></a> : <span className="text-muted">—</span> },
        ]} />
        <p className="ai-muted ai-kpi-note">Số trong bảng là lượt xem; rê chuột lên số để xem thích, bình luận, chia sẻ, lưu.</p>
      </> : <Empty text={`Chưa có bài nào được đăng trong ${days} ngày qua.`} action={openChat} />)}
      {data && <Lessons lessons={data.lessons} />}
    </Load>
  </>;
}

type Totals = Results['totals'];
const totalKeys = ['views', 'engagement', 'posted', 'creditsUsed'] as const;
const addTotals = (rows: Totals[]) => Object.fromEntries(totalKeys.map((key) => [key, rows.reduce((sum, row) => sum + row[key], 0)])) as Pick<Totals, typeof totalKeys[number]>;

function ResultsByBrand({ rows, days, nameOf, onOpen }: { rows: { brandId: string; data: Results }[]; days: number; nameOf: (id: string) => string; onOpen: (id: string) => void }) {
  const now = addTotals(rows.map((row) => row.data.totals));
  const before = addTotals(rows.map((row) => row.data.previous));
  return <>
    <dl className="ai-kpis">
      <Kpi label="Lượt xem" value={now.views} before={before.views} days={days} />
      <Kpi label="Tương tác" value={now.engagement} before={before.engagement} days={days} />
      <Kpi label="Bài đã đăng" value={now.posted} before={before.posted} days={days} />
      <Kpi label="Credit đã dùng" value={now.creditsUsed} before={before.creditsUsed} days={days} plain />
    </dl>
    <h2 className="ai-section-title">Theo thương hiệu</h2>
    <Table rows={rows} keyOf={(row) => row.brandId} columns={[
      { label: 'Thương hiệu', render: (row) => <button type="button" className="inline-link" onClick={() => onOpen(row.brandId)}>{nameOf(row.brandId)}</button> },
      { label: 'Lượt xem', numeric: true, render: (row) => number.format(row.data.totals.views) },
      { label: 'Tương tác', numeric: true, render: (row) => number.format(row.data.totals.engagement) },
      { label: 'Bài đã đăng', numeric: true, render: (row) => number.format(row.data.totals.posted) },
      { label: 'Credit đã dùng', numeric: true, render: (row) => number.format(row.data.totals.creditsUsed) },
    ]} />
    <p className="ai-muted ai-kpi-note">Chọn một thương hiệu để xem từng bài, biểu đồ và bài học của thương hiệu đó.</p>
  </>;
}

function Lessons({ lessons }: { lessons: Results['lessons'] }) {
  const remove = useApiAction();
  const confirm = useApiAction();
  const [asking, setAsking] = useState<string | null>(null);
  return <section className="ai-lessons" aria-labelledby="lessons-title">
    <h2 id="lessons-title" className="ai-section-title">Bài học</h2>
    {lessons.length ? <ul>{lessons.map((lesson) => <li key={lesson.id}>
      <p>{lesson.text}</p>
      <span className="ai-lesson-foot">
        <span>{lesson.status === 'proposed' && <span className="brain-signal" data-tone="warning"><span className="status-dot" aria-hidden />Đội đề xuất</span>} Dựa trên {lesson.basedOnPosts} bài</span>
        {lesson.status === 'proposed' && asking !== lesson.id && <Button variant="secondary" pending={confirm.isPending}
          onClick={() => confirm.mutate({ path: `/lessons/${lesson.id}/confirm` })}>Đúng</Button>}
        {asking === lesson.id ? <span className="ai-lesson-confirm">
          Xoá bài học này?
          <Button variant="secondary" pending={remove.isPending} onClick={() => remove.mutate({ path: `/lessons/${lesson.id}`, method: 'DELETE' }, { onSuccess: () => setAsking(null) })}>Xoá</Button>
          <Button variant="ghost" onClick={() => setAsking(null)}>Huỷ</Button>
        </span> : <button type="button" className="inline-link" onClick={() => setAsking(lesson.id)}>Xoá</button>}
      </span>
    </li>)}</ul> : <p className="ai-muted">Đội rút bài học khi có ít nhất {postsForLesson} bài có số liệu nhập sau khi đăng đủ {checkpointHours[1]} giờ, hoặc khi bạn sửa cùng một điều từ {revisionsForLesson} lần.</p>}
    <ErrorText error={remove.error ?? confirm.error} />
    <p className="ai-muted ai-kpi-note">Đây là điều thường đi cùng nhau trong số liệu của thương hiệu, không phải nguyên nhân chắc chắn. Bài học đội đề xuất chỉ được dùng khi bạn bấm Đúng; xoá nếu bạn thấy không đúng.</p>
  </section>;
}
