'use client';

import {
  brandOverviewPageSchema, channelTypeLabels, channelTypeSchema, knowledgeDetailSchema, knowledgeKindLabels, knowledgeKindSchema,
  knowledgeLevelLabels, knowledgeLevelSchema, knowledgeListSchema, knowledgeMergeLabels, knowledgeMergeSchema, knowledgePayloadExamples,
  knowledgePayloadSchemas, knowledgeResolvedSchema, knowledgeStatusLabels, questionSetPayloadSchema, rulePayloadSchema,
  scriptTemplatePayloadSchema, templatePlaceholders, evalOutcomeLabels, jobCheckRuleLabels, jobRunKindLabels,
  type ChannelType, type EvalResult, type EvalRun, type KnowledgeRelease, type KnowledgeCatalog, type KnowledgeDetail, type KnowledgeEntry, type KnowledgeIssue, type KnowledgeKind, type KnowledgeLevel, type KnowledgeMerge,
  knowledgeSlots, samenessLimit, scriptSameness, voiceFieldLabels, voicePayloadSchema,
} from '@campaign/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, TabStrip, Table } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';

type View = KnowledgeLevel | 'all' | 'drafts' | 'resolve' | 'sources';
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const scopeLabel = (row: { level: KnowledgeLevel; scopeCode: string | null; brandName: string | null }) =>
  `${knowledgeLevelLabels[row.level]}${row.scopeCode ? ` · ${row.scopeCode}` : ''}${row.brandName ? ` · ${row.brandName}` : ''}`;

/** Field errors from the API, with their path, so a long JSON payload can be fixed where it fails. */
export function Issues({ error, issues }: { error?: unknown; issues?: KnowledgeIssue[] }) {
  const details = issues ?? (error instanceof ApiFailure && Array.isArray(error.details) ? error.details as KnowledgeIssue[] : []);
  if (!details.length) return <ErrorText error={error} />;
  return <ul className="knowledge-issues" role="alert">{details.map((issue) => <li key={`${issue.path}${issue.message}`}><code>{issue.path}</code> {issue.message}</li>)}</ul>;
}

function parseJson(text: string): { value?: unknown; error?: string } {
  try { return { value: JSON.parse(text) }; } catch { return { error: 'Nội dung chưa đúng định dạng JSON.' }; }
}

function PayloadView({ kind, payload }: { kind: KnowledgeKind; payload: unknown }) {
  if (kind === 'script_template') {
    const parsed = scriptTemplatePayloadSchema.safeParse(payload).data;
    if (parsed?.format === 'formula') return <div className="knowledge-payload">
      <p className="knowledge-formula">{parsed.structure.join(' → ')}</p>
      <p>{parsed.principle}</p>
    </div>;
    const template = parsed?.format === 'story_video' ? parsed : undefined;
    if (template) return <div className="knowledge-payload">
      <ol className="run-list">{template.beats.map((beat) => <li key={beat.section}><strong>{beat.seconds} giây.</strong> {beat.line}</li>)}</ol>
      <p className="text-sm text-muted">Tổng {template.duration.min}–{template.duration.max} giây</p>
      <p className="run-caption">{template.caption}{template.hashtags.length ? `\n\n${template.hashtags.join(' ')}` : ''}</p>
      <ol className="run-list">{template.shots.map((shot) => <li key={shot.description}>{shot.description} <span className="text-muted">Chữ trên màn hình: {shot.onScreen === 'dish' ? 'tên món, sản phẩm' : shot.onScreen === 'persona' ? 'người kể' : 'địa chỉ'}</span></li>)}</ol>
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
  if (kind === 'principle') {
    const principle = knowledgePayloadSchemas.principle.safeParse(payload).data;
    if (principle) return <div className="knowledge-payload"><p>{principle.text}</p>{principle.note && <p className="text-sm text-muted">{principle.note}</p>}</div>;
  }
  if (kind === 'rubric') {
    const rubric = knowledgePayloadSchemas.rubric.safeParse(payload).data;
    if (rubric) return <ol className="run-list">{rubric.criteria.map((item) => <li key={item.id}>{item.text} <span className="text-sm text-muted">· {checkers[item.checkedBy]}</span></li>)}</ol>;
  }
  if (kind === 'prompt') {
    const prompt = knowledgePayloadSchemas.prompt.safeParse(payload).data;
    if (prompt) return <div className="knowledge-payload"><p className="run-caption">{prompt.text}</p>{prompt.note && <p className="text-sm text-muted">{prompt.note}</p>}</div>;
  }
  if (kind === 'voice') {
    const voice = voicePayloadSchema.safeParse(payload).data;
    if (voice) return <dl className="knowledge-voice">{(Object.keys(voiceFieldLabels) as (keyof typeof voiceFieldLabels)[]).flatMap((field) => voice[field]
      ? [<div key={field}><dt className="text-muted">{voiceFieldLabels[field]}</dt><dd>{voice[field]}</dd></div>] : [])}</dl>;
  }
  if (kind === 'concept_pattern') {
    const concept = knowledgePayloadSchemas.concept_pattern.safeParse(payload).data;
    if (concept) return <div className="knowledge-payload"><p>{concept.description}</p>{concept.example && <p className="text-sm text-muted">Ví dụ: {concept.example}</p>}</div>;
  }
  return <pre className="run-raw">{pretty(payload)}</pre>;
}

const checkers = { code: 'kiểm bằng code', reviewer: 'người xem', judge: 'chấm tự động (chưa có)' } as const;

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

/** Lines of work from Settings. None ticked: every line reads the item. */
function StreamPicker({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const meta = useMeta();
  return <fieldset className="knowledge-channels">
    <legend className="field-label text-[13px] font-medium">Mảng</legend>
    {meta.data?.knowledgeStreams.map((stream) => <label key={stream.id} className="inline-flex min-h-9 items-center gap-2 text-sm">
      <input type="checkbox" checked={value.includes(stream.id)} onChange={(event) => onChange(event.currentTarget.checked ? [...value, stream.id] : value.filter((item) => item !== stream.id))} />
      {stream.label}
    </label>)}
    <small className="text-muted">Không chọn là dùng cho mọi mảng.</small>
  </fieldset>;
}

function useStreamLabel() {
  const meta = useMeta();
  return (streams: string[]) => (streams.length
    ? streams.map((id) => meta.data?.knowledgeStreams.find((stream) => stream.id === id)?.label ?? id).join(', ')
    : 'Mọi mảng');
}

function MergeSelect({ value, onChange }: { value: KnowledgeMerge; onChange: (value: KnowledgeMerge) => void }) {
  return <Field label="Khi tầng khác có cùng mã">{(props) => <select {...props} className="control" value={value} onChange={(event) => onChange(event.currentTarget.value as KnowledgeMerge)}>
    {knowledgeMergeSchema.options.map((merge) => <option key={merge} value={merge}>{knowledgeMergeLabels[merge]}</option>)}
  </select>}</Field>;
}

const PlaceholderHint = ({ kind, payload }: { kind: KnowledgeKind; payload?: unknown }) => kind === 'script_template' &&
  (payload as { format?: string } | undefined)?.format !== 'formula'
  ? <p className="text-sm text-muted">Ô điền sẵn: {Object.entries(templatePlaceholders).map(([key, label]) => `{${key}} ${label.toLowerCase()}`).join(', ')}.</p>
  : null;

function DraftEditor({ detail, isAdmin }: { detail: KnowledgeDetail; isAdmin: boolean }) {
  const { item } = detail;
  const [title, setTitle] = useState(item.title);
  const [merge, setMerge] = useState(item.mergePolicy);
  const [channels, setChannels] = useState(item.channelTypes);
  const [streams, setStreams] = useState(item.streams);
  const [note, setNote] = useState(item.changeNote ?? '');
  const [payload, setPayload] = useState(pretty(item.payload));
  const [jsonError, setJsonError] = useState<string>();
  const save = useApiAction();
  const discard = useApiAction();
  const dirty = title !== item.title || merge !== item.mergePolicy || note !== (item.changeNote ?? '') || payload !== pretty(item.payload) ||
    channels.join() !== item.channelTypes.join() || streams.join() !== item.streams.join();
  const submit = () => {
    const parsed = parseJson(payload);
    setJsonError(parsed.error);
    if (parsed.error) return;
    save.mutate({ path: `/admin/knowledge/${item.id}`, method: 'PATCH', body: { title, payload: parsed.value, mergePolicy: merge, channelTypes: channels, streams, changeNote: note.trim() || null } });
  };
  return <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <Field label="Tên">{(props) => <input {...props} className="control" value={title} maxLength={160} onChange={(event) => setTitle(event.currentTarget.value)} />}</Field>
    <MergeSelect value={merge} onChange={setMerge} />
    <ChannelPicker value={channels} onChange={setChannels} />
    <StreamPicker value={streams} onChange={setStreams} />
    <Field label="Nội dung (JSON)" error={jsonError}>{(props) => <textarea {...props} className="control knowledge-json" rows={16} spellCheck={false} value={payload} onChange={(event) => setPayload(event.currentTarget.value)} />}</Field>
    <PlaceholderHint kind={item.kind} payload={item.payload} />
    <Field label="Ghi chú thay đổi">{(props) => <input {...props} className="control" value={note} maxLength={500} onChange={(event) => setNote(event.currentTarget.value)} />}</Field>
    <Issues error={save.error} />
    {!dirty && detail.issues.length > 0 && <><p className="text-sm font-medium">Cần sửa trước khi phát hành</p><Issues issues={detail.issues} /></>}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant={dirty ? 'primary' : 'secondary'} pending={save.isPending} disabled={!dirty}>Lưu bản nháp</Button>
      {isAdmin && <Button variant="ghost" pending={discard.isPending} onClick={() => discard.mutate({ path: `/admin/knowledge/${item.id}/archive` })}>Bỏ bản nháp</Button>}
    </div>
    <Issues error={discard.error} />
  </form>;
}

const trialStep = (dirty: boolean, run: EvalRun | null) => (dirty ? 1 : !run?.fresh ? 2 : 3);

function Steps({ current }: { current: number }) {
  return <ol className="kstep" aria-label="Các bước sửa">
    {['Sửa', 'Thử', 'So sánh', 'Đăng'].map((label, index) => {
      const state = index + 1 < current ? 'done' : index + 1 === current ? 'now' : undefined;
      return <li key={label} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
        <span className="kstep-mark" aria-hidden>{state === 'done' ? '✓' : index + 1}</span>{label}
      </li>;
    })}
  </ol>;
}

const endOf = (row: EvalResult) => (row.outcome === 'passed' ? evalOutcomeLabels.passed
  : `${evalOutcomeLabels[row.outcome]}${row.step ? ` ở ${jobRunKindLabels[row.step]}` : ''}${row.rule ? ` · ${jobCheckRuleLabels[row.rule] ?? row.rule}` : ''}`);
const textOf = (row: EvalResult) => {
  const caption = (row.outputs.caption_write as { caption?: string } | undefined)?.caption;
  const beats = (row.outputs.script_write as { beats?: { line: string }[] } | undefined)?.beats;
  return caption ?? beats?.map((beat) => beat.line).join(' ') ?? row.detail ?? '';
};
export const changedFrom = (old: EvalResult | undefined, row: EvalResult) =>
  !old || old.matched !== row.matched || old.outcome !== row.outcome || JSON.stringify(old.outputs) !== JSON.stringify(row.outputs);

/** One square per sample post: filled when it came out as expected, outlined red when not, ringed when it changed. */
export function Cells({ label, rows, total, passed, strong, changed, picked, pick }: {
  label: string; rows: EvalResult[]; total: number; passed: number; strong?: boolean; changed: Set<string>; picked: string | null; pick: (id: string) => void;
}) {
  return <div className="trial-row" data-strong={strong || undefined}>
    <span>{label}</span>
    <span className="trial-cells">{rows.map((row) => <button key={row.caseId} type="button" className="trial-cell" title={`${row.name} · ${endOf(row)}`}
      aria-label={`${row.name}: ${row.matched ? 'đúng mong đợi' : 'sai mong đợi'}`} data-matched={row.matched} data-changed={changed.has(row.caseId) || undefined}
      aria-pressed={picked === row.caseId} onClick={() => pick(row.caseId)} />)}</span>
    <span className="mono">{passed}/{total}</span>
  </div>;
}

export function Side({ title, row }: { title: string; row?: EvalResult }) {
  return <div>
    <span className="text-sm text-muted">{title}</span>
    {row ? <>
      <p className="trial-end" data-matched={row.matched}><span aria-hidden>{row.matched ? '✓' : '✗'}</span> {endOf(row)}</p>
      {row.detail && row.outcome !== 'passed' && <p className="text-sm">{row.detail}</p>}
      <p className="text-sm text-muted">{textOf(row)}</p>
    </> : <p className="text-sm text-muted">Bài mẫu này chưa có khi thử bản đang dùng.</p>}
  </div>;
}

/**
 * Two shops selling the same dish (plan 7.3, 4c): how alike their scripts came out, before and after. Shown, not a
 * brake: a pair at or above the limit is marked.
 */
export function Sameness({ baseline, results, label }: { baseline: EvalResult[]; results: EvalResult[]; label: string }) {
  const before = new Map(scriptSameness(baseline).map((pair) => [`${pair.a}|${pair.b}`, pair.overlap]));
  const after = scriptSameness(results);
  if (!after.length && !before.size) return null;
  const keys = after.length ? after : scriptSameness(baseline);
  const figure = (value: number | undefined) => value === undefined ? '—'
    : <span className="mono" data-over={value >= samenessLimit || undefined}>{value}%</span>;
  return <div className="trial-sameness">
    <p className="text-sm font-medium">Hai thương hiệu cùng món · độ trùng câu chữ</p>
    <p className="text-sm text-muted">Phần cụm 3 từ của kịch bản ngắn hơn có trong kịch bản kia. Nên dưới {samenessLimit}%.</p>
    <ul>{keys.map((pair) => {
      const key = `${pair.a}|${pair.b}`;
      const next = after.find((row) => `${row.a}|${row.b}` === key)?.overlap;
      return <li key={key}>
        <span>{pair.dish}: {pair.a} · {pair.b}</span>
        <span className="text-sm">Đang dùng {figure(before.get(key))} → {label} {figure(next)}</span>
      </li>;
    })}</ul>
  </div>;
}

/** Thử, So sánh, Đăng: the draft runs on every sample post beside the version in use before it can go live. */
function Trial({ detail, isAdmin }: { detail: KnowledgeDetail; isAdmin: boolean }) {
  const { item, trial: run } = detail;
  const trial = useApiAction();
  const publish = useApiAction();
  const [reason, setReason] = useState('');
  const [forcing, setForcing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const fresh = Boolean(run?.fresh);
  const worse = Boolean(run && run.passed < run.baselinePassed);
  const blocked = detail.issues.length > 0;
  const go = (withReason: boolean) => publish.mutate({ path: `/admin/knowledge/${item.id}/publish`, body: withReason ? { reason: reason.trim() } : {} });
  const before = new Map(run?.baseline.map((row) => [row.caseId, row]) ?? []);
  const changed = new Set(run?.results.filter((row) => changedFrom(before.get(row.caseId), row)).map((row) => row.caseId) ?? []);
  const shown = run?.results.filter((row) => (picked ? row.caseId === picked : changed.has(row.caseId))) ?? [];
  const runButton = <Button variant={fresh ? 'secondary' : 'primary'} pending={trial.isPending} disabled={blocked}
    onClick={() => { setPicked(null); trial.mutate({ path: `/admin/knowledge/${item.id}/trial` }); }}>{run ? 'Chạy thử lại' : 'Chạy thử trên bài mẫu'}</Button>;
  return <div className="grid gap-4">
    {!run && <p className="text-sm text-muted">Bản nháp chạy trên mọi bài mẫu cùng với bản đang dùng, để thấy nó làm tốt hơn hay kém đi trước khi đăng.</p>}
    {run && <>
      {!fresh && <p className="text-sm text-warning">Bản nháp đã sửa sau lần thử này; chạy thử lại để đăng.</p>}
      <div className="trial-grid">
        <Cells label="Bản đang dùng" rows={run.baseline} total={run.total} passed={run.baselinePassed} changed={changed} picked={picked} pick={setPicked} />
        <Cells label={`Bản nháp v${item.version}`} rows={run.results} total={run.total} passed={run.passed} strong changed={changed} picked={picked} pick={setPicked} />
      </div>
      <Sameness baseline={run.baseline} results={run.results} label={`Bản nháp v${item.version}`} />
      <p className="trial-legend"><span className="trial-cell" data-matched /> ra đúng mong đợi <span className="trial-cell" data-matched={false} /> sai mong đợi
        <span className="trial-cell" data-matched data-changed /> đổi kết quả · bấm một ô để xem bài đó</p>
      <div className="grid gap-2">
        <p className="text-sm font-medium">{picked ? 'Bài mẫu đang xem' : changed.size ? `${changed.size} bài mẫu đổi kết quả` : 'Không bài mẫu nào đổi kết quả'}
          {picked && <> · <button type="button" className="inline-link" onClick={() => setPicked(null)}>xem các bài đổi kết quả</button></>}</p>
        {shown.map((row) => <div key={row.caseId} className="trial-compare">
          <p className="font-medium">{row.name}</p>
          <Side title="Trước · bản đang dùng" row={before.get(row.caseId)} />
          <Side title={`Sau · bản nháp v${item.version}`} row={row} />
        </div>)}
      </div>
      <p className="text-sm text-muted">Áp cho {run.impact.brands} thương hiệu · {run.impact.openRuns} bài đang làm dở vẫn dùng bản cũ · thử lúc {dateTime(run.at)}{run.byName ? ` bởi ${run.byName}` : ''}</p>
    </>}
    <div className="trial-actions">
      {runButton}
      <span className="flex-1" />
      {isAdmin && fresh && !worse && <Button variant="primary" pending={publish.isPending} disabled={blocked} onClick={() => go(false)}>Đăng v{item.version}</Button>}
      {isAdmin && worse && fresh && <span className="text-sm text-danger">Kém hơn bản đang dùng</span>}
      {isAdmin && (worse || !fresh) && !forcing && <Button variant={worse && fresh ? 'primary' : 'ghost'} onClick={() => setForcing(true)}>
        {worse && fresh ? 'Vẫn đăng, ghi lý do…' : 'Đăng mà không thử…'}</Button>}
    </div>
    {isAdmin && forcing && <div className="trial-force">
      <Field label="Vì sao vẫn đăng">{(props) => <input {...props} className="control" value={reason} maxLength={300} autoFocus onChange={(event) => setReason(event.currentTarget.value)} />}</Field>
      <div className="flex gap-2">
        <Button variant="primary" pending={publish.isPending} disabled={!reason.trim() || blocked} onClick={() => go(true)}>Vẫn đăng v{item.version}</Button>
        <Button variant="ghost" onClick={() => setForcing(false)}>Thôi</Button>
      </div>
    </div>}
    {!isAdmin && <p className="text-sm text-muted">Quản trị viên sẽ đăng bản nháp này.</p>}
    <Issues error={trial.error ?? publish.error} />
  </div>;
}

/** After going live: how the steps that read it fare, and one action back to the version before. */
function Release({ release, id, isAdmin }: { release: KnowledgeRelease; id: string; isAdmin: boolean }) {
  const back = useApiAction();
  const [reason, setReason] = useState('');
  const rate = (part: { runs: number; failed: number }) => (part.runs ? `${Math.round((part.failed / part.runs) * 100)}%` : '—');
  return <section>
    <h4>Sau khi đăng</h4>
    <p className="text-sm">7 ngày: trượt {rate(release.after)} ({release.after.runs} lần chạy){release.previous ? ` · bản v${release.previous.version} trước đó ${rate(release.before)}` : ''}</p>
    {isAdmin && release.previous && <details className="run-details mt-2">
      <summary>Về bản v{release.previous.version}</summary>
      <div className="grid gap-2">
        <Field label="Lý do">{(props) => <input {...props} className="control" value={reason} maxLength={300} onChange={(event) => setReason(event.currentTarget.value)} />}</Field>
        <div><Button pending={back.isPending} disabled={!reason.trim()} onClick={() => back.mutate({ path: `/admin/knowledge/${id}/rollback`, body: { reason: reason.trim() } })}>Về bản v{release.previous.version}</Button></div>
        <Issues error={back.error} />
      </div>
    </details>}
  </section>;
}

function Detail({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const detail = useApi(`/admin/knowledge/${id}`, knowledgeDetailSchema);
  const session = useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const draft = useApiAction<{ id: string }>();
  const meta = useMeta();
  const streamLabel = useStreamLabel();
  const data = detail.data;
  const doc = data?.item.source ? meta.data?.knowledgeSources.find((item) => item.id === data.item.source?.doc) : undefined;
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
        ? <><Steps current={trialStep(false, data.trial)} />
          <section><h4>Nội dung</h4><PayloadView kind={data.item.kind} payload={data.item.payload} /></section>
          <section><h4>① Sửa</h4><DraftEditor key={data.item.updatedAt} detail={data} isAdmin={isAdmin} /></section>
          <section><h4>② Thử · ③ So sánh · ④ Đăng</h4><Trial detail={data} isAdmin={isAdmin} /></section></>
        : <section><h4>Nội dung</h4><PayloadView kind={data.item.kind} payload={data.item.payload} />
          <details className="run-details"><summary>Xem JSON</summary><pre className="run-raw">{pretty(data.item.payload)}</pre></details></section>}

      {data.release && <Release release={data.release} id={data.item.id} isAdmin={isAdmin} />}

      <section>
        <h4>Cách áp dụng</h4>
        <dl className="run-facts">
          <div><dt>Khi trùng mã</dt><dd>{knowledgeMergeLabels[data.item.mergePolicy]}</dd></div>
          <div><dt>Loại kênh</dt><dd>{data.item.channelTypes.length ? data.item.channelTypes.map((type) => channelTypeLabels[type]).join(', ') : 'Mọi loại'}</dd></div>
          <div><dt>Mảng</dt><dd>{streamLabel(data.item.streams)}</dd></div>
          {data.item.source && <div><dt>Nguồn</dt><dd>{doc?.label ?? data.item.source.doc}
            {data.item.source.section ? ` · ${doc?.sections.find((section) => section.id === data.item.source?.section)?.label ?? `module ${data.item.source.section}`}` : ''}{data.item.source.page ? ` · trang ${data.item.source.page}` : ''}</dd></div>}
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
  const [streams, setStreams] = useState<string[]>([]);
  const [payload, setPayload] = useState(pretty(knowledgePayloadExamples.principle));
  const [jsonError, setJsonError] = useState<string>();
  const create = useApiAction<{ id: string }>();
  const submit = () => {
    const parsed = parseJson(payload);
    setJsonError(parsed.error);
    if (parsed.error) return;
    create.mutate({ path: '/admin/knowledge', body: {
      level, kind, key, title, payload: parsed.value, mergePolicy: merge, streams,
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
        // A voice belongs to one shop and is read under one key (plan 7.1).
        if (next === 'voice') { setLevel('brand'); setKey(knowledgeSlots.brandVoice); if (!title) setTitle('Giọng thương hiệu'); }
      }}>{knowledgeKindSchema.options.map((item) => <option key={item} value={item}>{knowledgeKindLabels[item]}</option>)}</select>}</Field>
      <Field label="Mã" hint="Cùng mã ở tầng hẹp hơn sẽ thay mục ở tầng rộng hơn. Bước Kịch bản đọc story_video.script và story_video.question; giọng thương hiệu là brand.voice.">
        {(props) => <input {...props} className="control mono" value={key} maxLength={80} required onChange={(event) => setKey(event.currentTarget.value.trim())} />}</Field>
      <Field label="Tên">{(props) => <input {...props} className="control" value={title} maxLength={160} required onChange={(event) => setTitle(event.currentTarget.value)} />}</Field>
      <MergeSelect value={merge} onChange={setMerge} />
      <StreamPicker value={streams} onChange={setStreams} />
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
    <div className="max-w-sm"><Field label="Thương hiệu" hint="Các bước làm bài của thương hiệu này đọc đúng danh sách dưới đây.">{(props) => <select {...props} className="control" value={chosen} onChange={(event) => setBrandId(event.currentTarget.value)}>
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

type Section = { doc: string; section: string; name: string; rows: KnowledgeEntry[]; drafts: number; live: number };

function sectionsOf(rows: KnowledgeEntry[], catalog: KnowledgeCatalog): Section[] {
  const sections = new Map<string, Section>();
  for (const row of rows) {
    const source = row.source;
    const doc = catalog.sources.find((item) => item.id === source?.doc);
    if (!source?.section || !doc) continue;
    const id = `${source.doc} ${source.section}`;
    const section = sections.get(id) ?? { doc: source.doc, section: source.section, name: doc.sections.find((item) => item.id === source.section)?.label ?? `Module ${source.section}`, rows: [], drafts: 0, live: 0 };
    section.rows.push(row);
    if (row.draft) section.drafts += 1;
    if (row.published) section.live += 1;
    sections.set(id, section);
  }
  return [...sections.values()].sort((a, b) => a.doc.localeCompare(b.doc) || a.section.localeCompare(b.section));
}

function ApproveSection({ section, close }: { section: Section; close: () => void }) {
  const [note, setNote] = useState(`Linh đã duyệt module ${section.section}`);
  const run = useApiAction<{ published: number }>();
  return <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); run.mutate({ path: '/admin/knowledge/sections/publish', body: { doc: section.doc, section: section.section, note: note.trim() } }, { onSuccess: close }); }}>
    <p>{section.drafts} bản nháp của module này sẽ thành <strong>đang dùng</strong> cùng lúc.</p>
    <Field label="Ai đã duyệt" hint="Ghi vào nhật ký của từng mục.">{(props) => <input {...props} className="control" value={note} maxLength={300} required onChange={(event) => setNote(event.currentTarget.value)} />}</Field>
    <Issues error={run.error} />
    <div><Button type="submit" variant="primary" pending={run.isPending} disabled={!note.trim()}>Duyệt {section.drafts} mục</Button></div>
  </form>;
}

/** A source document, one line per module: staff read a module's drafts, then an admin approves the whole module. */
export function Sources({ rows, catalog, open, isAdmin }: { rows: KnowledgeEntry[]; catalog: KnowledgeCatalog; open: (id: string) => void; isAdmin: boolean }) {
  const sections = sectionsOf(rows, catalog);
  const streamLabel = useStreamLabel();
  const [shown, setShown] = useState<string | null>(null);
  const [approving, setApproving] = useState<Section | null>(null);
  if (!sections.length) return <Empty text="Chưa nạp tài liệu nào. Nạp bằng lệnh knowledge:import." />;
  const docs = [...new Set(sections.map((section) => section.doc))];
  return <div className="grid gap-6">
    {docs.map((doc) => <section key={doc}>
      <h3 className="mb-2 font-medium">{catalog.sources.find((item) => item.id === doc)?.label ?? doc}</h3>
      <ol className="knowledge-sections">{sections.filter((section) => section.doc === doc).map((section) => {
        const id = `${section.doc} ${section.section}`;
        return <li key={id}>
          <div className="knowledge-section-row">
            <span className="mono text-muted">{section.section}</span>
            <span className="font-medium">{section.name}</span>
            <span className="text-sm">{section.live > 0 && <span className="knowledge-status" data-status="published">{section.live} đang dùng</span>}
              {section.live > 0 && section.drafts > 0 && ' · '}{section.drafts > 0 && <span className="knowledge-status" data-status="draft">{section.drafts} nháp</span>}</span>
            <span className="knowledge-section-actions">
              <Button variant="ghost" onClick={() => setShown(shown === id ? null : id)} aria-expanded={shown === id}>{shown === id ? 'Ẩn' : 'Xem'}</Button>
              {isAdmin && section.drafts > 0 && <Button onClick={() => setApproving(section)}>Duyệt cả module</Button>}
            </span>
          </div>
          {shown === id && <ul className="knowledge-section-items">{section.rows.map((row) => <li key={row.key}>
            <button type="button" className="inline-link" onClick={() => open(row.draft?.id ?? row.published?.id ?? '')}>{row.title}</button>
            <span className="text-sm text-muted"> · {knowledgeKindLabels[row.kind]} · {streamLabel(row.streams)}{row.channelTypes.length === 1 ? ` · chỉ ${channelTypeLabels[row.channelTypes[0]].toLowerCase()}` : ''}</span>
          </li>)}</ul>}
        </li>;
      })}</ol>
    </section>)}
    <Modal side open={approving !== null} setOpen={(value) => { if (!value) setApproving(null); }} title={approving ? `Duyệt module ${approving.section} · ${approving.name}` : 'Duyệt module'}>
      {approving && <ApproveSection key={`${approving.doc}${approving.section}`} section={approving} close={() => setApproving(null)} />}
    </Modal>
  </div>;
}

function StreamCell({ streams }: { streams: string[] }) {
  const label = useStreamLabel();
  return streams.length ? label(streams) : <span className="text-muted">Mọi mảng</span>;
}

function Used({ row }: { row: KnowledgeEntry }): ReactNode {
  return row.usedBy.length ? row.usedBy.join(', ') : <span className="text-muted">Chưa bước nào đọc</span>;
}

/** Staff push knowledge in as drafts; admins publish; every job records which versions it read. */
export function KnowledgeStudio() {
  const [view, setView] = useState<View>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [stream, setStream] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const session = useSession();
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('open');
    if (id) setOpenId(id);
  }, []);
  const params = new URLSearchParams({
    level: view === 'all' || view === 'drafts' || view === 'resolve' || view === 'sources' ? 'all' : view, drafts: view === 'drafts' ? '1' : '0', ...(q ? { q } : {}), ...(stream ? { stream } : {}),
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
      { id: 'resolve', label: 'Theo thương hiệu' },
      { id: 'sources', label: 'Theo tài liệu' },
    ]} />
    {view !== 'resolve' && <div className="mb-4 flex flex-wrap items-end gap-3">
      {view !== 'sources' && <div className="w-full max-w-sm"><Field label="Tìm">{(props) => <input {...props} className="control" type="search" placeholder="Tên, mã, ngành hoặc thương hiệu" value={typed} onChange={(event) => setTyped(event.currentTarget.value)} />}</Field></div>}
      <div className="w-56"><Field label="Mảng">{(props) => <select {...props} className="control" value={stream} onChange={(event) => setStream(event.currentTarget.value)}>
        <option value="">Tất cả mảng</option>
        {list.data?.catalog.streams.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>}</Field></div>
    </div>}
    {view === 'resolve' ? <Resolved /> : view === 'sources' ? <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
      {list.data && <Sources rows={list.data.data} catalog={list.data.catalog} open={setOpenId} isAdmin={session.data?.user.role === 'admin'} />}
    </Load> : <>
      <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
        {list.data?.data.length ? <Table rows={list.data.data} keyOf={(row) => `${row.scope} ${row.key}`} onRowClick={(row) => setOpenId(row.draft?.id ?? row.published?.id ?? null)} columns={[
          { label: 'Mục', render: (row) => <><span className="font-medium">{row.title}</span><span className="block run-mono text-xs text-muted">{row.key}</span></> },
          { label: 'Loại', render: (row) => knowledgeKindLabels[row.kind] },
          { label: 'Tầng', render: (row) => scopeLabel(row) },
          { label: 'Mảng', render: (row) => <StreamCell streams={row.streams} /> },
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
