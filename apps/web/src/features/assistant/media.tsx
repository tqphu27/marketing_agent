'use client';

import {
  channelLabels, contentListSchema, libraryListSchema, postTypeLabels, publishPackSchema,
  type ContentView, type LibraryItemView, type MediaView,
  beatLabel, postFormatName,
} from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Clapperboard, ExternalLink, Image as ImageIcon, Layers, Play } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Empty, LinkButton, Load, Modal, PageHeader, TabStrip } from '@/components/ui';
import { BrandFilter, BrandTag, useBrandQueries, useBrandScope } from '@/features/brand/brand-switch';
import { api } from '@/lib/api';
import { useApi, useApiAction } from '@/lib/use-api';
import { CopyButton } from './copy-button';
import { FiguresButton } from './figures';

const number = new Intl.NumberFormat('vi-VN');
const parts = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });
/** "T7 12/12 · 06:30" */
const dayTime = { format: (date: Date) => {
  const part = (type: string) => parts.formatToParts(date).find((item) => item.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')}/${part('month')} · ${part('hour')}:${part('minute')}`;
} };
const day = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
export const duration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const openChat = <LinkButton href="/brand" variant="primary">Mở chat</LinkButton>;

/** Poster or photo with a play mark and the length for videos, the page count for slides. */
export function MediaThumb({ media, label, onOpen, size = 'md' }: { media: MediaView[]; label: string; onOpen?: () => void; size?: 'sm' | 'md' }) {
  const first = media[0];
  const src = first ? first.posterUrl ?? (first.kind === 'video' ? null : first.url) : null;
  const inner = <>
    {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <span className="ai-thumb-empty" aria-hidden><Clapperboard className="size-5" /></span>}
    {first?.kind === 'video' && <span className="ai-thumb-play" aria-hidden><Play className="size-4" fill="currentColor" /></span>}
    {first?.kind === 'video' && first.durationSec !== null && size === 'md' && <span className="ai-thumb-badge">{duration(first.durationSec)}</span>}
    {first?.kind === 'slide' && media.length > 1 && <span className="ai-thumb-badge"><Layers className="size-3" aria-hidden />{media.length}</span>}
  </>;
  if (!onOpen || !first) return <span className="ai-thumb" data-size={size} aria-hidden={!first || undefined}>{inner}</span>;
  return <button type="button" className="ai-thumb" data-size={size} onClick={onOpen} aria-label={`${first.kind === 'video' ? 'Xem video' : 'Xem ảnh'}: ${label}`}>{inner}</button>;
}

/** Plays a video or pages through photos and slides. */
export function MediaViewer({ media, title, autoPlay = false }: { media: MediaView[]; title: string; autoPlay?: boolean }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const current = media[index];
  if (!current) return null;
  return <div className="ai-viewer">
    {current.kind === 'video' && !playing
      ? <button type="button" className="ai-viewer-poster" onClick={() => setPlaying(true)} aria-label={`Phát video: ${title}`}>
        {current.posterUrl && <img src={current.posterUrl} alt="" />}
        <span className="ai-thumb-play" aria-hidden><Play className="size-5" fill="currentColor" /></span>
        {current.durationSec !== null && <span className="ai-thumb-badge">{duration(current.durationSec)}</span>}
      </button>
      : current.kind === 'video'
      ? <video key={current.url} src={current.url} poster={current.posterUrl ?? undefined} controls autoPlay playsInline preload="metadata" aria-label={title} />
      : <img src={current.url} alt={`${title}${media.length > 1 ? `, trang ${index + 1}` : ''}`} />}
    {media.length > 1 && <div className="ai-viewer-pager">
      <Button variant="secondary" aria-label="Trang trước" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft className="size-4" aria-hidden /></Button>
      <span>{index + 1}/{media.length}</span>
      <Button variant="secondary" aria-label="Trang sau" disabled={index === media.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight className="size-4" aria-hidden /></Button>
    </div>}
  </div>;
}

const statusLabels: Record<ContentView['status'], string> = { making: 'Đang làm', review: 'Chờ duyệt', approved: 'Đã duyệt', posted: 'Đã đăng', cancelled: 'Đã huỷ' };
type Filter = 'all' | ContentView['status'];
const cardAction: Record<ContentView['status'], string> = { making: 'Gửi clip', review: 'Duyệt', approved: 'Đăng', posted: 'Xem thẻ', cancelled: 'Xem' };

/** An approved post may go out before its time: opens its publishing card in the chat, where it is marked as posted. */
function PublishButton({ brandId, contentId, variant }: { brandId: string; contentId: string; variant?: 'primary' }) {
  const client = useQueryClient();
  const router = useRouter();
  const open = useMutation({
    mutationFn: () => api(`/brands/${brandId}/contents/${contentId}/publish-pack`, { method: 'POST', schema: publishPackSchema }),
    onSuccess: async ({ cardId }) => {
      await client.invalidateQueries({ predicate: ({ queryKey }) => String(queryKey[0]).startsWith(`/brands/${brandId}/`) });
      router.push(`/brand?brand=${brandId}&card=${cardId}`);
    },
  });
  return <>
    {variant
      ? <Button variant={variant} pending={open.isPending} onClick={() => open.mutate()}>Đăng bài này</Button>
      : <button type="button" className="inline-link" disabled={open.isPending} onClick={() => open.mutate()}>Đăng</button>}
    {open.error && <span className="ai-failed" role="alert">{open.error.message}</span>}
  </>;
}

type Counts = Record<string, number>;
const sumCounts = (all: Counts[]) => all.reduce<Counts>((sum, counts) => {
  for (const [key, value] of Object.entries(counts)) sum[key] = (sum[key] ?? 0) + value;
  return sum;
}, {});

export function ContentScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const lists = useBrandQueries(scope.ids, (id) => `/brands/${id}/contents${filter === 'all' ? '' : `?status=${filter}`}`, contentListSchema);
  const items = lists.results.flatMap(({ brandId, data }) => data.data.map((item) => ({ ...item, brandId })));
  const counts = lists.results.length ? sumCounts(lists.results.map(({ data }) => data.counts)) : undefined;
  const list = { data: lists.results.length || !lists.isLoading ? { data: items } : undefined };
  // Read from the list each time, so a change made inside the window (a version put back) shows at once.
  const open = items.find((item) => item.id === openId) ?? null;
  return <>
    <PageHeader title="Nội dung" compact />
    <BrandFilter brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
    <TabStrip label="Lọc theo trạng thái" value={filter} onChange={setFilter} items={[
      { id: 'all', label: 'Tất cả', count: counts?.all }, { id: 'review', label: 'Chờ duyệt', count: counts?.review },
      { id: 'approved', label: 'Đã duyệt', count: counts?.approved }, { id: 'posted', label: 'Đã đăng', count: counts?.posted },
      { id: 'making', label: 'Đang làm', count: counts?.making },
    ]} />
    <Load loading={scope.list.isLoading || lists.isLoading} error={scope.list.error ?? lists.error} retry={lists.refetch}>
      {list.data && (list.data.data.length ? <ul className="ai-media-grid">{list.data.data.map((item) => <li key={item.id} className="ai-media-card">
        <MediaThumb media={item.media} label={item.topic} onOpen={() => setOpenId(item.id)} />
        <span className="ai-post-status ai-media-status" data-status={item.status}>{statusLabels[item.status]}</span>
        <div className="ai-media-meta">
          {scope.tagged && <BrandTag name={scope.nameOf(item.brandId)} />}
          <strong>{item.topic}</strong>
          <span>{postTypeLabels[item.type]} · {channelLabels[item.channel]}</span>
          <span className="ai-media-foot">
            {item.status === 'posted' && item.views !== null
              ? <span><strong>{number.format(item.views)}</strong> lượt xem</span>
              : <span>{dayTime.format(new Date(item.postedAt ?? item.scheduledAt))}</span>}
            {item.script && <button type="button" className="inline-link" onClick={() => setOpenId(item.id)}>Xem nội dung</button>}
            {item.status === 'posted'
              ? <FiguresButton brandId={item.brandId} contentId={item.id} topic={item.topic} postedAt={item.postedAt} />
              : item.status === 'approved' && !item.cardId ? <PublishButton brandId={item.brandId} contentId={item.id} />
              : item.cardId && <Link className="inline-link" href={`/brand?brand=${item.brandId}&card=${item.cardId}`}>{cardAction[item.status]}</Link>}
          </span>
        </div>
      </li>)}</ul> : <Empty text="Chưa có nội dung nào ở mục này." action={openChat} />)}
    </Load>
    <Modal open={open !== null} setOpen={(value) => { if (!value) setOpenId(null); }} title={open?.topic ?? ''}
      description={open ? `${scope.tagged ? `${scope.nameOf(open.brandId)} · ` : ''}${postTypeLabels[open.type]} · ${channelLabels[open.channel]} · ${statusLabels[open.status]}` : undefined}>
      {open && <ContentDetail item={open} />}
    </Modal>
  </>;
}

/** The script and shooting brief of a post from its card in the chat, so the owner reads them before saying yes. */
export function ContentPeek({ brandId, contentId }: { brandId: string; contentId: string }) {
  const [open, setOpen] = useState(false);
  const list = useApi(`/brands/${brandId}/contents`, contentListSchema, open);
  const item = list.data?.data.find((row) => row.id === contentId);
  return <>
    <button type="button" className="inline-link" onClick={() => setOpen(true)}>Xem kịch bản và brief quay</button>
    <Modal open={open} setOpen={setOpen} title={item?.topic ?? 'Nội dung bài'}>
      <Load loading={list.isLoading} error={list.error} retry={list.refetch}>
        {item ? <ContentDetail item={{ ...item, brandId }} readOnly /> : list.data && <p className="ai-muted">Không tìm thấy bài này.</p>}
      </Load>
    </Modal>
  </>;
}

/** `readOnly`: opened from the card, which keeps the buttons itself. */
function ContentDetail({ item, readOnly = false }: { item: ContentView & { brandId: string }; readOnly?: boolean }) {
  const reuse = useApiAction();
  const [compare, setCompare] = useState(false);
  // Only while the owner is still deciding, and not while the team is rewriting.
  const canReuse = !readOnly && item.status === 'review' && !item.revising;
  return <div className="ai-detail">
    {item.media.length > 0
      ? <MediaViewer media={item.media} title={item.topic} autoPlay />
      : !item.script && <p className="ai-muted">Bài này đang được làm, chưa có file để xem.</p>}
    <div className="ai-detail-side">
      {item.status === 'posted' && item.views !== null && <dl className="ai-detail-stats">
        <div><dt>Lượt xem</dt><dd>{number.format(item.views)}</dd></div>
        <div><dt>Tương tác</dt><dd>{number.format(item.engagement ?? 0)}</dd></div>
      </dl>}
      <p className="ai-muted">{item.postedAt ? `Đăng lúc ${dayTime.format(new Date(item.postedAt))}` : `Giờ đăng dự kiến ${dayTime.format(new Date(item.scheduledAt))}`}</p>
      {item.revising && <p role="status">Đội đang sửa theo yêu cầu: «{item.revising}». Bên dưới là bản hiện tại.</p>}
      {item.script && <section><h3>Kịch bản</h3>{item.script.format && <p className="ai-muted">Kiểu bài: {postFormatName(item.script.format)}</p>}<ol>{item.script.beats.map((beat, index) => <li key={index}><strong>{beatLabel(beat.section)}, {beat.seconds} giây.</strong> {beat.line}</li>)}</ol></section>}
      {item.caption && <section><h3>Caption</h3><p className="ai-caption">{item.caption}</p><p className="ai-muted">{item.hashtags.join(' ')}</p></section>}
      {item.editSpec && <section><h3>Brief quay và dựng</h3>
        {item.editSpec.format && <p className="ai-muted">Video dọc {item.editSpec.format.ratio}, {item.editSpec.format.width}×{item.editSpec.format.height}, {item.editSpec.format.seconds} giây.</p>}
        <ol>{item.editSpec.shots.map((shot, index) => <li key={index}>
          <strong>{shot.seconds} giây.</strong> {shot.description}
          {shot.camera && <span className="ai-muted"> Góc máy: {shot.camera}.</span>}
          {shot.voice && <span className="ai-muted"> Lời nói: «{shot.voice}».</span>}
          <span className="ai-muted"> Chữ trên màn hình «{shot.onScreen}»{shot.textFrom !== undefined && shot.textTo !== undefined ? ` từ giây ${shot.textFrom} đến giây ${shot.textTo}` : ''}.</span>
          {shot.transition && <span className="ai-muted"> {shot.transition}.</span>}
        </li>)}</ol>
        {item.editSpec.music && <p><strong>Âm thanh.</strong> {item.editSpec.music}</p>}
        {item.editSpec.needs && item.editSpec.needs.length > 0 && <><p><strong>Chuẩn bị trước khi quay</strong></p><ul>{item.editSpec.needs.map((text) => <li key={text}>{text}</li>)}</ul></>}
        {item.editSpec.extras && item.editSpec.extras.length > 0 && <><p><strong>Cảnh phụ có thể cắt xen</strong></p><ul>{item.editSpec.extras.map((text) => <li key={text}>{text}</li>)}</ul></>}
      </section>}
      {item.checks.length > 0 && <section><h3>Đã kiểm tra</h3><ul className="ai-checks">{item.checks.map((check) => <li key={check}>{check}</li>)}</ul></section>}
      {item.revisionCount > 0 && <p className="ai-muted">Đã sửa {item.revisionCount} lần.</p>}
      {item.earlier.length > 0 && <Button variant="secondary" aria-expanded={compare} onClick={() => setCompare(!compare)}>
        {compare ? 'Đóng so sánh' : 'So sánh hai bản'}
      </Button>}
      {compare && <VersionComparison item={item} />}
      {item.earlier.map((version) => <details key={version.version} className="ai-version">
        <summary>Bản {version.version} · {dayTime.format(new Date(version.at))}</summary>
        {version.request && <p className="ai-muted">Bạn đã yêu cầu: «{version.request}»</p>}
        {version.lines.length > 0 && <ol>{version.lines.map((line, index) => <li key={index}>{line}</li>)}</ol>}
        <p className="ai-caption">{version.caption}</p>
        {version.shots.length > 0 && <><p className="ai-muted">Brief quay</p><ol>{version.shots.map((shot, index) => <li key={index}>{shot}</li>)}</ol></>}
        {canReuse && <div><Button variant="secondary" pending={reuse.isPending && reuse.variables?.path.endsWith('/use-version') && (reuse.variables.body as { version: number }).version === version.version}
          onClick={() => reuse.mutate({ path: `/brands/${item.brandId}/contents/${item.id}/use-version`, body: { version: version.version } })}>Dùng bản này</Button></div>}
      </details>)}
      {reuse.error && <p className="ai-failed" role="alert">{reuse.error.message}</p>}
      {!readOnly && <div className="ai-detail-actions">
        {item.status === 'posted' && <FiguresButton brandId={item.brandId} contentId={item.id} topic={item.topic} postedAt={item.postedAt} variant="secondary" />}
        {item.status === 'approved' && item.caption && <CopyButton text={[item.caption, item.hashtags.join(' ')].filter(Boolean).join('\n\n')} />}
        {item.status === 'approved' && !item.cardId && <PublishButton brandId={item.brandId} contentId={item.id} variant="primary" />}
        {item.cardId && <LinkButton href={`/brand?brand=${item.brandId}&card=${item.cardId}`} variant="primary">Mở trong chat</LinkButton>}
        {item.postUrl && <a className="inline-link" href={item.postUrl} target="_blank" rel="noreferrer">Xem bài đã đăng<ExternalLink className="size-3" aria-hidden /></a>}
      </div>}
    </div>
  </div>;
}

function VersionComparison({ item }: { item: ContentView }) {
  const versions = [{
    key: 'current', label: 'Bản hiện tại', caption: item.caption ?? '',
    lines: item.script?.beats.map((beat) => beat.line) ?? [],
    shots: item.editSpec?.shots.map((shot) => shot.description) ?? [],
  }, ...item.earlier.map((version) => ({ ...version, key: String(version.version), label: `Bản ${version.version}` }))];
  const [left, setLeft] = useState('current');
  const [right, setRight] = useState(versions[1]?.key ?? 'current');
  return <div className="ai-version-comparison">
    {[{ selected: left, set: setLeft, name: 'Bản thứ nhất' }, { selected: right, set: setRight, name: 'Bản thứ hai' }].map(({ selected, set, name }) => {
      const version = versions.find((entry) => entry.key === selected) ?? versions[0];
      return <section key={name} className="ai-version">
        <label className="grid gap-1">{name}
          <select className="control" value={version.key} onChange={(event) => set(event.currentTarget.value)}>
            {versions.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
          </select>
        </label>
        {version.lines.length > 0 && <><h3>Kịch bản</h3><ol>{version.lines.map((line, index) => <li key={index}>{line}</li>)}</ol></>}
        {version.caption && <><h3>Caption</h3><p className="ai-caption">{version.caption}</p></>}
        {version.shots.length > 0 && <><h3>Brief quay</h3><ol>{version.shots.map((shot, index) => <li key={index}>{shot}</li>)}</ol></>}
      </section>;
    })}
  </div>;
}

type Kind = 'all' | 'video' | 'image';

export function LibraryScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const [kind, setKind] = useState<Kind>('all');
  const [open, setOpen] = useState<LibraryItemView | null>(null);
  const lists = useBrandQueries(scope.ids, (id) => `/brands/${id}/library${kind === 'all' ? '' : `?kind=${kind}`}`, libraryListSchema);
  const items = lists.results.flatMap(({ brandId, data }) => data.data.map((item) => ({ ...item, brandId })));
  const counts = lists.results.length ? sumCounts(lists.results.map(({ data }) => data.counts)) : undefined;
  const list = { data: lists.results.length || !lists.isLoading ? { data: items } : undefined };
  return <>
    <PageHeader title="Thư viện" compact />
    <BrandFilter brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
    <TabStrip label="Lọc theo loại" value={kind} onChange={setKind} items={[
      { id: 'all', label: 'Tất cả', count: counts?.all }, { id: 'video', label: 'Clip', count: counts?.video }, { id: 'image', label: 'Ảnh', count: counts?.image },
    ]} />
    <Load loading={scope.list.isLoading || lists.isLoading} error={scope.list.error ?? lists.error} retry={lists.refetch}>
      {list.data && (list.data.data.length ? <ul className="ai-media-grid" data-dense>{list.data.data.map((item) => <li key={item.id} className="ai-media-card">
        <MediaThumb media={[item.media]} label={item.title} onOpen={() => setOpen(item)} />
        <div className="ai-media-meta">
          {scope.tagged && <BrandTag name={scope.nameOf(item.brandId)} />}
          <strong><span className="ai-kind-icon" aria-hidden>{item.media.kind === 'video' ? <Clapperboard className="size-3.5" /> : <ImageIcon className="size-3.5" />}</span>{item.title}</strong>
          <span>{day.format(new Date(item.createdAt))} · {item.media.width}×{item.media.height}</span>
          {item.labels.length > 0 && <ul className="ai-labels" aria-label="Nhãn">{item.labels.map((label) => <li key={label}>{label}</li>)}</ul>}
        </div>
      </li>)}</ul> : <Empty text="Chưa có clip hay ảnh nào. Khi bạn gửi file trong chat, chúng sẽ được lưu ở đây." action={openChat} />)}
    </Load>
    <Modal open={open !== null} setOpen={(value) => { if (!value) setOpen(null); }} title={open?.title ?? ''}
      description={open ? `${open.media.kind === 'video' ? `Clip ${duration(open.media.durationSec ?? 0)}` : 'Ảnh'} · ${open.labels.join(', ')}` : undefined}>
      {open && <MediaViewer media={[open.media]} title={open.title} autoPlay />}
    </Modal>
  </>;
}
