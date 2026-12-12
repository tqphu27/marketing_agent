'use client';

import { payoutPreviewResponseSchema, payoutResponseSchema, type PayoutView } from '@campaign/shared';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, StatusBadge, Table, TabStrip } from '@/components/ui';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

type Preview = z.infer<typeof payoutPreviewResponseSchema>;
type Refund = { id: string; campaignName: string; amount: number; status: 'ready' | 'refunded'; reference: string | null; version: number };
type Tab = 'ready' | 'reconciling' | 'paid' | 'refund';

export function Finance() {
  const [tab, setTab] = useState<Tab>('ready');
  const tabs: { id: Tab; title: string }[] = [
    { id: 'ready', title: 'Chờ chi' }, { id: 'reconciling', title: 'Chờ đối soát' }, { id: 'paid', title: 'Đã trả' }, { id: 'refund', title: 'Hoàn tiền' },
  ];
  return <>
    <PageHeader title="Chi trả" description="Kiểm tra khoản chi và ghi nhận mã tham chiếu. Chi trả và hoàn tiền ở chế độ giả lập." />
    <TabStrip items={tabs.map(({ id, title }) => ({ id, label: title }))} value={tab} onChange={setTab} label="Trạng thái chi trả" />
    {tab === 'refund' ? <Refunds /> : <Payouts status={tab} key={tab} />}
  </>;
}

function Payouts({ status }: { status: Exclude<Tab, 'refund'> }) {
  const query = useApi(`/admin/payouts?status=${status}`, z.array(payoutResponseSchema));
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState<unknown>();
  const [reference, setReference] = useState('');
  const [key, setKey] = useState('');
  const confirm = useApiAction();
  const [done, setDone] = useState(false);

  function toggle(row: PayoutView, checked: boolean) {
    setSelected(checked ? [...selected, row.id] : selected.filter((id) => id !== row.id));
  }

  async function open() {
    const ids = selected.filter((id) => query.data?.some((row) => row.id === id));
    setPreviewError(undefined);
    setPreviewPending(true);
    try {
      setPreview(await api('/admin/payouts/preview', { method: 'POST', body: { ids }, schema: payoutPreviewResponseSchema }));
      setReference(''); setKey(crypto.randomUUID()); confirm.reset();
    } catch (failure) { setPreviewError(failure); }
    finally { setPreviewPending(false); }
  }

  return <div className="grid gap-3">
    {status === 'ready' && <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" disabled={!query.data?.length}
          checked={!!query.data?.length && selected.length === Math.min(query.data.length, 50)}
          onChange={(e) => setSelected(e.currentTarget.checked ? (query.data ?? []).slice(0, 50).map((row) => row.id) : [])} />Chọn tất cả</label>
        <span className="text-muted">{selected.length} khoản được chọn · {money((query.data ?? []).filter((row) => selected.includes(row.id)).reduce((sum, row) => sum + row.net, 0))}</span>
      </div>
      <Button variant="primary" disabled={!selected.length} pending={previewPending} onClick={() => void open()}>Xem trước chi trả</Button>
    </div>}
    <ErrorText error={previewError} />
    {done && <p role="status" className="text-sm text-success">Đã ghi nhận các khoản chi giả lập.</p>}
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        ...(status === 'ready' ? [{ label: 'Chọn', render: (row: PayoutView) => <label className="inline-flex min-h-11 min-w-11 items-center justify-center">
          <span className="sr-only">Chọn khoản chi cho {row.creatorName}</span><input type="checkbox" checked={selected.includes(row.id)}
            disabled={selected.length >= 50 && !selected.includes(row.id)} onChange={(e) => toggle(row, e.currentTarget.checked)} /></label> }] : []),
        { label: 'Người sáng tạo', render: (row) => row.creatorName },
        { label: 'Chiến dịch', render: (row) => row.campaignName },
        { label: 'Thực nhận', numeric: true, render: (row) => <span className="mono">{money(row.net)}</span> },
        { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
        ...(status === 'paid' ? [{ label: 'Mã tham chiếu', render: (row: PayoutView) => row.reference }] : []),
      ]} /> : <Empty text="Chưa có khoản chi trong danh sách này." />}
    </Load>
    <Modal open={!!preview} setOpen={(open) => { if (!open && !confirm.isPending) setPreview(undefined); }} title="Xác nhận chi trả"
      description={preview && `${preview.count} khoản · Tổng ${money(preview.total)} · Giả lập`}>
      <Field label="Mã tham chiếu giao dịch">{(props) => <input {...props} className="control" value={reference} onChange={(e) => setReference(e.currentTarget.value)} />}</Field>
      <ErrorText error={confirm.error} />
      <Button variant="primary" pending={confirm.isPending} disabled={!reference.trim()} onClick={() => preview && confirm.mutate({
        path: '/admin/payouts/confirm', key, body: { confirmation: preview.confirmation, reference },
      }, { onSuccess: () => { setDone(true); setSelected([]); setPreview(undefined); } })}>Xác nhận đã trả</Button>
    </Modal>
  </div>;
}

function Refunds() {
  const query = useApi<Refund[]>('/admin/refunds');
  const [refund, setRefund] = useState<Refund>();
  const [reference, setReference] = useState('');
  const [key, setKey] = useState('');
  const confirm = useApiAction();
  return <>
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Chiến dịch', render: (row) => row.campaignName },
        { label: 'Số tiền', render: (row) => <span className="mono">{money(row.amount)}</span> },
        { label: 'Trạng thái', render: (row) => row.status === 'ready' ? 'Chờ hoàn tiền' : <StatusBadge status={row.status} /> },
        { label: 'Thao tác', render: (row) => row.status === 'ready' ? <Button onClick={() => {
          setRefund(row); setReference(''); setKey(crypto.randomUUID()); confirm.reset();
        }}>Xác nhận hoàn tiền</Button> : row.reference },
      ]} /> : <Empty text="Chưa có yêu cầu hoàn tiền." />}
    </Load>
    <Modal open={!!refund} setOpen={(open) => { if (!open && !confirm.isPending) setRefund(undefined); }} title="Hoàn tiền giả lập"
      description={refund && `${refund.campaignName} · ${money(refund.amount)}`}>
      <Field label="Mã tham chiếu">{(props) => <input {...props} className="control" value={reference} onChange={(e) => setReference(e.currentTarget.value)} />}</Field>
      <ErrorText error={confirm.error} />
      <Button variant="primary" pending={confirm.isPending} disabled={!reference.trim()} onClick={() => refund && confirm.mutate({
        path: `/admin/refunds/${refund.id}/confirm`, key, body: { version: refund.version, reference },
      }, { onSuccess: () => setRefund(undefined) })}>Xác nhận đã hoàn tiền</Button>
    </Modal>
  </>;
}
