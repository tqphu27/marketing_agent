'use client';

import { aiUsageSchema, brandAiUsageSchema, type AiUsage, type AiUsageBrand, type ChatLimitValue } from '@campaign/shared';
import { useState } from 'react';
import { Button, ErrorText, Field, Load, Modal, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useSession } from '@/lib/use-api';

const usd = (micro: number) => (micro === 0 ? '$0' : micro < 10_000 ? `$${(micro / 1_000_000).toFixed(4)}` : `$${(micro / 1_000_000).toFixed(2)}`);
const count = new Intl.NumberFormat('vi-VN');
const periods = [1, 7, 30] as const;
const jobNames: Record<string, string> = { script_write: 'Kịch bản', caption_write: 'Caption', edit_spec_write: 'Brief quay dựng', plan_draft: 'Kế hoạch' };
const toolNames: Record<string, string> = {
  xem_thuong_hieu: 'Xem hồ sơ', xem_ke_hoach: 'Xem kế hoạch', xem_noi_dung: 'Xem bài', xem_chi_phi: 'Xem chi phí',
  xem_viec_can_lam: 'Xem việc chờ', de_xuat_nap_credit: 'Tạo thẻ nạp',
  gan_chu_de: 'Gắn chủ đề', tao_bai_moi: 'Giao bài mới', tu_len_bai: 'Tự lên bài', yeu_cau_sua: 'Ghi yêu cầu sửa', de_xuat_ghi_nho: 'Tạo thẻ ghi nhớ', hoi_tiep_ho_so: 'Hỏi tiếp hồ sơ',
  xem_bai: 'Đọc trọn một bài', tim_tin_cu: 'Tìm tin cũ', bao_da_dang: 'Tạo thẻ bài đã đăng', gui_so_lieu: 'Tạo thẻ số liệu',
  xem_so_lieu: 'Xem số liệu', de_xuat_sua_ho_so: 'Tạo thẻ sửa hồ sơ', de_xuat_luu_chuyen: 'Tạo thẻ lưu chuyện', tao_ho_so_tu_link: 'Đọc link', de_xuat_doi_ngay: 'Tạo thẻ đổi ngày', de_xuat_huy_bai: 'Tạo thẻ huỷ bài',
  lap_ke_hoach_tuan: 'Soạn kế hoạch tuần', de_xuat_sua_dia_chi: 'Tạo thẻ sửa địa chỉ',
};
const statusTone: Record<string, string> = { ok: 'ok', refused: 'warning', error: 'critical' };

/** Today's chat tokens against the brand's cap; the colour only says how close it is. */
function ChatMeter({ row }: { row: AiUsageBrand }) {
  const share = row.dailyTokenCap ? row.chatTokensToday / row.dailyTokenCap : 0;
  const tone = share >= 1 ? 'critical' : share >= 0.8 ? 'warning' : null;
  const text = `${count.format(row.chatTokensToday)} / ${count.format(row.dailyTokenCap)}`;
  return tone ? <span className="brain-signal" data-tone={tone}><span className="status-dot" aria-hidden />{text}</span> : <span>{text}</span>;
}

/** The limit for all brands, or one brand's; removing a brand's row falls back to the one for all. Admin only. */
function LimitEditor({ data, brandId, done }: { data: AiUsage; brandId: string | null; done: () => void }) {
  const own = data.limits.find((row) => row.brandId === brandId);
  const all = data.limits.find((row) => row.brandId === null);
  const start: ChatLimitValue = own ?? all ?? data.defaults;
  const [cap, setCap] = useState(String(start.dailyTokenCap));
  const [steps, setSteps] = useState(String(start.maxToolSteps));
  const [reason, setReason] = useState('');
  const save = useApiAction();
  const limit = { dailyTokenCap: Number(cap), maxToolSteps: Number(steps) };
  const valid = Number.isInteger(limit.dailyTokenCap) && limit.dailyTokenCap >= 1_000 && Number.isInteger(limit.maxToolSteps) && limit.maxToolSteps >= 1 && limit.maxToolSteps <= 20;
  const reasonOk = reason.trim().length >= 5;
  const send = (value: ChatLimitValue | null) => save.mutate({ path: '/admin/chat-limits', body: { brandId, limit: value, reason } }, { onSuccess: done });
  return <div className="grid gap-4">
    <p className="text-sm text-muted">
      {brandId ? (own ? 'Thương hiệu này đang có mức riêng.' : 'Thương hiệu này đang theo mức chung.') : all ? 'Mức chung do admin đặt.' : 'Đang theo mặc định của máy chủ.'}
      {' '}Mặc định: {count.format(data.defaults.dailyTokenCap)} token/ngày, {data.defaults.maxToolSteps} bước.
    </p>
    <Field label="Token mỗi ngày" hint="Tính theo ngày giờ Việt Nam, gồm cả lượt hỏng. Phần đọc lại từ bộ nhớ đệm tính bằng 1/10. Hết thì chủ thương hiệu nhận câu báo hết lượt và vẫn dùng được các thẻ.">
      {(props) => <input {...props} className="control" inputMode="numeric" value={cap} onChange={(event) => setCap(event.currentTarget.value.replace(/\D/g, ''))} />}
    </Field>
    <Field label="Số bước tối đa mỗi lượt" hint="Mỗi lần đọc dữ liệu hoặc tạo thẻ là một bước. Từ 1 đến 20.">
      {(props) => <input {...props} className="control" inputMode="numeric" value={steps} onChange={(event) => setSteps(event.currentTarget.value.replace(/\D/g, ''))} />}
    </Field>
    <Field label="Lý do đổi" hint="Ghi vào nhật ký.">
      {(props) => <input {...props} className="control" value={reason} maxLength={500} onChange={(event) => setReason(event.currentTarget.value)} />}
    </Field>
    <ErrorText error={save.error} />
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" pending={save.isPending} disabled={!valid || !reasonOk} onClick={() => send(limit)}>Lưu</Button>
      {own && <button type="button" className="inline-link" disabled={!reasonOk || save.isPending} onClick={() => send(null)}>
        {brandId ? 'Bỏ mức riêng của thương hiệu này' : 'Quay về mặc định của máy chủ'}
      </button>}
    </div>
  </div>;
}

/** One brand: spend per post and per chat turn, what the chat looked up, and the replies the checks stopped. */
function BrandUsage({ brandId, days }: { brandId: string; days: number }) {
  const usage = useApi(`/admin/ai-usage/brands/${brandId}?days=${days}`, brandAiUsageSchema);
  const data = usage.data;
  return <Load loading={usage.isLoading} error={usage.error} retry={() => void usage.refetch()}>
    {data && <div className="grid gap-6">
      <p className="text-sm text-muted">{days} ngày gần nhất. Lượt xem trang này được ghi vào Nhật ký.</p>
      <section>
        <h3 className="mb-2">Theo bài</h3>
        {data.jobs.length ? <Table rows={data.jobs} keyOf={(row) => row.jobRunId} columns={[
          { label: 'Bài', render: (row) => <>{row.topic ?? '—'}<small className="block text-muted">{row.kind ? jobNames[row.kind] ?? row.kind : ''}</small></> },
          { label: 'Lần gọi', numeric: true, render: (row) => row.calls },
          { label: 'Chi phí', numeric: true, render: (row) => usd(row.costMicroUsd) },
          { label: 'Lần cuối', render: (row) => dateTime(row.lastAt) },
        ]} /> : <p className="text-sm text-muted">Chưa có bài nào gọi mô hình.</p>}
      </section>
      <section>
        <h3 className="mb-2">Theo lượt chat</h3>
        {data.chats.length ? <Table rows={data.chats} keyOf={(row) => row.messageId} columns={[
          { label: 'Chủ thương hiệu nhắn', render: (row) => <span className="line-clamp-2">{row.text ?? '—'}</span> },
          { label: 'Lần gọi', numeric: true, render: (row) => row.calls },
          { label: 'Chi phí', numeric: true, render: (row) => usd(row.costMicroUsd) },
          { label: 'Lúc', render: (row) => dateTime(row.lastAt) },
        ]} /> : <p className="text-sm text-muted">Chưa có lượt chat nào dùng mô hình.</p>}
      </section>
      <section>
        <h3 className="mb-2">Chat đã đọc hoặc làm gì</h3>
        {data.tools.length ? <Table rows={data.tools} keyOf={(row) => `${row.at}-${row.tool}`} columns={[
          { label: 'Lúc', render: (row) => dateTime(row.at) },
          { label: 'Việc', render: (row) => toolNames[row.tool] ?? row.tool },
          { label: 'Kết quả', render: (row) => <span className="brain-signal" data-tone={statusTone[row.status] ?? 'warning'}><span className="status-dot" aria-hidden />{row.status === 'ok' ? 'Xong' : row.status === 'refused' ? 'Từ chối' : 'Lỗi'}</span> },
          { label: 'Dữ liệu vào', render: (row) => <code className="text-xs">{JSON.stringify(row.input)}</code> },
          { label: 'Thời gian', numeric: true, render: (row) => `${row.latencyMs} ms` },
        ]} /> : <p className="text-sm text-muted">Chưa có.</p>}
      </section>
      <section>
        <h3 className="mb-2">Câu trả lời bị chặn</h3>
        {data.blocked.length ? <Table rows={data.blocked} keyOf={(row) => `${row.at}-${row.final}`} columns={[
          { label: 'Lúc', render: (row) => dateTime(row.at) },
          { label: 'Lý do', render: (row) => row.reason },
          { label: 'Câu bị chặn', render: (row) => <span className="line-clamp-3">{row.text}</span> },
          { label: 'Chủ thương hiệu nhận', render: (row) => (row.final ? 'Câu an toàn' : 'Bản viết lại') },
        ]} /> : <p className="text-sm text-muted">Không có câu nào bị chặn.</p>}
      </section>
    </div>}
  </Load>;
}

/** Where the model money goes, per brand, and the chat's daily limits (docs/ra-soat.md mục 5). */
export function Costs({ brand }: { brand: string }) {
  const [days, setDays] = useState<number>(7);
  const usage = useApi(`/admin/ai-usage?days=${days}`, aiUsageSchema);
  const session = useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const [panel, setPanel] = useState<{ brandId: string; name: string; view: 'usage' | 'limit' } | { all: true } | null>(null);
  const data = usage.data;
  const rows = data?.brands.filter((row) => !brand || row.brandId === brand) ?? [];
  const all = data?.limits.find((row) => row.brandId === null);
  return <Load loading={usage.isLoading} error={usage.error} retry={() => void usage.refetch()}>
    {data && <>
      <section className="brain-section">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {days === 1 ? 'Hôm qua tới giờ' : `${days} ngày gần nhất`}: {count.format(data.total.calls)} lần gọi, {usd(data.total.costMicroUsd)}
            {data.total.failedCalls > 0 && <>, {count.format(data.total.failedCalls)} lần lỗi</>}
            {data.unbranded.calls > 0 && <> · thử trên bài mẫu: {usd(data.unbranded.costMicroUsd)}</>}
          </p>
          <div className="flex gap-1" role="group" aria-label="Khoảng thời gian">
            {periods.map((value) => <Button key={value} variant={days === value ? 'secondary' : 'ghost'} onClick={() => setDays(value)}>{value === 1 ? '24 giờ' : `${value} ngày`}</Button>)}
          </div>
        </div>
      </section>
      <section className="brain-section">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2>Giới hạn chat</h2>
          {isAdmin && <Button variant="secondary" onClick={() => setPanel({ all: true })}>Đổi mức chung</Button>}
        </div>
        <p className="text-sm">
          Mức chung: {count.format((all ?? data.defaults).dailyTokenCap)} token/ngày, {(all ?? data.defaults).maxToolSteps} bước mỗi lượt
          <span className="text-muted">{all ? ` · ${all.updatedByName ?? 'admin'} đặt ${dateTime(all.updatedAt)}` : ' · mặc định của máy chủ'}</span>
        </p>
        {data.limits.filter((row) => row.brandId).length > 0 && <p className="mt-1 text-sm text-muted">
          Thương hiệu có mức riêng: {data.limits.filter((row) => row.brandId).map((row) => `${row.brandName ?? 'thương hiệu đã xoá'} (${count.format(row.dailyTokenCap)})`).join(', ')}
        </p>}
      </section>
      <section className="brain-section">
        <h2 className="mb-3">Theo thương hiệu</h2>
        {rows.length ? <Table rows={rows} keyOf={(row) => row.brandId} onRowClick={(row) => setPanel({ brandId: row.brandId, name: row.brandName, view: 'usage' })} columns={[
          { label: 'Thương hiệu', render: (row) => row.brandName },
          { label: 'Lần gọi', numeric: true, render: (row) => <>{count.format(row.calls)}{row.failedCalls > 0 && <small className="block text-muted">{row.failedCalls} lỗi</small>}</> },
          { label: 'Chi phí', numeric: true, render: (row) => usd(row.costMicroUsd) },
          { label: 'Chat hôm nay (token)', numeric: true, render: (row) => <><ChatMeter row={row} /><small className="block text-muted">{row.chatTurnsToday} lượt</small></> },
          { label: 'Câu bị chặn', numeric: true, render: (row) => row.blockedReplies || '—' },
          ...(isAdmin ? [{ label: '', render: (row: AiUsageBrand) => <button type="button" className="inline-link" onClick={() => setPanel({ brandId: row.brandId, name: row.brandName, view: 'limit' })}>Đặt mức</button> }] : []),
        ]} /> : <p className="text-sm text-muted">Chưa thương hiệu nào gọi mô hình trong khoảng này.</p>}
      </section>
      <Modal side open={panel !== null} setOpen={(value) => { if (!value) setPanel(null); }}
        title={!panel ? '' : 'all' in panel ? 'Giới hạn chat cho mọi thương hiệu' : panel.view === 'limit' ? `Giới hạn chat · ${panel.name}` : panel.name}>
        {panel && 'all' in panel && <LimitEditor data={data} brandId={null} done={() => setPanel(null)} />}
        {panel && 'brandId' in panel && panel.view === 'limit' && <LimitEditor key={panel.brandId} data={data} brandId={panel.brandId} done={() => setPanel(null)} />}
        {panel && 'brandId' in panel && panel.view === 'usage' && <BrandUsage key={panel.brandId} brandId={panel.brandId} days={days} />}
      </Modal>
    </>}
  </Load>;
}
