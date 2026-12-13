'use client';

import {
  brandOverviewPageSchema, channelTypeLabels, channelTypeSchema, knowledgeDetailSchema, knowledgeKindLabels, knowledgeKindSchema,
  knowledgeLevelLabels, knowledgeLevelSchema, knowledgeListSchema, knowledgeMergeLabels, knowledgeMergeSchema, knowledgePayloadExamples,
  knowledgeResolvedSchema, knowledgeStatusLabels, questionSetPayloadSchema, rulePayloadSchema, scriptTemplatePayloadSchema, templatePlaceholders,
  type ChannelType, type KnowledgeDetail, type KnowledgeEntry, type KnowledgeIssue, type KnowledgeKind, type KnowledgeLevel, type KnowledgeMerge,
} from '@campaign/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, TabStrip, Table } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useSession } from '@/lib/use-api';

type View = KnowledgeLevel | 'all' | 'drafts' | 'resolve';
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const scopeLabel = (row: { level: KnowledgeLevel; scopeCode: string | null; brandName: string | null }) =>
  `${knowledgeLevelLabels[row.level]}${row.scopeCode ? ` · ${row.scopeCode}` : ''}${row.brandName ? ` · ${row.brandName}` : ''}`;

/** Field errors from the API, with their path, so a long JSON payload can be fixed where it fails. */
function Issues({ error, issues }: { error?: unknown; issues?: KnowledgeIssue[] }) {
  const details = issues ?? (error instanceof ApiFailure && Array.isArray(error.details) ? error.details as KnowledgeIssue[] : []);
  if (!details.length) return <ErrorText error={error} />;
  return <ul className="knowledge-issues" role="alert">{details.map((issue) => <li key={`${issue.path}${issue.message}`}><code>{issue.path}</code> {issue.message}</li>)}</ul>;
}

function parseJson(text: string): { value?: unknown; error?: string } {
  try { return { value: JSON.parse(text) }; } catch { return { error: 'Nội dung chưa đúng định dạng JSON.' }; }
}

function PayloadView({ kind, payload }: { kind: KnowledgeKind; payload: unknown }) {
  if (kind === 'script_template') {
    const template = scriptTemplatePayloadSchema.safeParse(payload).data;
    if (template) return <div className="knowledge-payload">
      <ol className="run-list">{template.beats.map((beat) => <li key={beat.section}><strong>{beat.seconds} giây.</strong> {beat.line}</li>)}</ol>
      <p className="text-sm text-muted">Tổng {template.duration.min}–{template.duration.max} giây</p>
      <p className="run-caption">{template.caption}{template.hashtags.length ? `\n\n${template.hashtags.join(' ')}` : ''}</p>
      <ol className="run-list">{template.shots.map((shot) => <li key={shot.description}>{shot.description} <span className="text-muted">Chữ trên màn hình: {shot.onScreen === 'dish' ? 'tên món' : shot.onScreen === 'persona' ? 'người kể' : 'địa chỉ'}</span></li>)}</ol>
    </div>;
  }
  if (kind === 'question_set') {
    const set = questionSetPayloadSchema.safeParse(payload).data;
    if (set) return <ol className="run-list">{set.questions.map((item) => <li key={item.id}>{item.text}{item.hint && <span className="block text-sm text-muted">{item.hint}</span>}</li>)}</ol>;
  }
  if (kind === 'rule') {
    const rule = rulePayloadSchema.safeParse(payload).data;
    if (rule) return <div className="knowledge-payload"><p>{rule.text}</p>{rule.bannedPhrases.length > 0 && <p className="text-sm">Cụm từ bị cấm: {rule.bannedPhrases.map((phrase) => `«${phrase}»`).join(', ')}</p>}</div>;
  }
  return <pre className="run-raw">{pretty(payload)}</pre>;
}

function ChannelPicker({ value, onChange }: { value: ChannelType[]; onChange: (value: ChannelType[]) => void }) {
  return <fieldset className="knowledge-channels">
    <legend className="field-label text-[13px] font-medium">Áp dụng cho</legend>
    {channelTypeSchema.options.map((type) => <label key={type} className="inline-flex min-h-9 items-center gap-2 text-sm">
      <input type="checkbox" checked={value.includes(type)} onChange={(event) => onChange(event.currentTarget.checked ? [...value, type] : value.filter((item) => item !== type))} />
      {channelTypeLabels[type]}
    </label>)}
    <small className="text-muted">Không chọn là áp dụng cho mọi loại kênh.</small>
  </fieldset>;
}

function MergeSelect({ value, onChange }: { value: KnowledgeMerge; onChange: (value: KnowledgeMerge) => void }) {
  return <Field label="Khi tầng khác có cùng mã">{(props) => <select {...props} className="control" value={value} onChange={(event) => onChange(event.currentTarget.value as KnowledgeMerge)}>
    {knowledgeMergeSchema.options.map((merge) => <option key={merge} value={merge}>{knowledgeMergeLabels[merge]}</option>)}
  </select>}</Field>;
}

const PlaceholderHint = ({ kind }: { kind: KnowledgeKind }) => kind === 'script_template'
  ? <p className="text-sm text-muted">Ô điền sẵn: {Object.entries(templatePlaceholders).map(([key, label]) => `{${key}} ${label.toLowerCase()}`).join(', ')}.</p>
  : null;

function DraftEditor({ detail, isAdmin }: { detail: KnowledgeDetail; isAdmin: boolean }) {
  const { item } = detail;
  const [title, setTitle] = useState(item.title);
  const [merge, setMerge] = useState(item.mergePolicy);
  const [channels, setChannels] = useState(item.channelTypes);
  const [note, setNote] = useState(item.changeNote ?? '');
  const [payload, setPayload] = useState(pretty(item.payload));
  const [jsonError, setJsonError] = useState<string>();
  const save = useApiAction();
  const publish = useApiAction();
  const discard = useApiAction();
  const dirty = title !== item.title || merge !== item.mergePolicy || note !== (item.changeNote ?? '') || payload !== pretty(item.payload) ||
    channels.join() !== item.channelTypes.join();
  const submit = () => {
    const parsed = parseJson(payload);
    setJsonError(parsed.error);
    if (parsed.error) return;
    save.mutate({ path: `/admin/knowledge/${item.id}`, method: 'PATCH', body: { title, payload: parsed.value, mergePolicy: merge, channelTypes: channels, changeNote: note.trim() || null } });
  };
  return <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <Field label="Tên">{(props) => <input {...props} className="control" value={title} maxLength={160} onChange={(event) => setTitle(event.currentTarget.value)} />}</Field>
    <MergeSelect value={merge} onChange={setMerge} />
    <ChannelPicker value={channels} onChange={setChannels} />
    <Field label="Nội dung (JSON)" error={jsonError}>{(props) => <textarea {...props} className="control knowledge-json" rows={16} spellCheck={false} value={payload} onChange={(event) => setPayload(event.currentTarget.value)} />}</Field>
    <PlaceholderHint kind={item.kind} />
    <Field label="Ghi chú thay đổi">{(props) => <input {...props} className="control" value={note} maxLength={500} onChange={(event) => setNote(event.currentTarget.value)} />}</Field>
    <Issues error={save.error} />
    {!dirty && detail.issues.length > 0 && <><p className="text-sm font-medium">Cần sửa trước khi phát hành</p><Issues issues={detail.issues} /></>}
    <Issues error={publish.error ?? discard.error} />
    <div className="flex flex-wrap items-center gap-2">
      {isAdmin && <Button variant="primary" pending={publish.isPending} disabled={dirty || detail.issues.length > 0}
        onClick={() => publish.mutate({ path: `/admin/knowledge/${item.id}/publish` })}>Phát hành v{item.version}</Button>}
      <Button type="submit" pending={save.isPending} disabled={!dirty}>Lưu bản nháp</Button>
      {isAdmin && <Button variant="ghost" pending={discard.isPending} onClick={() => discard.mutate({ path: `/admin/knowledge/${item.id}/archive` })}>Bỏ bản nháp</Button>}
    </div>
    <p className="text-sm text-muted">{dirty ? 'Lưu bản nháp trước khi phát hành. ' : ''}{isAdmin ? 'Phát hành xong, các bài làm sau đó dùng bản mới; bài đang làm giữ bản cũ.' : 'Quản trị viên sẽ phát hành bản nháp này.'}</p>
  </form>;
}

function Detail({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const detail = useApi(`/admin/knowledge/${id}`, knowledgeDetailSchema);
  const session = useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const draft = useApiAction<{ id: string }>();
  const data = detail.data;
  return <Load loading={detail.isLoading} error={detail.error} retry={() => void detail.refetch()}>
    {data && <div className="run-detail">
      <header>
        <p className="text-muted">{scopeLabel(data.item)} · {knowledgeKindLabels[data.item.kind]}</p>
        <h3>{data.item.title} <span className="knowledge-status" data-status={data.item.status}>v{data.item.version} · {knowledgeStatusLabels[data.item.status]}</span></h3>
        <p className="run-mono text-sm">{data.item.key}</p>
        <p className="text-sm">{data.usedBy.length ? `Được đọc ở: ${data.usedBy.join(', ')}` : 'Chưa bước nào đọc mục này; lưu để dùng cho các bước sau.'} · {data.runs} lần chạy đã dùng</p>
        {data.item.status !== 'draft' && <div className="run-actions">
          <Button pending={draft.isPending} onClick={() => draft.mutate({ path: `/admin/knowledge/${data.item.id}/draft` }, { onSuccess: (result) => setId(result.id) })}>
            {data.item.status === 'published' ? 'Tạo bản nháp để sửa' : 'Dùng lại phiên bản này'}
          </Button>
          <Issues error={draft.error} />
        </div>}
      </header>

      {data.item.status === 'draft'
        ? <section><h4>Bản nháp</h4><DraftEditor key={data.item.updatedAt} detail={data} isAdmin={isAdmin} /></section>
        : <section><h4>Nội dung</h4><PayloadView kind={data.item.kind} payload={data.item.payload} />
          <details className="run-details"><summary>Xem JSON</summary><pre className="run-raw">{pretty(data.item.payload)}</pre></details></section>}

      <section>
        <h4>Cách áp dụng</h4>
        <dl className="run-facts">
          <div><dt>Khi trùng mã</dt><dd>{knowledgeMergeLabels[data.item.mergePolicy]}</dd></div>
          <div><dt>Loại kênh</dt><dd>{data.item.channelTypes.length ? data.item.channelTypes.map((type) => channelTypeLabels[type]).join(', ') : 'Mọi loại'}</dd></div>
          {data.item.source && <div><dt>Nguồn</dt><dd>{data.item.source.doc}{data.item.source.page ? `, trang ${data.item.source.page}` : ''}</dd></div>}
        </dl>
      </section>

      <section>
        <h4>Phiên bản</h4>
        <ol className="knowledge-versions">{data.versions.map((version) => <li key={version.id}>
          <button type="button" className="inline-link" disabled={version.id === data.item.id} onClick={() => setId(version.id)}>v{version.version}</button>
          {' '}<span className="knowledge-status" data-status={version.status}>{knowledgeStatusLabels[version.status]}</span>
          <span className="text-sm text-muted"> · {dateTime(version.publishedAt ?? version.createdAt)}{version.createdByName ? ` · ${version.createdByName}` : ''}{version.changeNote ? ` · ${version.changeNote}` : ''}</span>
        </li>)}</ol>
      </section>
    </div>}
  </Load>;
}

function Create({ open, setOpen, onCreated }: { open: boolean; setOpen: (open: boolean) => void; onCreated: (id: string) => void }) {
  const brands = useApi('/admin/brands?filter=all&page=1&pageSize=100', brandOverviewPageSchema, open);
  const [level, setLevel] = useState<KnowledgeLevel>('industry');
  const [scopeCode, setScopeCode] = useState('fnb');
  const [brandId, setBrandId] = useState('');
  const [kind, setKind] = useState<KnowledgeKind>('principle');
  const [key, setKey] = useState('');
  const [title, setTitle] = useState('');
  const [merge, setMerge] = useState<KnowledgeMerge>('override');
  const [payload, setPayload] = useState(pretty(knowledgePayloadExamples.principle));
  const [jsonError, setJsonError] = useState<string>();
  const create = useApiAction<{ id: string }>();
  const submit = () => {
    const parsed = parseJson(payload);
    setJsonError(parsed.error);
    if (parsed.error) return;
    create.mutate({ path: '/admin/knowledge', body: {
      level, kind, key, title, payload: parsed.value, mergePolicy: merge,
      scopeCode: level === 'industry' || level === 'sub_industry' ? scopeCode : null, brandId: level === 'brand' ? brandId || null : null,
    } }, { onSuccess: (result) => { setOpen(false); onCreated(result.id); } });
  };
  return <Modal side open={open} setOpen={setOpen} title="Thêm kiến thức" description="Mục mới là bản nháp. Quản trị viên phát hành thì các bước mới đọc được.">
    <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <Field label="Tầng">{(props) => <select {...props} className="control" value={level} onChange={(event) => setLevel(event.currentTarget.value as KnowledgeLevel)}>
        {knowledgeLevelSchema.options.map((item) => <option key={item} value={item}>{knowledgeLevelLabels[item]}</option>)}
      </select>}</Field>
      {(level === 'industry' || level === 'sub_industry') && <Field label={level === 'industry' ? 'Mã ngành' : 'Mã nhóm nhỏ'} hint={level === 'industry' ? 'Ví dụ fnb.' : 'Ví dụ ca_phe, tra_sua.'}>
        {(props) => <input {...props} className="control mono" value={scopeCode} onChange={(event) => setScopeCode(event.currentTarget.value.trim())} />}</Field>}
      {level === 'brand' && <Field label="Thương hiệu">{(props) => <select {...props} className="control" value={brandId} onChange={(event) => setBrandId(event.currentTarget.value)}>
        <option value="">Chọn thương hiệu</option>
        {brands.data?.data.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
      </select>}</Field>}
      <Field label="Loại">{(props) => <select {...props} className="control" value={kind} onChange={(event) => {
        const next = event.currentTarget.value as KnowledgeKind;
        setKind(next);
        setPayload(pretty(knowledgePayloadExamples[next]));
        setMerge(next === 'rule' ? 'additive' : 'override');
      }}>{knowledgeKindSchema.options.map((item) => <option key={item} value={item}>{knowledgeKindLabels[item]}</option>)}</select>}</Field>
      <Field label="Mã" hint="Cùng mã ở tầng hẹp hơn sẽ thay mục ở tầng rộng hơn. Bước Kịch bản đọc story_video.script và story_video.question.">
        {(props) => <input {...props} className="control mono" value={key} maxLength={80} required onChange={(event) => setKey(event.currentTarget.value.trim())} />}</Field>
      <Field label="Tên">{(props) => <input {...props} className="control" value={title} maxLength={160} required onChange={(event) => setTitle(event.currentTarget.value)} />}</Field>
      <MergeSelect value={merge} onChange={setMerge} />
      <Field label="Nội dung (JSON)" error={jsonError}>{(props) => <textarea {...props} className="control knowledge-json" rows={14} spellCheck={false} value={payload} onChange={(event) => setPayload(event.currentTarget.value)} />}</Field>
      <PlaceholderHint kind={kind} />
      <Issues error={create.error} />
      <div><Button type="submit" variant="primary" pending={create.isPending}>Tạo bản nháp</Button></div>
    </form>
  </Modal>;
}

function Import({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const [text, setText] = useState('');
  const [jsonError, setJsonError] = useState<string>();
  const run = useApiAction<{ created: number }>();
  const submit = () => {
    const parsed = parseJson(text);
    setJsonError(parsed.error);
    if (parsed.error) return;
    run.mutate({ path: '/admin/knowledge/import', body: Array.isArray(parsed.value) ? { items: parsed.value } : parsed.value });
  };
  return <Modal side open={open} setOpen={(value) => { setOpen(value); if (!value) run.reset(); }} title="Nhập nhiều mục"
    description="Dán một mảng JSON, mỗi phần tử có level, kind, key, title, payload; thêm scopeCode cho Ngành hoặc Nhóm nhỏ, brandId cho Thương hiệu. Tất cả vào thành bản nháp; một mục sai thì không mục nào được nhập.">
    <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <Field label="Danh sách (JSON)" error={jsonError}>{(props) => <textarea {...props} className="control knowledge-json" rows={18} spellCheck={false} value={text}
        placeholder={pretty([{ level: 'system', kind: 'principle', key: 'principle.one-idea', title: 'Một ý mỗi video', payload: { text: 'Mỗi video chỉ nói một ý chính.' }, source: { doc: 'content_os_v3', page: 9 } }])}
        onChange={(event) => setText(event.currentTarget.value)} />}</Field>
      <Issues error={run.error} />
      {run.data && <p className="text-sm" role="status">Đã nhập {run.data.created} mục thành bản nháp.</p>}
      <div><Button type="submit" pending={run.isPending} disabled={!text.trim()}>Nhập thành bản nháp</Button></div>
    </form>
  </Modal>;
}

function Resolved() {
  const brands = useApi('/admin/brands?filter=all&page=1&pageSize=100', brandOverviewPageSchema);
  const [brandId, setBrandId] = useState('');
  const chosen = brandId || brands.data?.data[0]?.id || '';
  const resolved = useApi(`/admin/knowledge/resolve/${chosen}`, knowledgeResolvedSchema, Boolean(chosen));
  return <div className="grid gap-4">
    <div className="max-w-sm"><Field label="Thương hiệu" hint="Các bước làm bài của quán này đọc đúng danh sách dưới đây.">{(props) => <select {...props} className="control" value={chosen} onChange={(event) => setBrandId(event.currentTarget.value)}>
      {brands.data?.data.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
    </select>}</Field></div>
    <Load loading={resolved.isLoading} error={resolved.error} retry={() => void resolved.refetch()}>
      {resolved.data && <>
        <p className="text-sm text-muted">Ngành {resolved.data.brand.industry}{resolved.data.brand.subIndustry ? ` · nhóm ${resolved.data.brand.subIndustry}` : ' · chưa gắn nhóm nhỏ'} · {channelTypeLabels[resolved.data.brand.channelType as ChannelType] ?? resolved.data.brand.channelType}</p>
        {resolved.data.missing.length > 0 && <ul className="knowledge-issues" role="alert">{resolved.data.missing.map((line) => <li key={line}>{line}</li>)}</ul>}
        <Table rows={resolved.data.items} keyOf={(row) => row.id} columns={[
          { label: 'Mục', render: (row) => <><span className="font-medium">{row.title}</span><span className="block run-mono text-xs text-muted">{row.key} · v{row.version}</span></> },
          { label: 'Loại', render: (row) => knowledgeKindLabels[row.kind] },
          { label: 'Tầng', render: (row) => knowledgeLevelLabels[row.level] },
          { label: 'Áp dụng', render: (row) => (row.effective ? 'Có' : <span className="text-muted">{row.note ?? 'Không'}</span>) },
        ]} />
      </>}
    </Load>
  </div>;
}

function Used({ row }: { row: KnowledgeEntry }): ReactNode {
  return row.usedBy.length ? row.usedBy.join(', ') : <span className="text-muted">Chưa bước nào đọc</span>;
}

/** Staff push knowledge in as drafts; admins publish; every job records which versions it read. */
export function KnowledgeStudio() {
  const [view, setView] = useState<View>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('open');
    if (id) setOpenId(id);
  }, []);
  const params = new URLSearchParams({
    level: view === 'all' || view === 'drafts' || view === 'resolve' ? 'all' : view, drafts: view === 'drafts' ? '1' : '0', ...(q ? { q } : {}),
  });
  const list = useApi(`/admin/knowledge?${params}`, knowledgeListSchema, view !== 'resolve');
  const counts = list.data?.counts;
  return <>
    <PageHeader title="Kho kiến thức" description="Những gì các bước làm bài đọc, theo tầng Hệ thống → Ngành → Nhóm nhỏ → Thương hiệu. Sửa trên bản nháp; phát hành thì bài làm sau đó dùng bản mới."
      action={<div className="flex flex-wrap gap-2"><Button onClick={() => setImporting(true)}>Nhập nhiều mục</Button><Button variant="primary" onClick={() => setCreating(true)}>Thêm kiến thức</Button></div>} />
    <TabStrip label="Lọc kiến thức" value={view} onChange={setView} items={[
      { id: 'all', label: 'Tất cả', count: counts?.all },
      ...knowledgeLevelSchema.options.map((level) => ({ id: level, label: knowledgeLevelLabels[level], count: counts?.[level] })),
      { id: 'drafts', label: 'Bản nháp', count: counts?.drafts },
      { id: 'resolve', label: 'Theo quán' },
    ]} />
    {view === 'resolve' ? <Resolved /> : <>
      <div className="mb-4 max-w-sm"><Field label="Tìm">{(props) => <input {...props} className="control" type="search" placeholder="Tên, mã, ngành hoặc quán" value={typed} onChange={(event) => setTyped(event.currentTarget.value)} />}</Field></div>
      <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
        {list.data?.data.length ? <Table rows={list.data.data} keyOf={(row) => `${row.scope} ${row.key}`} onRowClick={(row) => setOpenId(row.draft?.id ?? row.published?.id ?? null)} columns={[
          { label: 'Mục', render: (row) => <><span className="font-medium">{row.title}</span><span className="block run-mono text-xs text-muted">{row.key}</span></> },
          { label: 'Loại', render: (row) => knowledgeKindLabels[row.kind] },
          { label: 'Tầng', render: (row) => scopeLabel(row) },
          { label: 'Đang dùng', render: (row) => (row.published ? `v${row.published.version}` : <span className="text-muted">—</span>) },
          { label: 'Bản nháp', render: (row) => (row.draft ? `v${row.draft.version}` : <span className="text-muted">—</span>) },
          { label: 'Được đọc ở', render: (row) => <Used row={row} /> },
          { label: 'Lần chạy', numeric: true, render: (row) => row.runs },
        ]} /> : <Empty text={q ? 'Không có mục nào khớp.' : view === 'drafts' ? 'Không có bản nháp nào.' : 'Tầng này chưa có kiến thức.'} />}
      </Load>
    </>}
    <Modal side open={openId !== null} setOpen={(value) => { if (!value) setOpenId(null); }} title="Chi tiết kiến thức">
      {openId && <Detail key={openId} initialId={openId} />}
    </Modal>
    <Create open={creating} setOpen={setCreating} onCreated={setOpenId} />
    <Import open={importing} setOpen={setImporting} />
  </>;
}
