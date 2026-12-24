'use client';

import {
  adminBillingOrdersSchema, adminBillingPackagesSchema, adminBillingTransactionsSchema, billingIntervalLabels, billingManualCreditInputSchema, billingMethodLabels, billingPackageInputSchema,
  billingProblemLabels, billingResolveInputSchema, billingSetupSchema, brandOverviewPageSchema, type AdminBillingPackage, type AdminBillingTransaction, type BillingInterval,
} from '@campaign/shared';
import { useDeferredValue, useState } from 'react';
import type { z } from 'zod';
import { Button, Empty, ErrorText, Field, Load, Modal, MoneyInput, PageHeader, Pagination, Table, TabStrip } from '@/components/ui';
import { OrderBadge } from '@/features/assistant/billing';
import { amountText } from '@/features/assistant/plans';
import { dateTime, integer } from '@/lib/format';
import { useApi, useApiAction, useSession } from '@/lib/use-api';

const tabs = [
  { id: 'review', label: 'Cần đối soát' }, { id: 'orders', label: 'Đơn mua' }, { id: 'done', label: 'Đã xử lý' }, { id: 'packages', label: 'Gói' }, { id: 'setup', label: 'Cách trả' },
] as const;
type Tab = (typeof tabs)[number]['id'];
const kinds: Record<AdminBillingTransaction['kind'], string> = { payment: 'Thanh toán', refund: 'Hoàn tiền', dispute: 'Khiếu nại' };
const issuesOf = (error: z.ZodError) => Object.fromEntries(error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse()) as Record<string, string>;

/** Money in: what matched by itself, what a person has to look at, and what is on sale. */
export function BillingAdmin() {
  const [tab, setTab] = useState<Tab>('review');
  const [adding, setAdding] = useState(false);
  const admin = useSession().data?.user.role === 'admin';
  return <>
    <PageHeader title="Thanh toán" description="Tiền khớp đơn thì credit tự cộng. Khoản không khớp nằm ở Cần đối soát và chưa cộng gì cho khách."
      action={admin && tab !== 'packages' ? <Button onClick={() => setAdding(true)}>Cộng credit</Button> : undefined} />
    <TabStrip label="Chọn phần" value={tab} onChange={setTab} items={[...tabs]} />
    {tab === 'review' && <Transactions status="review" />}
    {tab === 'orders' && <Orders />}
    {tab === 'done' && <Done />}
    {tab === 'packages' && <Packages admin={admin} />}
    {tab === 'setup' && <Setup />}
    <Modal open={adding} setOpen={setAdding} title="Cộng credit" description="Dùng khi cần bù cho khách. Khách thấy số credit được cộng, lý do chỉ lưu ở nhật ký.">
      {adding && <ManualCredit done={() => setAdding(false)} />}
    </Modal>
  </>;
}

function useList() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const words = useDeferredValue(search.trim());
  return { search, setSearch: (value: string) => { setSearch(value); setPage(1); }, setPage, query: new URLSearchParams({ page: String(page), ...(words ? { search: words } : {}) }).toString() };
}
function Search({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <input className="control billing-search" type="search" aria-label={label} placeholder={label} maxLength={80} value={value} onChange={(event) => onChange(event.currentTarget.value)} />;
}

function Orders() {
  const list = useList();
  const orders = useApi(`/admin/billing/orders?${list.query}`, adminBillingOrdersSchema);
  return <>
    <Search value={list.search} onChange={list.setSearch} label="Tìm theo mã đơn hoặc thương hiệu" />
    <Load loading={orders.isLoading} error={orders.error} retry={() => void orders.refetch()}>
      {orders.data?.data.length ? <><Table rows={orders.data.data} pageSize={orders.data.meta.pageSize} keyOf={(row) => row.id} columns={[
        { label: 'Mã đơn', render: (row) => <span className="mono">{row.code}</span> },
        { label: 'Thương hiệu', render: (row) => <>{row.brandName}<br /><small className="text-muted">{row.createdBy}</small></> },
        { label: 'Gói', render: (row) => <>{row.packageName}<br /><small className="text-muted">{billingIntervalLabels[row.interval]} · {integer(row.credits)} credit</small></> },
        { label: 'Số tiền', numeric: true, render: (row) => amountText(row.amount, row.currency) },
        { label: 'Cách trả', render: (row) => billingMethodLabels[row.method] },
        { label: 'Trạng thái', render: (row) => <OrderBadge status={row.status} /> },
        { label: 'Tạo lúc', render: (row) => dateTime(row.createdAt) },
        { label: 'Trả lúc', render: (row) => dateTime(row.paidAt) },
      ]} /><Pagination {...orders.data.meta} onPage={list.setPage} /></> : <Empty text="Không có đơn nào." />}
    </Load>
  </>;
}

function Done() {
  const [status, setStatus] = useState<'applied' | 'dismissed'>('applied');
  return <>
    <div className="ai-chips billing-search" role="radiogroup" aria-label="Lọc giao dịch">{([['applied', 'Đã khớp'], ['dismissed', 'Đã đóng, không cộng']] as const).map(([id, label]) =>
      <button key={id} type="button" role="radio" aria-checked={status === id} className="ai-chip" data-selected={status === id ? '' : undefined} onClick={() => setStatus(id)}>{label}</button>)}</div>
    <Transactions key={status} status={status} />
  </>;
}

function Transactions({ status }: { status: 'review' | 'applied' | 'dismissed' }) {
  const list = useList();
  const [open, setOpen] = useState<AdminBillingTransaction>();
  const rows = useApi(`/admin/billing/transactions?status=${status}&${list.query}`, adminBillingTransactionsSchema);
  return <>
    <Search value={list.search} onChange={list.setSearch} label="Tìm theo nội dung, mã giao dịch, mã đơn, thương hiệu" />
    <Load loading={rows.isLoading} error={rows.error} retry={() => void rows.refetch()}>
      {rows.data?.data.length ? <><Table rows={rows.data.data} pageSize={rows.data.meta.pageSize} keyOf={(row) => row.id} columns={[
        { label: 'Lúc', render: (row) => dateTime(row.occurredAt) },
        { label: 'Khoản', render: (row) => <>{kinds[row.kind]}<br /><small className="text-muted">{billingMethodLabels[row.method]}</small></> },
        { label: 'Số tiền', numeric: true, render: (row) => amountText(row.amount, row.currency) },
        { label: 'Đơn', render: (row) => <><span className="mono">{row.orderCode ?? '—'}</span>{row.brandName && <><br /><small className="text-muted">{row.brandName}</small></>}</> },
        { label: 'Nội dung', render: (row) => <>{row.content ?? '—'}<br /><small className="text-muted mono">{row.bankReference ?? row.reference}</small></> },
        ...(status === 'review' ? [
          { label: 'Vì sao', render: (row: AdminBillingTransaction) => (row.problem ? billingProblemLabels[row.problem] : '—') },
          { label: 'Thao tác', render: (row: AdminBillingTransaction) => <Button onClick={() => setOpen(row)}>Xử lý</Button> },
        ] : [
          { label: 'Credit', numeric: true, render: (row: AdminBillingTransaction) => (row.credits ? `${row.credits > 0 ? '+' : ''}${integer(row.credits)}` : '—') },
          { label: 'Ghi chú', render: (row: AdminBillingTransaction) => row.resolution ?? '—' },
        ]),
      ]} /><Pagination {...rows.data.meta} onPage={list.setPage} /></> : <Empty text={status === 'review' ? 'Không có khoản nào cần đối soát.' : 'Chưa có giao dịch nào.'} />}
    </Load>
    <Modal open={!!open} setOpen={(value) => { if (!value) setOpen(undefined); }} title="Xử lý giao dịch" description={open ? `${kinds[open.kind]} ${amountText(open.amount, open.currency)}. ${open.problem ? billingProblemLabels[open.problem] : ''}` : undefined}>
      {open && <Resolve key={open.id} row={open} done={() => setOpen(undefined)} />}
    </Modal>
  </>;
}

function Resolve({ row, done }: { row: AdminBillingTransaction; done: () => void }) {
  const save = useApiAction();
  const [orderCode, setOrderCode] = useState(row.orderCode ?? '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = (action: 'apply' | 'dismiss') => {
    const parsed = billingResolveInputSchema.safeParse(action === 'apply' ? { action, orderCode, reason } : { action, reason });
    if (!parsed.success) { setErrors(issuesOf(parsed.error)); return; }
    save.mutate({ path: `/admin/billing/transactions/${row.id}/resolve`, body: parsed.data }, { onSuccess: done });
  };
  const pending = (action: string) => save.isPending && (save.variables?.body as { action: string } | undefined)?.action === action;
  return <div className="grid gap-3">
    {row.kind === 'payment' && <Field label="Cộng cho đơn" hint="Khách được cộng đúng số credit của đơn này, không theo số tiền đã chuyển." error={errors.orderCode}>{(props) =>
      <input {...props} className="control mono" maxLength={20} value={orderCode} onChange={(event) => { setOrderCode(event.currentTarget.value); setErrors({}); }} />}</Field>}
    <Field label="Lý do" hint="Lưu vào nhật ký." error={errors.reason}>{(props) => <textarea {...props} className="control" maxLength={500} value={reason} onChange={(event) => { setReason(event.currentTarget.value); setErrors({}); }} />}</Field>
    <p className="text-sm text-muted">Đóng lại không tự hoàn tiền. Cần trả lại khách thì chuyển khoản hoặc hoàn ở trang của Dodo trước.</p>
    <ErrorText error={save.error} />
    <div className="flex flex-wrap gap-2">
      {row.kind === 'payment' && <Button variant="primary" pending={pending('apply')} disabled={save.isPending} onClick={() => send('apply')}>Cộng credit cho đơn</Button>}
      <Button pending={pending('dismiss')} disabled={save.isPending} onClick={() => send('dismiss')}>Đóng, không cộng</Button>
    </div>
  </div>;
}

function ManualCredit({ done }: { done: () => void }) {
  const save = useApiAction();
  const [search, setSearch] = useState('');
  const brands = useApi(`/admin/brands?${new URLSearchParams({ filter: 'all', page: '1', pageSize: '50', ...(search ? { q: search } : {}) })}`, brandOverviewPageSchema);
  // One id per opened form: pressing twice, or again after a lost answer, still adds the credit once.
  const [requestId] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState({ brandId: '', credits: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = (values: Partial<typeof form>) => { setForm({ ...form, ...values }); setErrors({}); };
  return <form className="grid gap-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    const parsed = billingManualCreditInputSchema.safeParse({ ...form, requestId, credits: form.credits ? Number(form.credits) : NaN });
    if (!parsed.success) { setErrors(issuesOf(parsed.error)); return; }
    save.mutate({ path: '/admin/billing/credits', body: parsed.data }, { onSuccess: done });
  }}>
    <Field label="Tìm thương hiệu">{(props) => <input {...props} className="control" type="search" maxLength={80} value={search} onChange={(event) => { setSearch(event.currentTarget.value.trimStart()); change({ brandId: '' }); }} />}</Field>
    <Field label="Thương hiệu" error={errors.brandId ?? (brands.error ? 'Chưa tải được danh sách thương hiệu.' : undefined)}>{(props) => <select {...props} className="control" value={form.brandId} onChange={(event) => change({ brandId: event.currentTarget.value })}>
      <option value="">Chọn thương hiệu</option>{brands.data?.data.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}</Field>
    <Field label="Số credit" error={errors.credits}>{(props) => <input {...props} className="control" inputMode="numeric" value={form.credits} onChange={(event) => change({ credits: event.currentTarget.value.replace(/\D/g, '').slice(0, 6) })} />}</Field>
    <Field label="Lý do" error={errors.reason}>{(props) => <textarea {...props} className="control" maxLength={500} value={form.reason} onChange={(event) => change({ reason: event.currentTarget.value })} />}</Field>
    <ErrorText error={save.error} />
    <div><Button type="submit" variant="primary" pending={save.isPending}>Cộng credit</Button></div>
  </form>;
}

function Packages({ admin }: { admin: boolean }) {
  const packages = useApi('/admin/billing/packages', adminBillingPackagesSchema);
  const [edit, setEdit] = useState<AdminBillingPackage | 'new'>();
  return <>
    <Load loading={packages.isLoading} error={packages.error} retry={() => void packages.refetch()}>
      {admin && <div className="billing-search"><Button variant="primary" onClick={() => setEdit('new')}>Thêm gói</Button></div>}
      {packages.data?.data.length ? <Table rows={packages.data.data} keyOf={(row) => row.id} onRowClick={admin ? setEdit : undefined} columns={[
        { label: 'Gói', render: (row) => <><strong>{row.name}</strong>{row.recommended && ' · Khuyên dùng'}{row.description && <><br /><small className="text-muted">{row.description}</small></>}</> },
        { label: 'Loại', render: (row) => billingIntervalLabels[row.interval] },
        { label: 'Credit', numeric: true, render: (row) => integer(row.credits) },
        { label: 'Hạn mức mô hình', numeric: true, render: (row) => `$${(row.modelMicroUsd / 1_000_000).toFixed(2)}` },
        { label: 'Giá VND', numeric: true, render: (row) => (row.priceVnd ? amountText(row.priceVnd, 'VND') : '—') },
        { label: 'Giá USD', numeric: true, render: (row) => (row.priceUsdCents ? amountText(row.priceUsdCents, 'USD') : '—') },
        { label: 'Trạng thái', render: (row) => <span className="status-badge" data-status={row.active ? 'active' : undefined}><span className="status-dot" aria-hidden />{row.active ? 'Đang bán' : 'Đang ẩn'}</span> },
        ...(admin ? [{ label: 'Thao tác', render: (row: AdminBillingPackage) => <Button onClick={() => setEdit(row)}>Sửa</Button> }] : []),
      ]} /> : <Empty text="Chưa có gói nào. Khi chưa có gói đang bán, khách thấy lời mời liên hệ." />}
    </Load>
    <Modal open={!!edit} setOpen={(open) => { if (!open) setEdit(undefined); }} title={edit === 'new' ? 'Thêm gói' : 'Sửa gói'} description="Đổi giá chỉ áp dụng cho đơn mới. Đơn đã tạo và gói tháng đang chạy giữ giá và số credit cũ.">
      {edit && <PackageForm key={edit === 'new' ? 'new' : edit.id} initial={edit === 'new' ? undefined : edit} done={() => setEdit(undefined)} />}
    </Modal>
  </>;
}

/** Words only: what a plan costs and holds is the admin's decision. */
const planDrafts = [
  { name: 'Plus', description: 'Cho một thương hiệu hay kênh đăng đều.', highlights: 'Đủ mọi tính năng\nKế hoạch tuần, kịch bản, caption và brief quay', interval: 'month' as const, recommended: true },
  { name: 'Pro', description: 'Cho nơi đăng nhiều và sửa nhiều.', highlights: 'Đủ mọi tính năng\nNhiều credit hơn Plus\nTrò chuyện với đội nhiều hơn Plus', interval: 'month' as const, recommended: false },
];

function PackageForm({ initial, done }: { initial?: AdminBillingPackage; done: () => void }) {
  const save = useApiAction();
  const [form, setForm] = useState({
    name: initial?.name ?? '', description: initial?.description ?? '', highlights: initial?.highlights.join('\n') ?? '', recommended: initial?.recommended ?? false, interval: initial?.interval ?? 'once' as BillingInterval, credits: initial ? String(initial.credits) : '',
    model: initial ? String(initial.modelMicroUsd / 1_000_000) : '', priceVnd: initial?.priceVnd ?? 0, usd: initial?.priceUsdCents ? String(initial.priceUsdCents / 100) : '',
    dodoProductId: initial?.dodoProductId ?? '', sortOrder: String(initial?.sortOrder ?? 0), active: initial?.active ?? false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = (values: Partial<typeof form>) => { setForm({ ...form, ...values }); setErrors({}); };
  /** "4.99" or "4,99" to whole cents or micro-dollars. */
  const scaled = (value: string, by: number) => (value.trim() ? Math.round(Number(value.replace(',', '.')) * by) : NaN);
  return <form className="grid gap-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    const parsed = billingPackageInputSchema.safeParse({
      name: form.name, description: form.description, highlights: form.highlights.split('\n').map((line) => line.trim()).filter(Boolean), recommended: form.recommended, interval: form.interval, credits: form.credits ? Number(form.credits) : NaN, modelMicroUsd: scaled(form.model, 1_000_000),
      priceVnd: form.priceVnd || null, priceUsdCents: form.usd.trim() ? scaled(form.usd, 100) : null, dodoProductId: form.dodoProductId.trim() || null, active: form.active, sortOrder: Number(form.sortOrder) || 0,
    });
    if (!parsed.success) { setErrors(issuesOf(parsed.error)); return; }
    save.mutate({ path: `/admin/billing/packages${initial ? `/${initial.id}` : ''}`, method: initial ? 'PUT' : 'POST', body: parsed.data }, { onSuccess: done });
  }}>
    {!initial && <div className="ai-chips" role="group" aria-label="Điền sẵn">{planDrafts.map((draft) =>
      <button key={draft.name} type="button" className="ai-chip" onClick={() => change(draft)}>Điền mẫu {draft.name}</button>)}</div>}
    <Field label="Tên gói" error={errors.name}>{(props) => <input {...props} className="control" maxLength={80} value={form.name} onChange={(event) => change({ name: event.currentTarget.value })} />}</Field>
    <Field label="Mô tả" hint="Không bắt buộc. Khách thấy dòng này." error={errors.description}>{(props) => <input {...props} className="control" maxLength={300} value={form.description} onChange={(event) => change({ description: event.currentTarget.value })} />}</Field>
    <Field label="Quyền lợi" hint="Mỗi dòng một ý, tối đa 8 dòng. Số credit và số bài đã tự hiện trên thẻ gói." error={errors.highlights}>{(props) => <textarea {...props} className="control" rows={4} maxLength={1000} value={form.highlights} onChange={(event) => change({ highlights: event.currentTarget.value })} />}</Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Loại">{(props) => <select {...props} className="control" value={form.interval} onChange={(event) => change({ interval: event.currentTarget.value as BillingInterval })}>
        {Object.entries(billingIntervalLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}</Field>
      <Field label="Số credit" error={errors.credits}>{(props) => <input {...props} className="control" inputMode="numeric" value={form.credits} onChange={(event) => change({ credits: event.currentTarget.value.replace(/\D/g, '').slice(0, 7) })} />}</Field>
      <Field label="Hạn mức mô hình (USD)" hint="Phần chi phí AI khách được dùng, cộng khi trả tiền. Khách không thấy số này." error={errors.modelMicroUsd}>{(props) => <input {...props} className="control" inputMode="decimal" value={form.model} onChange={(event) => change({ model: event.currentTarget.value })} />}</Field>
      <Field label="Thứ tự hiện" error={errors.sortOrder}>{(props) => <input {...props} className="control" inputMode="numeric" value={form.sortOrder} onChange={(event) => change({ sortOrder: event.currentTarget.value.replace(/\D/g, '').slice(0, 4) })} />}</Field>
      <Field label="Giá VND" hint="Để trống nếu không bán bằng chuyển khoản." error={errors.priceVnd}>{(props) => <MoneyInput {...props} value={form.priceVnd} onChange={(priceVnd) => change({ priceVnd })} />}</Field>
      <Field label="Giá USD" hint="Để trống nếu không bán bằng thẻ." error={errors.priceUsdCents}>{(props) => <input {...props} className="control" inputMode="decimal" value={form.usd} onChange={(event) => change({ usd: event.currentTarget.value })} />}</Field>
    </div>
    <Field label="Mã sản phẩm Dodo" hint="Tạo sản phẩm bên Dodo với đúng giá USD và đúng loại, rồi dán mã pdt_... vào đây." error={errors.dodoProductId}>{(props) => <input {...props} className="control mono" value={form.dodoProductId} onChange={(event) => change({ dodoProductId: event.currentTarget.value })} />}</Field>
    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8"><input type="checkbox" checked={form.active} onChange={(event) => change({ active: event.currentTarget.checked })} />Đang bán</label>
    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8"><input type="checkbox" checked={form.recommended} onChange={(event) => change({ recommended: event.currentTarget.checked })} />Gói khuyên dùng (chỉ một gói, gói cũ tự bỏ dấu)</label>
    {errors.active && <p className="text-sm text-danger" role="alert">{errors.active}</p>}
    <ErrorText error={save.error} />
    <div><Button type="submit" variant="primary" pending={save.isPending}>{initial ? 'Lưu thay đổi' : 'Thêm gói'}</Button></div>
  </form>;
}

function Setup() {
  const setup = useApi('/admin/billing/setup', billingSetupSchema);
  return <Load loading={setup.isLoading} error={setup.error} retry={() => void setup.refetch()}>
    <Table rows={setup.data?.methods ?? []} keyOf={(row) => row.id} columns={[
      { label: 'Cách trả', render: (row) => <strong>{billingMethodLabels[row.id]}</strong> },
      { label: 'Trạng thái', render: (row) => <span className="status-badge" data-status={row.ready ? 'active' : undefined}><span className="status-dot" aria-hidden />{row.ready ? 'Đang mở' : 'Đang ẩn'}</span> },
      { label: 'Môi trường', render: (row) => (row.testMode ? 'Chạy thử, không thu tiền thật' : 'Tiền thật') },
      { label: 'Biến còn thiếu trên máy chủ', render: (row) => (row.missing.length ? <span className="mono">{row.missing.join(', ')}</span> : 'Đủ') },
      { label: 'Địa chỉ webhook', render: (row) => <span className="mono">{row.webhookUrl}</span> },
    ]} />
  </Load>;
}
