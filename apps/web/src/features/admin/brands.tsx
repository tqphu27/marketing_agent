'use client';

import {
  billingSchema, brandAttentionLabels, brandOverviewPageSchema, brandOverviewSchema, journeyStages,
  type BrandOverview, type JourneyStage,
} from '@campaign/shared';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Empty, Load, PageHeader, TabStrip, Table } from '@/components/ui';
import { Conversation, type TodoLinks } from '@/features/assistant/chat';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { BrandGrant } from './brand-grant';
import { Pager } from './records';
import { VideoPipelines } from './runs';

const stageLabels: Record<JourneyStage, string> = { profile: 'Hồ sơ', plan: 'Kế hoạch', content: 'Nội dung', publish: 'Đăng', results: 'Kết quả' };
const credits = new Intl.NumberFormat('vi-VN');

/** "3 giờ trước": how long a brand has been quiet matters more than the exact time, which stays in the tooltip. */
function ago(at: string | null, now: number) {
  if (!at) return 'Chưa có';
  const minutes = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} giờ trước`;
  return `${Math.round(minutes / 1440)} ngày trước`;
}

function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Attention({ brand }: { brand: BrandOverview }) {
  if (!brand.attention.length) return <span className="text-muted">Ổn</span>;
  return <span className="flex flex-wrap gap-1">{brand.attention.map((reason) =>
    <span key={reason} className="status-badge" data-attention={reason}><span className="status-dot" aria-hidden />{brandAttentionLabels[reason]}</span>)}
  </span>;
}

function Pending({ brand }: { brand: BrandOverview }) {
  return <>
    {brand.pending}
    {brand.overdue > 0 && <small className="block text-danger">{brand.overdue} quá hạn</small>}
    {brand.expiredRecent > 0 && <small className="block text-muted">{brand.expiredRecent} hết hạn</small>}
  </>;
}

export function BrandsOverview() {
  const router = useRouter();
  const now = useNow();
  const [filter, setFilter] = useState<'all' | 'attention'>('attention');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const params = new URLSearchParams({ filter, page: String(page), pageSize: '20', ...(q ? { q } : {}) });
  const path = `/admin/brands?${params}`;
  const list = useQuery({
    queryKey: [path], refetchInterval: 60_000, placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api(path, { schema: brandOverviewPageSchema, signal }),
  });
  const meta = list.data?.meta;
  return <>
    <PageHeader title="Thương hiệu" description="Đội marketing của từng thương hiệu: việc đang chờ, quá hạn, số dư và lần hoạt động gần nhất." />
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <TabStrip label="Lọc thương hiệu" value={filter} onChange={(id) => { setFilter(id); setPage(1); }} items={[
        { id: 'attention', label: 'Cần chú ý', count: filter === 'attention' ? meta?.total : meta?.attention },
        { id: 'all', label: 'Tất cả', count: filter === 'all' ? meta?.total : undefined },
      ]} />
      <label className="relative mb-5 w-full max-w-72">
        <span className="sr-only">Tìm theo tên thương hiệu</span>
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input className="control" style={{ paddingInlineStart: 32 }} type="search" placeholder="Tìm theo tên thương hiệu" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
      </label>
    </div>
    <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
      {list.data?.data.length ? <>
        <Table rows={list.data.data} keyOf={(row) => row.id} onRowClick={(row) => router.push(`/admin/brands/${row.id}`)} columns={[
          { label: 'Thương hiệu', render: (row) => <>
            <a className="font-medium hover:underline" href={`/admin/brands/${row.id}`} onClick={(e) => { e.preventDefault(); router.push(`/admin/brands/${row.id}`); }}>{row.name}</a>
            <small className="block text-muted">{row.ownerName ?? 'Chưa có chủ thương hiệu'}{row.ownerContact ? ` · ${row.ownerContact}` : ''}</small>
          </> },
          { label: 'Tiến trình', render: (row) => <>{stageLabels[row.stage]}<small className="block text-muted">Bước {journeyStages.indexOf(row.stage) + 1}/5</small></> },
          { label: 'Việc đang chờ', numeric: true, render: (row) => <Pending brand={row} /> },
          { label: 'Số dư', numeric: true, render: (row) => `${credits.format(row.balance)} credit` },
          { label: 'Thương hiệu hoạt động', render: (row) => <span title={row.lastBrandActivityAt ? dateTime(row.lastBrandActivityAt) : undefined}>{now ? ago(row.lastBrandActivityAt, now) : '—'}</span> },
          { label: 'Cần chú ý', render: (row) => <Attention brand={row} /> },
        ]} />
        <Pager page={page} setPage={setPage} total={meta?.total ?? 0} />
      </> : <Empty text={q ? `Không có thương hiệu nào khớp “${q}”.` : filter === 'attention' ? 'Không có thương hiệu nào cần chú ý lúc này.' : 'Chưa có thương hiệu nào.'} />}
    </Load>
  </>;
}

export function BrandDetail({ brandId, focusCard }: { brandId: string; focusCard?: string }) {
  const now = useNow();
  // Opening the page is what gets logged, so it is fetched once per visit, not on every refocus.
  const brand = useQuery({
    queryKey: [`/admin/brands/${brandId}`], staleTime: Infinity, refetchOnWindowFocus: false,
    queryFn: ({ signal }) => api(`/admin/brands/${brandId}`, { schema: brandOverviewSchema, signal }),
  });
  const links: TodoLinks = { card: (cardId) => `/admin/brands/${brandId}?card=${cardId}`, all: null, staff: true };
  const data = brand.data;
  return <>
    <PageHeader back="/admin/brands" title={data?.name ?? 'Thương hiệu'}
      description={data ? `Chủ thương hiệu: ${data.ownerName ?? 'chưa có'}${data.ownerContact ? ` · ${data.ownerContact}` : ''} · Tạo ngày ${dateTime(data.createdAt)}` : undefined} />
    <Load loading={brand.isLoading} error={brand.error} retry={() => void brand.refetch()}>
      {data && <>
        <dl className="admin-brand-facts">
          <div><dt>Tiến trình</dt><dd>{stageLabels[data.stage]}</dd></div>
          <div><dt>Việc đang chờ</dt><dd><Pending brand={data} /></dd></div>
          <div><dt>Số dư</dt><dd>{credits.format(data.balance)} credit</dd></div>
          <div><dt>Thương hiệu hoạt động</dt><dd title={data.lastBrandActivityAt ? dateTime(data.lastBrandActivityAt) : undefined}>{now ? ago(data.lastBrandActivityAt, now) : '—'}</dd></div>
          <div><dt>Cần chú ý</dt><dd><Attention brand={data} /></dd></div>
        </dl>
        <p className="mb-3 text-sm text-muted">Lượt mở trang này được ghi vào Nhật ký.</p>
        <div className="admin-brand-chat"><Conversation brandId={brandId} focusCard={focusCard} links={links} /></div>
        <VideoPipelines brandId={brandId} />
        <BrandGrant brandId={brandId} />
        <Credits brandId={brandId} />
      </>}
    </Load>
  </>;
}

const creditTypes: Record<string, string> = { topup: 'Nạp', grant: 'Tặng', spend: 'Dùng', refund: 'Hoàn' };

function Credits({ brandId }: { brandId: string }) {
  const billing = useApi(`/brands/${brandId}/billing`, billingSchema);
  return <section className="mt-8">
    <h2 className="mb-3">Sổ credit</h2>
    <Load loading={billing.isLoading} error={billing.error} retry={() => void billing.refetch()}>
      {billing.data?.entries.length ? <Table rows={billing.data.entries} keyOf={(row) => row.id} columns={[
        { label: 'Thời gian', render: (row) => dateTime(row.createdAt) },
        { label: 'Loại', render: (row) => creditTypes[row.type] ?? row.type },
        { label: 'Credit', numeric: true, render: (row) => `${row.credits > 0 ? '+' : ''}${credits.format(row.credits)}` },
        { label: 'Số dư sau', numeric: true, render: (row) => credits.format(row.balanceAfter) },
        { label: 'Ghi chú', render: (row) => row.note ?? '—' },
      ]} /> : <Empty text="Chưa có giao dịch credit." />}
    </Load>
  </section>;
}
