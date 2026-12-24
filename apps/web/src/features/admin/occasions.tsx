'use client';

import { occasionInputSchema, occasionsSchema, type Occasion } from '@campaign/shared';
import { useState } from 'react';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, Table, TabStrip } from '@/components/ui';
import { useApi, useApiAction, useMeta } from '@/lib/use-api';

const shown = (day: string) => day.split('-').reverse().join('/');
/** A pasted link shows as its site name, so one source does not stretch the whole row; the full one is in the form. */
const shortSource = (text: string) => text.replace(/https?:\/\/(?:www\.)?([^/\s]+)\S*/g, '$1');
const daysOf = (row: Occasion) => (row.startsOn === row.endsOn ? shown(row.startsOn) : `${shown(row.startsOn)} – ${shown(row.endsOn)}`);
/** The day posts about it start to be suggested. */
const openFrom = (row: Occasion) => shown(new Date(Date.parse(`${row.startsOn}T00:00:00Z`) - row.leadDays * 86_400_000).toISOString().slice(0, 10));

/** The calendar every brand shares: staff enter each year's occasions, the team picks from the ones ahead. */
export function Occasions() {
  const query = useApi('/admin/occasions', occasionsSchema);
  const meta = useMeta();
  const [tab, setTab] = useState<'ahead' | 'past'>('ahead');
  const [edit, setEdit] = useState<Occasion | 'new'>();
  const industries = meta.data?.industries ?? [];
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const rows = query.data?.data ?? [];
  const lists = { ahead: rows.filter((row) => row.endsOn >= today), past: rows.filter((row) => row.endsOn < today).reverse() };
  return <>
    <PageHeader title="Dịp và mùa vụ" description="Khi chọn ý tưởng và soạn kế hoạch tuần, đội xem các dịp sắp tới ở đây. Chủ thương hiệu vẫn duyệt từng kế hoạch."
      action={<Button variant="primary" onClick={() => setEdit('new')}>Thêm dịp</Button>} />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      <TabStrip label="Chọn danh sách" value={tab} onChange={setTab} items={[{ id: 'ahead', label: 'Sắp tới', count: lists.ahead.length }, { id: 'past', label: 'Đã qua', count: lists.past.length }]} />
      {lists[tab].length ? <Table key={tab} rows={lists[tab]} keyOf={(row) => row.id} onRowClick={setEdit} columns={[
        { label: 'Dịp', render: (row) => <><strong>{row.name}</strong>{row.note && <><br /><small className="text-muted">{row.note}</small></>}</> },
        { label: 'Ngày dương lịch', render: (row) => <span className="tabular-nums">{daysOf(row)}</span> },
        { label: 'Gợi ý bài từ', render: (row) => <span className="tabular-nums">{openFrom(row)}</span> },
        { label: 'Ngành', render: (row) => (row.industries.length ? row.industries.map((code) => industries.find((item) => item.id === code)?.label ?? code).join(', ') : 'Mọi ngành') },
        { label: 'Nguồn', render: (row) => (row.source ? shortSource(row.source) : '—') },
        { label: 'Thao tác', render: (row) => <Button onClick={() => setEdit(row)}>Sửa</Button> },
      ]} /> : <Empty text={tab === 'ahead' ? 'Chưa có dịp nào sắp tới. Thêm các dịp của năm để đội gợi ý bài đúng lúc.' : 'Chưa có dịp nào đã qua.'} />}
    </Load>
    <Modal open={!!edit} setOpen={(open) => { if (!open) setEdit(undefined); }} title={edit === 'new' ? 'Thêm dịp' : 'Sửa dịp'}
      description="Dịp theo âm lịch thì tra và nhập ngày dương của năm đó, mỗi năm nhập một lần.">
      {edit && <OccasionForm key={edit === 'new' ? 'new' : edit.id} initial={edit === 'new' ? undefined : edit} industries={industries} done={() => setEdit(undefined)} />}
    </Modal>
  </>;
}

function OccasionForm({ initial, industries, done }: { initial?: Occasion; industries: { id: string; label: string }[]; done: () => void }) {
  const save = useApiAction();
  const remove = useApiAction();
  const [form, setForm] = useState({
    name: initial?.name ?? '', startsOn: initial?.startsOn ?? '', endsOn: initial?.endsOn ?? '', leadDays: String(initial?.leadDays ?? 14),
    industries: initial?.industries ?? [], note: initial?.note ?? '', source: initial?.source ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState(false);
  const change = (values: Partial<typeof form>) => { setForm({ ...form, ...values }); setErrors({}); };
  // A code no longer in the settings stays visible, so it can be taken off.
  const choices = [...industries, ...form.industries.filter((code) => !industries.some((item) => item.id === code)).map((code) => ({ id: code, label: code }))];
  return <form className="grid gap-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    const parsed = occasionInputSchema.safeParse({ ...form, endsOn: form.endsOn || form.startsOn, leadDays: form.leadDays.trim() ? Number(form.leadDays) : NaN });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse()));
      return;
    }
    save.mutate({ path: initial ? `/admin/occasions/${initial.id}` : '/admin/occasions', method: initial ? 'PUT' : 'POST', body: parsed.data }, { onSuccess: done });
  }}>
    <Field label="Tên dịp" error={errors.name}>{(props) => <input {...props} className="control" maxLength={80} value={form.name} onChange={(event) => change({ name: event.currentTarget.value })} />}</Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Ngày bắt đầu" error={errors.startsOn}>{(props) => <input {...props} className="control" type="date" value={form.startsOn} onChange={(event) => change({ startsOn: event.currentTarget.value })} />}</Field>
      <Field label="Ngày kết thúc" hint="Để trống nếu chỉ một ngày." error={errors.endsOn}>{(props) => <input {...props} className="control" type="date" min={form.startsOn || undefined} value={form.endsOn} onChange={(event) => change({ endsOn: event.currentTarget.value })} />}</Field>
    </div>
    <Field label="Gợi ý bài trước mấy ngày" error={errors.leadDays}>{(props) => <input {...props} className="control" type="number" inputMode="numeric" min={0} max={90} value={form.leadDays} onChange={(event) => change({ leadDays: event.currentTarget.value })} />}</Field>
    <fieldset className="grid gap-1.5">
      <legend className="field-label mb-1.5 text-[13px] font-medium">Ngành</legend>
      <div className="grid gap-x-3 sm:grid-cols-2">{choices.map((item) => <label key={item.id} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
        <input type="checkbox" checked={form.industries.includes(item.id)}
          onChange={(event) => change({ industries: event.currentTarget.checked ? [...form.industries, item.id] : form.industries.filter((code) => code !== item.id) })} />{item.label}
      </label>)}</div>
      <small className="text-muted">Không chọn ngành nào là dùng cho mọi ngành.</small>
    </fieldset>
    <Field label="Gợi ý góc kể" hint="Không bắt buộc. Đội đọc khi chọn ý." error={errors.note}>{(props) => <textarea {...props} className="control" maxLength={300} value={form.note} onChange={(event) => change({ note: event.currentTarget.value })} />}</Field>
    <Field label="Nguồn tra ngày" hint="Không bắt buộc, để người khác kiểm lại." error={errors.source}>{(props) => <input {...props} className="control" maxLength={300} value={form.source} onChange={(event) => change({ source: event.currentTarget.value })} />}</Field>
    <ErrorText error={save.error ?? remove.error} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="submit" variant="primary" pending={save.isPending} disabled={remove.isPending}>{initial ? 'Lưu thay đổi' : 'Thêm dịp'}</Button>
      {initial && <Button variant="destructive" pending={remove.isPending} disabled={save.isPending}
        onClick={() => { if (removing) remove.mutate({ path: `/admin/occasions/${initial.id}`, method: 'DELETE' }, { onSuccess: done }); else setRemoving(true); }}>{removing ? 'Bấm lần nữa để xoá' : 'Xoá dịp'}</Button>}
    </div>
  </form>;
}
