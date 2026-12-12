'use client';

import { SelectControl, DateTimeControl } from '@/components/pickers';
import { reviewQueueItemSchema, taskResponseSchema, verificationItemSchema } from '@campaign/shared';
import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, DeadlineChip, Empty, ErrorText, Field, LinkButton, Load, Modal, PageHeader, Section, StatusBadge, Table } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, fromLocalInput } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';
import { ReviewList } from '@/features/brand/reviews';

type Review = z.infer<typeof reviewQueueItemSchema>;
type Job = z.infer<typeof taskResponseSchema>;
type Verification = z.infer<typeof verificationItemSchema>;
type FlagRow = { id: string; taskId: string; note: string | null; rule: string; version: number; createdAt: string };
type Shortage = { id: string; campaignId: string; campaignName: string; dueAt: string; missing: number };
type Kind = 'review' | 'overdue' | 'flag' | 'shortage' | 'posted';
type Entry = { id: string; kind: Kind; deadline: string | null; waitingSince: string; urgency: number };
type Queue = { reviews: Review[]; overdue: Job[]; flags: FlagRow[]; shortages: Shortage[]; posted: Job[]; ordered: Entry[] };
const queueLabels: Record<Kind, string> = {
  overdue: 'Việc quá hạn', review: 'Quá hạn duyệt', flag: 'Số liệu bất thường', shortage: 'Thiếu người', posted: 'Bài đã đăng',
};

export function OpsQueue() {
  const query = useApi<Queue>('/admin/queue');
  return <>
    <PageHeader title="Hàng chờ vận hành" />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <QueueContents data={query.data} />}
    </Load>
  </>;
}

function QueueContents({ data }: { data: Queue }) {
  const [filter, setFilter] = useState<Kind | ''>('');
  const [focused, setFocused] = useState('');
  const [selected, setSelected] = useState<Entry | null>(null);
  const [operation, setOperation] = useState<{ title: string; path: string; version: number; extend?: boolean } | null>(null);
  const action = useApiAction();
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const rows = data.ordered.filter((item) => !filter || item.kind === filter);
  const onRow = rows.find((item) => item.id === focused) ?? rows[0];
  const review = selected?.kind === 'review' ? data.reviews.find((item) => item.id === selected.id) : undefined;
  const job = selected?.kind === 'overdue' ? data.overdue.find((item) => item.id === selected.id)
    : selected?.kind === 'posted' ? data.posted.find((item) => item.id === selected.id) : undefined;
  const flag = selected?.kind === 'flag' ? data.flags.find((item) => item.id === selected.id) : undefined;
  const shortage = selected?.kind === 'shortage' ? data.shortages.find((item) => item.id === selected.id) : undefined;
  function decide(next: NonNullable<typeof operation>) { action.reset(); setReason(''); setDate(''); setOperation(next); }

  function subject(entry: Entry) {
    if (entry.kind === 'flag') {
      const taskId = data.flags.find((item) => item.id === entry.id)?.taskId;
      return data.posted.find((task) => task.id === taskId)?.campaignName ?? (taskId ? `Công việc ${taskId.slice(0, 8)}` : 'Đối chiếu lượt xem');
    }
    const items = { review: data.reviews, overdue: data.overdue, posted: data.posted, shortage: data.shortages };
    return items[entry.kind].find((item) => item.id === entry.id)?.campaignName ?? '—';
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || !(event.target instanceof HTMLElement) ||
          event.target.closest('input, select, textarea, [contenteditable], [role=dialog]') || selected || operation) return;
      const key = event.key.toLowerCase();
      if (key === 'j' || key === 'k') {
        event.preventDefault();
        const index = rows.findIndex((item) => item.id === onRow?.id);
        const next = rows[Math.max(0, Math.min(rows.length - 1, index + (key === 'j' ? 1 : -1)))];
        if (next) {
          setFocused(next.id);
          const links = [...document.querySelectorAll<HTMLButtonElement>('[data-queue-item]')];
          links.find((button) => button.dataset.queueItem === next.id && button.getClientRects().length)?.focus();
        }
      } else if (key === 'enter' && event.target === document.body && onRow) setSelected(onRow);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, onRow, selected, operation]);

  return <div className="grid gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Field label="Loại ngoại lệ">{(props) => <SelectControl label="Loại ngoại lệ" {...props} className="min-w-44" value={filter}
        onValueChange={(picked) => { setFilter(picked as Kind | ''); setFocused(''); }}>
        <option value="">Tất cả</option>{Object.entries(queueLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </SelectControl>}</Field>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-[13px] text-muted"><span className="mono text-ink">{rows.length}</span> ngoại lệ</p>
        <p aria-label="Phím tắt" className="hidden text-[13px] text-muted md:block">
          <kbd className="shortcut">J</kbd> <kbd className="shortcut">K</kbd> <span className="ml-1">Chuyển hàng</span>
          <kbd className="shortcut ml-3">↵</kbd> <span className="ml-1">Mở</span>
        </p>
      </div>
    </div>
    {rows.length ? <Table rows={rows} onRowClick={setSelected} keyOf={(row) => row.kind + row.id} columns={[
      { label: 'Độ khẩn', width: 128, render: (row) => <span className="status-badge" data-status={row.urgency === 0 ? 'overdue' : row.urgency === 1 ? 'paused' : undefined}>
        <span className="status-dot" aria-hidden />{row.urgency === 0 ? 'Quá hạn' : row.urgency === 1 ? 'Sắp hạn' : 'Thông thường'}</span> },
      { label: 'Loại', width: 162, render: (row) => queueLabels[row.kind] },
      { label: 'Đối tượng', render: (row) => <Button data-queue-item={row.id} variant="ghost" className="px-0 text-left underline underline-offset-4"
        onFocus={() => setFocused(row.id)} onClick={() => setSelected(row)}>{subject(row)}</Button> },
      { label: 'Hạn / đã chờ', width: 176, render: (row) => row.deadline ? dateTime(row.deadline) :
        row.waitingSince ? `Từ ${dateTime(row.waitingSince)}` : '—' },
      { label: 'Phụ trách', width: 104, render: () => 'Vận hành' },
      { label: 'Hành động', width: 92, render: (row) => <Button variant="ghost" onClick={() => setSelected(row)}>Mở</Button> },
    ]} /> : <Empty text="Không có việc trong hàng chờ này." />}
    <Modal side open={!!selected} setOpen={(open) => { if (!open) { setSelected(null); setOperation(null); } }}
      title={operation?.title ?? (selected ? queueLabels[selected.kind] : '')} description={selected ? subject(selected) : undefined}>
      {operation ? <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        action.mutate({ path: operation.path, body: { version: operation.version, reason,
          ...(operation.extend ? { dueAt: fromLocalInput(date) } : {}) } },
        { onSuccess: () => { setOperation(null); setSelected(null); } });
      }}>
        {operation.extend && <Field label="Hạn mới (giờ Việt Nam)">{(props) => <DateTimeControl label="Hạn mới (giờ Việt Nam)" {...props} required value={date} onValueChange={(picked) => setDate(picked)} />}</Field>}
        <Field label="Lý do">{(props) => <textarea {...props} className="control" required value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
        <ErrorText error={action.error} /><div className="flex justify-end gap-2"><Button onClick={() => setOperation(null)}>Quay lại</Button>
        <Button variant="primary" pending={action.isPending} type="submit">{operation.title}</Button></div>
      </form> : <>
        {review && <ReviewList rows={[review]} ops />}
        {job && <DeadlineChip label="Hạn nộp" at={job.dueAt} />}
        {job?.allowedActions.includes('extend') && <Button onClick={() => decide({ title: 'Gia hạn công việc', path: `/admin/tasks/${job.id}/extend`, version: job.version, extend: true })}>Gia hạn</Button>}
        {job?.allowedActions.includes('replace') && <Button onClick={() => decide({ title: 'Thay người', path: `/admin/tasks/${job.id}/replace`, version: job.version })}>Thay người</Button>}
        {job?.allowedActions.includes('approve_task') && <Button variant="primary" onClick={() => decide({ title: 'Xác nhận đạt', path: `/admin/tasks/${job.id}/approve`, version: job.version })}>Xác nhận đạt</Button>}
        {job?.allowedActions.includes('report_removed') && <Button onClick={() => decide({ title: 'Báo bài đã gỡ', path: `/admin/tasks/${job.id}/report-removed`, version: job.version })}>Báo bài đã gỡ</Button>}
        {flag && <>
          <p className="text-sm text-muted">{flag.note ?? 'Lượt xem vượt ngưỡng của gói việc.'}</p>
          <Button variant="primary" onClick={() => decide({ title: 'Xử lý cờ bất thường', path: `/admin/flags/${flag.id}/resolve`, version: flag.version })}>Xử lý cờ</Button>
        </>}
        {shortage && <><p>Còn thiếu {shortage.missing} suất.</p><Button variant="primary" pending={action.isPending}
          onClick={() => action.mutate({ path: `/admin/packages/${shortage.id}/invite` }, { onSuccess: () => setSelected(null) })}>Mời thêm</Button></>}
        <ErrorText error={action.error} />
      </>}
    </Modal>
  </div>;
}

export function Verifications() {
  const query = useApi('/admin/verifications', z.array(verificationItemSchema));
  const mutation = useApiAction();
  const [active, setActive] = useState<{ row: Verification; approve: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [media, setMedia] = useState<{ id: string; url: string }>();
  const [error, setError] = useState<unknown>();
  return <>
    <PageHeader title="Xác minh" description="Xem hồ sơ và xác nhận thủ công. Xác minh danh tính ở chế độ giả lập." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Hồ sơ', render: (row) => row.name },
        { label: 'Loại', render: (row) => row.type === 'brand' ? 'Thương hiệu' : 'Người sáng tạo' },
        { label: 'Giấy tờ', render: (row) => row.fileIds.length ? <div className="grid justify-items-start gap-1">{row.fileIds.map((id, index) =>
          media?.id === id ? <a className="inline-link" href={media.url} key={id} target="_blank" rel="noreferrer">Mở giấy tờ {index + 1}</a> :
            <Button key={id} onClick={async () => {
              try { setError(undefined); const result = await api<{ url: string }>(`/admin/verifications/${row.id}/files/${id}`); setMedia({ id, url: result.url }); }
              catch (failure) { setError(failure); }
            }}>Lấy link giấy tờ {index + 1}</Button>)}</div> : '—' },
        { label: 'Trạng thái', render: (row) => <StatusBadge status={row.verificationStatus} /> },
        { label: 'Thao tác', render: (row) => <div className="flex flex-wrap gap-1">
          <Button onClick={() => { mutation.reset(); setActive({ row, approve: true }); }}>Duyệt</Button>
          <Button variant="destructive" onClick={() => { mutation.reset(); setReason(''); setActive({ row, approve: false }); }}>Từ chối</Button>
        </div> },
      ]} /> : <Empty text="Chưa có hồ sơ chờ xác minh." />}
    </Load>
    <ErrorText error={error} />
    <Modal open={!!active} setOpen={(open) => { if (!open) setActive(null); }} title={active?.approve ? 'Duyệt hồ sơ' : 'Từ chối hồ sơ'} description={active?.row.name}>
      {!active?.approve && <Field label="Lý do">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>}
      <ErrorText error={mutation.error} />
      <Button variant="primary" pending={mutation.isPending} disabled={!!active && !active.approve && !reason.trim()} onClick={() => active &&
        mutation.mutate({ path: `/admin/verifications/${active.row.id}/${active.approve ? 'approve' : 'reject'}`,
          body: { type: active.row.type, version: active.row.version, reason } }, { onSuccess: () => setActive(null) })}>Xác nhận</Button>
    </Modal>
  </>;
}

type Dispute = { id: string; taskId: string; reason: string; status: string; version: number; createdAt: string; decision: string | null };
type DisputeDetails = Dispute & { taskStatus: string; allowedTargets: string[];
  messages: { id: string; authorId: string; body: string; fileIds: string[]; createdAt: string }[] };

export function Disputes() {
  const query = useApi<Dispute[]>('/admin/disputes');
  return <>
    <PageHeader title="Tranh chấp" description="Xem khiếu nại và quyết định bước tiếp theo của công việc." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Lý do', render: (row) => <Link className="inline-link" href={`/admin/disputes/${row.id}`}>{row.reason}</Link> },
        { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
        { label: 'Mở lúc', render: (row) => dateTime(row.createdAt) },
      ]} /> : <Empty text="Chưa có tranh chấp." />}
    </Load>
  </>;
}

export function DisputeDetail({ id }: { id: string }) {
  const query = useApi<DisputeDetails>(`/admin/disputes/${id}`);
  return <>
    <PageHeader title="Chi tiết tranh chấp" back="/admin/disputes" />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <DisputeView row={query.data} />}
    </Load>
  </>;
}

function DisputeView({ row }: { row: DisputeDetails }) {
  const mutation = useApiAction();
  const [resolve, setResolve] = useState(false);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [media, setMedia] = useState<{ id: string; url: string }>();
  const [error, setError] = useState<unknown>();
  return <div className="grid max-w-3xl gap-4">
    <Section title="Nội dung khiếu nại" action={<StatusBadge status={row.status} />}>
      <p>{row.reason}</p><p className="mt-2 text-sm text-muted">{dateTime(row.createdAt)}</p>
      {row.decision && <p className="mt-3 border-t border-line pt-3">Quyết định: {row.decision}</p>}
    </Section>
    <Section title="Trao đổi và bằng chứng">
      {!row.messages.length && <p className="text-sm text-muted">Chưa có trao đổi.</p>}
      <ol className="divide-y divide-line">{row.messages.map((item) => <li key={item.id} className="grid gap-1 py-3">
        <p>{item.body}</p><small className="text-muted">{dateTime(item.createdAt)} · {item.authorId.slice(0, 8)}</small>
        {item.fileIds.map((id) => media?.id === id ? <a href={media.url} key={id} className="inline-link" target="_blank" rel="noreferrer">Mở bằng chứng <ArrowUpRight className="inline size-4" /></a> :
          <Button key={id} className="justify-self-start" onClick={async () => {
            try { const result = await api<{ url: string }>(`/disputes/${row.id}/files/${id}`); setMedia({ id, url: result.url }); setError(undefined); }
            catch (failure) { setError(failure); }
          }}>Lấy link bằng chứng</Button>)}
      </li>)}</ol>
      {row.status === 'open' && <form className="mt-3 grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate({ path: `/admin/disputes/${row.id}/messages`, body: { body: message } }, { onSuccess: () => setMessage('') });
      }}>
        <Field label="Thêm trao đổi">{(props) => <textarea {...props} className="control" required value={message} onChange={(e) => setMessage(e.currentTarget.value)} />}</Field>
        <Button type="submit" className="justify-self-start" pending={mutation.isPending && !resolve}>Gửi trao đổi</Button>
      </form>}
      <ErrorText error={error ?? (resolve ? undefined : mutation.error)} />
    </Section>
    {row.status === 'open' && <Button className="justify-self-start" variant="primary" onClick={() => { mutation.reset(); setResolve(true); }}>Ra quyết định</Button>}
    <Modal open={resolve} setOpen={setResolve} title="Xử lý tranh chấp">
      <Field label="Trạng thái sau khi xử lý">{(props) => <SelectControl label="Trạng thái sau khi xử lý" {...props} value={target} onValueChange={(picked) => setTarget(picked)}>
        <option value="">Chọn trạng thái</option>{row.allowedTargets.map((status) => <option key={status} value={status}>{resolveLabels[status] ?? status}</option>)}</SelectControl>}</Field>
      <Field label="Lý do quyết định">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
      <ErrorText error={mutation.error} />
      <Button variant="primary" disabled={!target || !reason.trim()} pending={mutation.isPending} onClick={() => mutation.mutate({
        path: `/admin/disputes/${row.id}/resolve`, body: { target, version: row.version, reason },
      }, { onSuccess: () => setResolve(false) })}>Xác nhận quyết định</Button>
    </Modal>
    <LinkButton href="/admin/disputes" className="justify-self-start">Về danh sách</LinkButton>
  </div>;
}

const resolveLabels: Record<string, string> = {
  posted: 'Đã đăng', approved: 'Đạt', cancelled: 'Đã huỷ', changes_requested: 'Cần sửa', ready_to_post: 'Chờ đăng', replaced: 'Bị thay',
};
