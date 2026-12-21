'use client';

import { chatObservationsSchema } from '@campaign/shared';
import { useState } from 'react';
import { Load, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';

const number = new Intl.NumberFormat('vi-VN');
const time = (ms: number | null) => ms === null ? '—' : `${number.format(ms)} ms`;
const cost = (micro: number) => micro === 0 ? '$0' : `$${(micro / 1_000_000).toFixed(6)}`;

export function ChatObservations({ brand }: { brand: string }) {
  const query = useApi(`/admin/chat-observations/${brand}`, chatObservationsSchema, Boolean(brand));
  const [selected, setSelected] = useState<string | null>(null);
  if (!brand) return <div className="brain-section text-sm text-muted">Chọn một thương hiệu để xem các lượt trò chuyện.</div>;
  const data = query.data;
  const turn = data?.turns.find((row) => row.id === selected);
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {data && <section className="brain-section grid gap-4">
      {data.turns.length > 0 ? <>
        <p className="text-sm text-muted">Tối đa 50 lượt gần nhất · Thời gian tới chữ đầu tiên từ nhà cung cấp (p95) {time(data.firstTextP95Ms)}</p>
        <Table rows={data.turns} keyOf={(row) => row.id} columns={[
          { label: 'Chủ thương hiệu nhắn', render: (row) => <button type="button" className="inline-link line-clamp-2 text-left" onClick={() => setSelected(row.id)}>{row.question || 'Tệp đính kèm'}</button> },
          { label: 'Lúc', render: (row) => dateTime(row.at) },
          { label: 'Token', numeric: true, render: (row) => number.format(row.tokens) },
          { label: 'Token đọc từ bộ nhớ đệm', numeric: true, render: (row) => row.cacheReadShare === null ? '—' : `${number.format(Math.round(row.cacheReadShare * 100))}%` },
          { label: 'Chi phí', numeric: true, render: (row) => cost(row.costMicroUsd) },
          { label: 'Chữ đầu tiên', numeric: true, render: (row) => time(row.firstTextMs) },
        ]} />
      </> : <p className="text-sm text-muted">Thương hiệu chưa có lượt trò chuyện.</p>}
      {turn && <div className="grid gap-3">
        <h3>Chi tiết lượt {dateTime(turn.at)}</h3>
        <p className="whitespace-pre-wrap break-words"><strong>Chủ thương hiệu</strong><br />{turn.question || 'Tệp đính kèm'}</p>
        <p className="whitespace-pre-wrap break-words"><strong>Đội trả lời</strong><br />{turn.answer ?? 'Chưa có câu trả lời được liên kết.'}</p>
        {turn.memorySummary && <p className="whitespace-pre-wrap break-words"><strong>Ghi chú đội đã đọc</strong><br />{turn.memorySummary}</p>}
        {turn.tools.length > 0 && <Table rows={turn.tools} keyOf={(row) => row.id} columns={[
          { label: 'Công cụ', render: (row) => row.tool },
          { label: 'Trạng thái', render: (row) => row.status === 'ok' ? 'Xong' : row.status === 'refused' ? 'Từ chối' : 'Lỗi' },
          { label: 'Đầu vào', render: (row) => <code className="break-all text-xs">{JSON.stringify(row.input)}</code> },
          { label: 'Kết quả', render: (row) => <code className="break-all text-xs">{JSON.stringify(row.result)}</code> },
        ]} />}
        {turn.blocks.map((row) => <p key={row.id} className="whitespace-pre-wrap break-words"><strong>Bị chặn · {row.reason}</strong><br />{row.text}</p>)}
      </div>}
    </section>}
  </Load>;
}
