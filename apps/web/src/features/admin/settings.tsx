'use client';

import {
  assistantSettingKeys, businessPatchSchema, catalogNames, catalogUsageSchema, metaResponseSchema, settingsResponseSchema,
  type BusinessSettings, type CatalogName, type CatalogUsage, type Meta,
} from '@campaign/shared';
import { ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button, ErrorText, Field, Load, PageHeader, TabStrip } from '@/components/ui';
import { creatorMarket } from '@/lib/features';
import { useApi, useApiAction } from '@/lib/use-api';

type SettingKey = keyof BusinessSettings;

const settingText: Record<SettingKey, { label: string; hint?: string }> = {
  VIDEO_IDEA_CREDITS: { label: 'Credit cho một bài mới', hint: 'Chốt lúc tạo bài. Đổi số này không đổi giá các bài đã tạo.' },
  MAX_REVISIONS: { label: 'Số lần sửa miễn phí mỗi bài' },
  VIDEO_REVISION_CREDITS: { label: 'Credit cho mỗi lần sửa thêm', hint: 'Tính khi đã hết số lần sửa miễn phí. Nhập 0 nếu không thu.' },
  INVITE_TTL_HOURS: { label: 'Hạn trả lời lời mời (giờ)' },
  DEFAULT_ACCEPT_RATE: { label: 'Tỷ lệ nhận dự kiến', hint: 'Từ 0 đến 1.' },
  REMINDER_BEFORE_DUE_HOURS: { label: 'Nhắc trước hạn (giờ)' },
  REVIEW_SLA_HOURS: { label: 'Hạn duyệt bản nháp (giờ)' },
  METRIC_CHECKPOINTS_HOURS: { label: 'Các mốc nộp số liệu (giờ)', hint: 'Cách nhau bằng dấu phẩy, bắt đầu từ 0.' },
  HOLD_DAYS: { label: 'Số ngày giữ để rà soát' },
  NEW_CREATOR_MAX_ACTIVE: { label: 'Số việc cùng lúc của người mới' },
  TRUSTED_MIN_APPROVED: { label: 'Số việc đạt để lên hạng tin cậy' },
  ANOMALY_VIEW_MULTIPLIER: { label: 'Ngưỡng lượt xem bất thường', hint: 'Số lần so với mức giữa.' },
  PLATFORM_FEE_RATE: { label: 'Tỷ lệ phí nền tảng', hint: 'Từ 0 đến 1.' },
  TAX_WITHHOLDING_ENABLED: { label: 'Bật khấu trừ thuế' },
};

export function AdminSettings() {
  const query = useApi('/admin/settings', settingsResponseSchema);
  const usage = useApi('/admin/settings/usage', catalogUsageSchema);
  const [tab, setTab] = useState<'rules' | 'catalogs'>('rules');
  return <div className="max-w-3xl">
    <PageHeader title="Cấu hình" description="Giá credit, số lần sửa và các danh mục dùng chung cho mọi thương hiệu." />
    <Load loading={query.isLoading || usage.isLoading} error={query.error ?? usage.error} retry={() => { void query.refetch(); void usage.refetch(); }}>
      {query.data && usage.data && <>
        <TabStrip label="Chọn phần cấu hình" value={tab} onChange={setTab} items={[{ id: 'rules', label: 'Luật chung' }, { id: 'catalogs', label: 'Danh mục' }]} />
        {/* Both stay mounted, so switching tabs does not drop what was typed. */}
        <div hidden={tab !== 'rules'}><BusinessForm initial={query.data.business} /></div>
        <div hidden={tab !== 'catalogs'}><Catalogs meta={query.data.meta} usage={usage.data} /></div>
      </>}
    </Load>
  </div>;
}

/** Sends only the fields on screen, so the ones hidden with the marketplace keep their value. */
function BusinessForm({ initial }: { initial: BusinessSettings }) {
  const keys = creatorMarket ? Object.keys(settingText) as SettingKey[] : [...assistantSettingKeys];
  const [values, setValues] = useState<Partial<Record<SettingKey, string | boolean>>>(() => Object.fromEntries(keys.map((key) => {
    const value = initial[key];
    return [key, typeof value === 'boolean' ? value : Array.isArray(value) ? value.join(', ') : String(value)];
  })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useApiAction();
  const change = (key: SettingKey, value: string | boolean) => { setValues({ ...values, [key]: value }); setErrors({}); save.reset(); };
  const number = (text: string) => (text.trim() ? Number(text) : NaN);
  return <form className="grid gap-4" noValidate onSubmit={(event) => {
    event.preventDefault();
    const body = Object.fromEntries(keys.map((key) => {
      const value = values[key]!;
      if (typeof value === 'boolean') return [key, value];
      return [key, key === 'METRIC_CHECKPOINTS_HOURS' ? value.split(',').map(number) : number(value)];
    }));
    const parsed = businessPatchSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), 'Kiểm tra lại số này.'])));
      return;
    }
    save.mutate({ path: '/admin/settings/business', method: 'PATCH', body: parsed.data });
  }}>
    <div className="grid items-start gap-3 sm:grid-cols-2">
      {keys.map((key) => {
        const value = values[key];
        const { label, hint } = settingText[key];
        return typeof value === 'boolean'
          ? <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={value} onChange={(event) => change(key, event.currentTarget.checked)} />{label}</label>
          : <Field key={key} label={label} hint={hint} error={errors[key]}>{(props) => <input {...props} className="control"
            inputMode={key === 'METRIC_CHECKPOINTS_HOURS' ? 'text' : 'decimal'} value={value ?? ''} onChange={(event) => change(key, event.currentTarget.value)} />}</Field>;
      })}
    </div>
    <ErrorText error={save.error} />
    {save.isSuccess && <p role="status" className="text-success">Đã lưu.</p>}
    <Button variant="primary" type="submit" pending={save.isPending} className="justify-self-start">Lưu luật chung</Button>
  </form>;
}

const catalogText: Record<CatalogName, { tab: string; about: string; market?: boolean }> = {
  industries: { tab: 'Ngành', about: 'Ngành của thương hiệu. Mục đầu tiên là ngành mặc định khi thương hiệu mới chưa chọn.' },
  areas: { tab: 'Khu vực', about: 'Khu vực để chọn khi thêm địa chỉ, chi nhánh.' },
  knowledgeStreams: { tab: 'Mảng nội dung', about: 'Kho kiến thức chia theo các mảng này.' },
  knowledgeSources: { tab: 'Tài liệu nguồn', about: 'Tài liệu đã nạp vào kho kiến thức và các phần của từng tài liệu, để duyệt theo từng phần.' },
  channels: { tab: 'Kênh', about: 'Kênh đăng bài. Tên miền dùng để kiểm link bài đăng.', market: true },
  contentTypes: { tab: 'Loại nội dung', about: 'Loại nội dung của một gói việc trong chiến dịch.', market: true },
  templates: { tab: 'Mẫu brief', about: 'Mục tiêu chiến dịch và lời gợi ý brief đi kèm.', market: true },
  adLabels: { tab: 'Nhãn quảng cáo', about: 'Bài trả phí phải ghi một trong các nhãn này. Nhãn đầu tiên được gợi ý sẵn.', market: true },
};
const visible = catalogNames.filter((name) => creatorMarket || !catalogText[name].market);

function Catalogs({ meta, usage }: { meta: Meta; usage: CatalogUsage }) {
  const [current, setCurrent] = useState<CatalogName>('industries');
  return <>
    <TabStrip label="Chọn danh mục" value={current} onChange={setCurrent} items={visible.map((name) => ({ id: name, label: catalogText[name].tab }))} />
    {visible.map((name) => <div key={name} hidden={name !== current}><CatalogEditor name={name} saved={meta[name]} usage={usage} /></div>)}
  </>;
}

/** One entry while being edited. `code` is empty until a new entry is first saved: it is made from the name. */
type Row = { key: number; code: string; label: string; extra: string; sections: Row[] };
type Saved = Meta[CatalogName];

const slug = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** Gives new rows a code no other row has. */
function withCodes(rows: Row[], max: number) {
  const taken = new Set(rows.map((row) => row.code));
  return rows.map((row) => {
    if (row.code) return row;
    const base = slug(row.label).slice(0, max - 3) || 'muc';
    let code = base;
    for (let n = 2; taken.has(code); n++) code = `${base}_${n}`;
    taken.add(code);
    return { ...row, code };
  });
}

function toRows(name: CatalogName, saved: Saved, nextKey: () => number): Row[] {
  return saved.map((item) => {
    const row: Row = { key: nextKey(), code: '', label: '', extra: '', sections: [] };
    if (typeof item === 'string') return { ...row, code: item, label: item };
    const sections = 'sections' in item ? toRows('areas', item.sections, nextKey) : [];
    const extra = 'domains' in item ? item.domains.join(', ') : 'brief' in item ? item.brief : '';
    return { ...row, code: item.id, label: item.label, extra, sections };
  });
}

function toItems(name: CatalogName, rows: Row[]): unknown[] {
  if (name === 'adLabels') return rows.map((row) => row.label);
  return withCodes(rows, name === 'knowledgeSources' ? 40 : 80).map((row) => ({
    id: row.code, label: row.label,
    ...(name === 'channels' ? { domains: row.extra.split(/[\s,]+/).filter(Boolean) } : {}),
    ...(name === 'templates' ? { brief: row.extra.trim() } : {}),
    ...(name === 'knowledgeSources' ? { sections: withCodes(row.sections, 20).map((part) => ({ id: part.code, label: part.label })) } : {}),
  }));
}

function CatalogEditor({ name, saved, usage }: { name: CatalogName; saved: Saved; usage: CatalogUsage }) {
  const counter = useRef(0);
  const nextKey = () => counter.current++;
  const [rows, setRows] = useState(() => toRows(name, saved, nextKey));
  const [problem, setProblem] = useState<string>();
  const save = useApiAction<unknown>();
  const change = (next: Row[]) => { setRows(next); setProblem(undefined); save.reset(); };
  const edit = (key: number, values: Partial<Row>) => change(rows.map((row) => (row.key === key ? { ...row, ...values } : row)));
  const add = () => change([...rows, { key: nextKey(), code: '', label: '', extra: '', sections: [] }]);
  const lift = (index: number) => change(rows.map((row, at) => (at === index - 1 ? rows[index] : at === index ? rows[index - 1] : row)));
  return <form className="grid gap-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!rows.length) return setProblem('Cần ít nhất một mục.');
    const parsed = metaResponseSchema.shape[name].safeParse(toItems(name, rows));
    if (!parsed.success) {
      const [index, field, part] = parsed.error.issues[0].path;
      const where = `Mục ${Number(index ?? 0) + 1}`;
      return setProblem(field === 'domains' ? `${where}: ghi tên miền như tiktok.com, cách nhau bằng dấu phẩy.`
        : field === 'brief' ? `${where}: thêm lời gợi ý brief.`
          : field === 'sections' ? `${where}: phần ${Number(part ?? 0) + 1} chưa có tên hoặc quá dài.`
            : `${where}: thêm tên, tối đa 120 ký tự.`);
    }
    save.mutate({ path: `/admin/settings/catalogs/${name}`, method: 'PUT', body: { items: parsed.data } },
      { onSuccess: (result) => setRows(toRows(name, settingsResponseSchema.parse(result).meta[name], nextKey)) });
  }}>
    <p className="text-sm text-muted">{catalogText[name].about}</p>
    <ul className="grid gap-0">
      {rows.map((row, index) => {
        const used = name === 'adLabels' ? undefined : usage[name]?.[row.code];
        const title = row.label.trim() || `mục ${index + 1}`;
        return <li key={row.key} className="grid gap-2 border-t border-line py-3">
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label={`Tên, mục ${index + 1}`} placeholder="Tên hiển thị" className="control min-w-0 flex-1 basis-40" value={row.label}
              maxLength={120} onChange={(event) => edit(row.key, { label: event.currentTarget.value })} />
            <Button variant="ghost" aria-label={`Đưa ${title} lên trên`} title="Đưa lên trên" disabled={index === 0} onClick={() => lift(index)}><ArrowUp className="size-4" aria-hidden /></Button>
            <Button variant="ghost" aria-label={`Xoá ${title}`} title={used ? 'Đang dùng nên không xoá được' : 'Xoá'} disabled={Boolean(used)}
              onClick={() => change(rows.filter((other) => other.key !== row.key))}><Trash2 className="size-4" aria-hidden /></Button>
          </div>
          {name === 'channels' && <input aria-label={`Tên miền của ${title}`} placeholder="Tên miền, ví dụ: tiktok.com" className="control" value={row.extra}
            onChange={(event) => edit(row.key, { extra: event.currentTarget.value })} />}
          {name === 'templates' && <textarea aria-label={`Lời gợi ý brief của ${title}`} placeholder="Lời gợi ý brief" className="control" value={row.extra}
            onChange={(event) => edit(row.key, { extra: event.currentTarget.value })} />}
          {used && <small className="text-muted">Đang dùng ở {used}. Đổi tên được, không xoá được.</small>}
          {name === 'knowledgeSources' && <Sections source={row} usage={usage.knowledgeSections ?? {}} nextKey={nextKey} change={(sections) => edit(row.key, { sections })} />}
        </li>;
      })}
    </ul>
    <Button className="justify-self-start" onClick={add}><Plus className="size-4" aria-hidden />Thêm mục</Button>
    <ErrorText error={problem ? new Error(problem) : save.error} />
    {save.isSuccess && <p role="status" className="text-success">Đã lưu danh mục.</p>}
    <Button variant="primary" type="submit" pending={save.isPending} className="justify-self-start">Lưu danh mục {catalogText[name].tab.toLowerCase()}</Button>
  </form>;
}

function Sections({ source, usage, nextKey, change }: { source: Row; usage: Record<string, string>; nextKey: () => number; change: (rows: Row[]) => void }) {
  return <details className="pl-3">
    <summary className="flex min-h-11 cursor-pointer items-center text-sm sm:min-h-8">{source.sections.length} phần</summary>
    <ul className="grid gap-2">
      {source.sections.map((part, index) => {
        const used = source.code && part.code ? usage[`${source.code}/${part.code}`] : undefined;
        return <li key={part.key} className="grid gap-1">
          <div className="flex items-center gap-2">
            <input aria-label={`Tên phần ${index + 1}`} placeholder="Tên phần" className="control min-w-0 flex-1" value={part.label} maxLength={120}
              onChange={(event) => change(source.sections.map((other) => (other.key === part.key ? { ...other, label: event.currentTarget.value } : other)))} />
            <Button variant="ghost" aria-label={`Xoá phần ${part.label || index + 1}`} title={used ? 'Đang dùng nên không xoá được' : 'Xoá'} disabled={Boolean(used)}
              onClick={() => change(source.sections.filter((other) => other.key !== part.key))}><Trash2 className="size-4" aria-hidden /></Button>
          </div>
          {used && <small className="text-muted">Đang dùng ở {used}.</small>}
        </li>;
      })}
    </ul>
    <Button className="mt-2" onClick={() => change([...source.sections, { key: nextKey(), code: '', label: '', extra: '', sections: [] }])}>
      <Plus className="size-4" aria-hidden />Thêm phần</Button>
  </details>;
}
