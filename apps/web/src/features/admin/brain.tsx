'use client';

import {
  brainDesignSchema, brainLiveSchema, brainSampleSchema, evalCaseListSchema, evalOutcomeLabels, jobAttemptOutcomeLabels, jobRunKindLabels,
  pausableStepSchema, jobCheckRuleLabels, knowledgeKindLabels, knowledgeLevelLabels,
  knowledgeListSchema, knowledgeResolvedSchema, pipelineActorLabels, pipelineBlueprint, pipelineStepLabels, pipelineWaitLabels,
  type BlueprintBranch, type BlueprintStep, type BrainDesign, type BrainLive, type BrainLiveItem, type BrainSample, type KnowledgeEntry,
  type KnowledgeKind, type PipelineAlert, type PipelinePause, type PipelineStep,
} from '@campaign/shared';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, ErrorText, Field, Load, Modal, PageHeader, TabStrip } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';
import { Sources } from './knowledge';
import { RunDetail, span } from './runs';

const n = new Intl.NumberFormat('vi-VN');
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
const minute = 60_000;
const ageOf = (at: string, now: number) => span(Math.max(0, now - new Date(at).getTime()));
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

type Tone = 'ok' | 'warning' | 'critical';
function Dot({ tone, children }: { tone: Tone; children?: ReactNode }) {
  return <span className="brain-signal" data-tone={tone}><span className="status-dot" aria-hidden />{children}</span>;
}

/* ── What needs someone, for the dot in the header and the Operations tab ───────────────────────── */

type Todo = { id: string; tone: Tone; title: string; where: string; since: string | null; alert?: PipelineAlert; open?: 'knowledge' };

function todosOf(live: BrainLive, now: number): Todo[] {
  const todos: Todo[] = live.alerts.filter((alert) => alert.state === 'open').map((alert) => ({
    id: alert.id, tone: alert.severity, title: alert.title, alert, since: alert.firstSeenAt,
    where: [alert.brandName, alert.topic, alert.step ? pipelineStepLabels[alert.step] : null].filter(Boolean).join(' · '),
  }));
  const { queue, sweep } = live.health;
  if (queue.oldestReadyAt && now - new Date(queue.oldestReadyAt).getTime() > 15 * minute) {
    todos.push({ id: 'queue', tone: 'critical', title: `Hàng đợi đứng ${ageOf(queue.oldestReadyAt, now)}`, where: `${n.format(queue.ready)} việc chờ, ${n.format(queue.active)} đang chạy`, since: queue.oldestReadyAt });
  }
  if (sweep.stale) {
    todos.push({ id: 'sweep', tone: 'critical', title: 'Bộ quét cảnh báo không chạy', where: sweep.lastRunAt ? `Lần cuối lúc ${clock.format(new Date(sweep.lastRunAt))}` : 'Chưa chạy lần nào', since: sweep.lastRunAt });
  }
  if (live.knowledge.staleDrafts) {
    todos.push({ id: 'drafts', tone: 'warning', title: `${n.format(live.knowledge.staleDrafts)} bản nháp kiến thức chờ quá 7 ngày`, where: 'Duyệt hoặc bỏ', since: null, open: 'knowledge' });
  }
  const rank = (todo: Todo) => (todo.tone === 'critical' ? 0 : 1);
  return todos.sort((a, b) => rank(a) - rank(b));
}

const statusLabels: Record<Tone, string> = { ok: 'Ổn', warning: 'Cần xem', critical: 'Cần xử lý' };
const worst = (todos: Todo[], paused: boolean): Tone => (todos.some((todo) => todo.tone === 'critical') ? 'critical' : todos.length || paused ? 'warning' : 'ok');

/* ── Tab 1: Đội agent ─────────────────────────────────────────────────────────────────────────── */

const agentSteps = pipelineBlueprint.filter((step) => step.type === 'job');
const writes = new Set<PipelineStep>(['plan_draft', 'script_write', 'caption_write', 'edit_spec_write']);
type Stats = BrainDesign['steps'][number];

function toneOfStep(step: PipelineStep, live?: BrainLive): Tone {
  const node = live?.nodes.find((row) => row.step === step);
  return node?.alerts.critical ? 'critical' : node?.alerts.warning ? 'warning' : 'ok';
}

function AgentNode({ blueprint, stats, tone, choose }: { blueprint: BlueprintStep; stats?: Stats; tone: Tone; choose: (step: PipelineStep) => void }) {
  return <li className="brain-node" data-tone={tone}>
    <button type="button" onClick={() => choose(blueprint.step)}>
      <span className="brain-node-title">{pipelineStepLabels[blueprint.step]}</span>
      <span className="brain-agent-rate"><Dot tone={tone} />{stats?.runs ? percent(stats.passed, stats.runs) : '—'}</span>
    </button>
  </li>;
}

function Agents({ design, live, open }: { design: BrainDesign; live?: BrainLive; open: (step: PipelineStep) => void }) {
  const node = (step: PipelineStep) => {
    const blueprint = agentSteps.find((row) => row.step === step);
    return blueprint ? <AgentNode key={step} blueprint={blueprint} stats={design.steps.find((row) => row.step === step)} tone={toneOfStep(step, live)} choose={open} /> : null;
  };
  return <section className="brain-section">
    <ol className="brain-map brain-agents" aria-label="Các bước làm bài">
      {node('plan_draft')}{node('script_write')}
      <li className="brain-lanes"><ol>{node('caption_write')}{node('edit_spec_write')}</ol></li>
      {node('bundle')}
    </ol>
    <p className="mt-3 text-sm text-muted">Tỉ lệ đạt kiểm tra trong 30 ngày. Bấm một bước để xem nó đọc gì, kiểm gì, ra gì.</p>
  </section>;
}

const sourceLabels: Record<BlueprintStep['reads'][number]['source'], string> = { knowledge: 'Kho', facts: 'Hồ sơ quán', owner: 'Chủ quán', previous: 'Bước trước' };
const outcomeLabels: Record<BlueprintBranch['outcome'], string> = { next: 'Đi tiếp', wait: 'Chờ', review: 'Chờ nhân viên', stop: 'Dừng', retry: 'Chạy lại' };

function branchCount(branch: BlueprintBranch, stats?: Stats) {
  if (!stats) return 0;
  if (branch.moves.length) return branch.moves.reduce((sum, [from, to]) => sum + stats.moves.filter((row) => row.from === from && row.to === to).reduce((total, row) => total + row.count, 0), 0);
  return stats.events.filter((row) => row.event === branch.event).reduce((sum, row) => sum + row.count, 0);
}

function Lines({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <dl className="brain-lines" data-wide={wide || undefined}>{children}</dl>;
}
const Line = ({ label, children }: { label: string; children: ReactNode }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

/** One step opened: Vào, Đọc, Kiểm, Ra, then 30 days in one line; the branches fold away. */
function AgentPanel({ blueprint, stats, sample }: { blueprint: BlueprintStep; stats?: Stats; sample: () => void }) {
  const knowledge = stats?.knowledge.flatMap((row) => row.items) ?? [];
  const blocked = stats ? stats.runs - stats.passed : 0;
  const top = stats?.checks.slice().sort((a, b) => b.count - a.count)[0];
  const counted = new Set<string>();
  return <div className="grid gap-4">
    <p className="text-sm text-muted">{blueprint.purpose}</p>
    <Lines>
      <Line label="Vào">{blueprint.reads.filter((read) => read.source !== 'knowledge').map((read) => read.label).join(' · ') || '—'}</Line>
      <Line label="Đọc">{knowledge.length
        ? <span className="brain-chips">{knowledge.map((item) => <a key={item.id} className="brain-chip" href={`/admin/knowledge?open=${item.id}`}>{item.title} v{item.version}</a>)}</span>
        : blueprint.reads.some((read) => read.source === 'knowledge') ? <span className="text-danger">Chưa có mục đang dùng</span> : '—'}</Line>
      <Line label="Kiểm">{blueprint.checks.length
        ? <span className="brain-chips">{blueprint.checks.filter((check) => !counted.has(check.label) && counted.add(check.label)).map((check) => <span key={check.label} className="brain-check" data-built={check.built || undefined}>{check.built ? '✓' : '○'} {check.label}</span>)}</span>
        : 'Không có kiểm tra tự động'}</Line>
      <Line label="Ra">{blueprint.makes}</Line>
    </Lines>
    <p className="text-sm">30 ngày: {n.format(stats?.runs ?? 0)} lần · {n.format(stats?.passed ?? 0)} đạt
      {blocked > 0 && top ? ` · ${n.format(blocked)} chặn, nhiều nhất ở «${jobCheckRuleLabels[top.rule] ?? top.rule}»` : ''}</p>
    {writes.has(blueprint.step) && <div><Button variant="primary" onClick={sample}>Xem một bài thật</Button></div>}
    <details className="run-details">
      <summary>Khi nào bài dừng ở đây</summary>
      <table className="brain-spec-branches">
        <thead><tr><th>Khi</th><th>Thì</th><th>Ai</th><th className="text-right">30 ngày</th></tr></thead>
        <tbody>{blueprint.branches.map((branch) => <tr key={branch.when}>
          <td>{branch.when}</td>
          <td>{branch.then} <span className="text-sm text-muted">({outcomeLabels[branch.outcome]})</span></td>
          <td className="whitespace-nowrap">{pipelineActorLabels[branch.by]}</td>
          <td className="text-right mono">{n.format(branchCount(branch, stats))}</td>
        </tr>)}</tbody>
      </table>
      {blueprint.gaps.length > 0 && <ul className="brain-missing mt-2" aria-label="Chưa có">{blueprint.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
    </details>
  </div>;
}

/* ── A real attempt, the same four lines with real values ─────────────────────────────────────── */

const fieldLabels: Record<string, string> = {
  plan: 'Kế hoạch', facts: 'Hồ sơ quán', material: 'Câu chuyện thật', script: 'Kịch bản', topic: 'Chủ đề', keyMessage: 'Thông điệp',
  personaName: 'Người kể', scheduledAt: 'Giờ đăng', channel: 'Kênh', type: 'Loại', dish: 'Món', priceVnd: 'Giá', address: 'Địa chỉ',
  text: 'Nội dung', scenes: 'Cảnh', hook: 'Mở đầu', caption: 'Caption', hashtags: 'Hashtag', cta: 'Kêu gọi', shots: 'Cảnh quay',
  duration: 'Thời lượng', durationSec: 'Thời lượng (giây)', voiceover: 'Lời đọc', onScreenText: 'Chữ trên hình', music: 'Nhạc', notes: 'Ghi chú',
  missing: 'Còn thiếu', question: 'Câu hỏi', title: 'Tiêu đề', body: 'Nội dung',
};
const hidden = (key: string) => key === 'id' || key.endsWith('Id');

/** Any saved JSON as labelled lines: objects as rows, lists as numbered items, ids left out. */
function Value({ value, field }: { value: unknown; field?: string }): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-muted">—</span>;
  if (typeof value === 'number') return field === 'priceVnd' ? vnd.format(value) : n.format(value);
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'string') return field === 'scheduledAt' && !Number.isNaN(Date.parse(value)) ? dateTime(value) : value;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-muted">—</span>;
    if (value.every((item) => typeof item !== 'object' || item === null)) return value.map(String).join(', ');
    return <ol className="brain-value-list">{value.map((item, index) => <li key={index}><Value value={item} /></li>)}</ol>;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => !hidden(key));
  if (!entries.length) return <span className="text-muted">—</span>;
  return <dl className="brain-value">{entries.map(([key, item]) => <div key={key}><dt>{fieldLabels[key] ?? key}</dt><dd><Value value={item} field={key} /></dd></div>)}</dl>;
}

type CheckMark = 'passed' | 'failed' | 'skipped' | 'planned';
function marksOf(blueprint: BlueprintStep, attempt: NonNullable<BrainSample['attempt']>): { label: string; mark: CheckMark }[] {
  let stopped = false;
  const seen = new Set<string>();
  return blueprint.checks.filter((check) => !seen.has(check.label) && seen.add(check.label)).map((check) => {
    if (!check.built) return { label: check.label, mark: 'planned' };
    if (attempt.outcome === 'passed') return { label: check.label, mark: 'passed' };
    if (stopped || attempt.outcome === 'error') return { label: check.label, mark: 'skipped' };
    if (check.rule === attempt.rule) { stopped = true; return { label: check.label, mark: 'failed' }; }
    return { label: check.label, mark: 'passed' };
  });
}
const markSigns: Record<CheckMark, string> = { passed: '✓', failed: '✗', skipped: '–', planned: '○' };

function Sample({ step, brand }: { step: PipelineStep; brand: string }) {
  const [offset, setOffset] = useState(0);
  const sample = useApi(`/admin/brain/sample?step=${step}&offset=${offset}${brand ? `&brand=${brand}` : ''}`, brainSampleSchema);
  const blueprint = pipelineBlueprint.find((row) => row.step === step) ?? pipelineBlueprint[0];
  const attempt = sample.data?.attempt;
  const total = sample.data?.total ?? 0;
  const [showRun, setShowRun] = useState(false);
  return <Load loading={sample.isLoading} error={sample.error} retry={() => void sample.refetch()}>
    {sample.data && (!attempt ? <p className="text-muted">Bước này chưa chạy lần nào{brand ? ' cho quán này' : ''}.</p> : <div className="grid gap-4">
      <div>
        <p className="font-medium">{attempt.topic}</p>
        <p className="text-sm text-muted">{attempt.brandName} · {dateTime(attempt.finishedAt)} · lần {n.format(attempt.attempt)}</p>
        <p className="mt-1"><Dot tone={attempt.outcome === 'passed' ? 'ok' : attempt.outcome === 'needs_input' ? 'warning' : 'critical'}>
          {jobAttemptOutcomeLabels[attempt.outcome]}{attempt.detail ? ` · ${attempt.detail}` : ''}</Dot></p>
      </div>
      <Lines>
        <Line label="Vào">{attempt.input === null ? <span className="text-muted">Lần chạy này chưa lưu đầu vào.</span> : <Value value={attempt.input} />}</Line>
        <Line label="Đọc">{attempt.refs.length
          ? <span className="brain-chips">{attempt.refs.map((ref) => <a key={ref.id} className="brain-chip" href={`/admin/knowledge?open=${ref.id}`}>{ref.title} v{ref.version} · {knowledgeLevelLabels[ref.level]}</a>)}</span>
          : '—'}</Line>
        <Line label="Kiểm">{blueprint.checks.length
          ? <span className="brain-chips">{marksOf(blueprint, attempt).map((row) => <span key={row.label} className="brain-check" data-mark={row.mark}>{markSigns[row.mark]} {row.label}</span>)}</span>
          : '—'}</Line>
        <Line label="Ra">{attempt.output === null ? <span className="text-muted">Không có đầu ra.</span> : <Value value={attempt.output} />}</Line>
      </Lines>
      <div className="brain-sample-nav">
        <Button variant="ghost" disabled={offset === 0} onClick={() => { setOffset(offset - 1); setShowRun(false); }}>← Mới hơn</Button>
        <span className="text-sm text-muted">{n.format(offset + 1)} / {n.format(total)}</span>
        <Button variant="ghost" disabled={offset + 1 >= total} onClick={() => { setOffset(offset + 1); setShowRun(false); }}>Cũ hơn →</Button>
      </div>
      <SaveSample attemptId={attempt.id} disabled={attempt.outcome === 'error' || attempt.input === null} />
      <details className="run-details" open={showRun} onToggle={(event) => setShowRun(event.currentTarget.open)}>
        <summary>Cả quá trình của bài này</summary>
        {showRun && <RunDetail runId={attempt.jobRunId} />}
      </details>
    </div>)}
  </Load>;
}

/** A real attempt becomes a sample post for trials, without the brand's name, expecting what happened. */
function SaveSample({ attemptId, disabled }: { attemptId: string; disabled: boolean }) {
  const save = useApiAction();
  if (save.isSuccess) return <p className="text-sm">Đã lưu thành bài mẫu.</p>;
  return <div>
    <button type="button" className="inline-link" disabled={disabled || save.isPending} onClick={() => save.mutate({ path: `/admin/eval-cases/from-attempt/${attemptId}` })}>Lưu thành bài mẫu</button>
    <ErrorText error={save.error} />
  </div>;
}

/* ── Tab 2: Kiến thức ─────────────────────────────────────────────────────────────────────────── */

type Branch = { id: string; label: string; depth: number; live: number; drafts: number };

function treeOf(rows: KnowledgeEntry[], industries: { id: string; label: string }[]): Branch[] {
  const branches = new Map<string, Branch>();
  const add = (id: string, label: string, depth: number, row: KnowledgeEntry) => {
    const branch = branches.get(id) ?? { id, label, depth, live: 0, drafts: 0 };
    if (row.published) branch.live += 1;
    if (row.draft) branch.drafts += 1;
    branches.set(id, branch);
  };
  for (const row of rows) {
    if (row.level === 'system') add('system', knowledgeLevelLabels.system, 0, row);
    else if (row.level === 'brand') add(`brand:${row.scope}`, row.brandName ?? 'Quán', 1, row);
    else if (row.level === 'industry') add(row.scope, industries.find((item) => item.id === row.scopeCode)?.label ?? `Ngành ${row.scopeCode ?? ''}`, 1, row);
    else add(row.scope, `Nhóm ${row.scopeCode ?? ''}`.trim(), 2, row);
  }
  const order: Record<number, number> = { 0: 0, 1: 1, 2: 1 };
  return [...branches.values()].sort((a, b) => order[a.depth] - order[b.depth] || a.id.localeCompare(b.id));
}

const jobs: { label: string; kinds: KnowledgeKind[] }[] = [
  { label: 'Hỏi chủ quán', kinds: ['question_set'] }, { label: 'Lên ý tưởng', kinds: ['concept_pattern'] },
  { label: 'Viết kịch bản', kinds: ['script_template'] }, { label: 'Nguyên tắc', kinds: ['principle'] },
  { label: 'Kiểm tra', kinds: ['rule', 'rubric'] }, { label: 'Giọng quán', kinds: ['exemplar'] },
];

function BrandKnowledge({ brand }: { brand: string }) {
  const resolved = useApi(`/admin/knowledge/resolve/${brand}`, knowledgeResolvedSchema);
  return <Load loading={resolved.isLoading} error={resolved.error} retry={() => void resolved.refetch()}>
    {resolved.data && <section className="brain-section">
      <h2>{resolved.data.brand.name} đang dùng</h2>
      <Lines wide>{jobs.map((job) => {
        const items = resolved.data.items.filter((item) => item.effective && job.kinds.includes(item.kind));
        const levels = [...new Set(items.map((item) => knowledgeLevelLabels[item.level]))].join(', ');
        return <Line key={job.label} label={job.label}>{!items.length
          ? <span><span className="text-muted">— chưa có</span> <Link className="inline-link" href="/admin/knowledge">Thêm</Link></span>
          : items.length <= 2
            ? <span className="brain-chips">{items.map((item) => <a key={item.id} className="brain-chip" href={`/admin/knowledge?open=${item.id}`}>{item.title} v{item.version} · {knowledgeLevelLabels[item.level]}</a>)}</span>
            : `${n.format(items.length)} mục · ${levels}`}</Line>;
      })}</Lines>
      {resolved.data.missing.length > 0 && <ul className="knowledge-issues mt-3" role="alert">{resolved.data.missing.map((line) => <li key={line}>{line}</li>)}</ul>}
    </section>}
  </Load>;
}

/** The sample posts every knowledge draft is tried on before it goes live. */
function Samples() {
  const cases = useApi('/admin/eval-cases', evalCaseListSchema);
  const archive = useApiAction();
  const rows = cases.data?.data ?? [];
  return <section className="brain-section">
    <h2>Bài mẫu <span className="mono text-muted">{n.format(rows.length)}</span></h2>
    {!rows.length ? <p className="text-sm text-muted">Chưa có bài mẫu. Chạy <code>npm run eval:seed -w apps/api</code>, hoặc mở một bài thật và bấm «Lưu thành bài mẫu».</p>
      : <details className="run-details">
        <summary>Mỗi bản nháp kiến thức được thử trên các bài này trước khi đăng</summary>
        <ul className="brain-tree">{rows.map((row) => <li key={row.id}>
          <span>{row.name}</span>
          <span className="text-sm text-muted">{evalOutcomeLabels[row.expected.outcome]}{row.expected.step ? ` ở ${jobRunKindLabels[row.expected.step]}` : ''}
            {' '}<button type="button" className="inline-link" disabled={archive.isPending} onClick={() => archive.mutate({ path: `/admin/eval-cases/${row.id}/archive` })}>Bỏ</button></span>
        </li>)}</ul>
        <ErrorText error={archive.error} />
      </details>}
  </section>;
}

function Knowledge({ brand }: { brand: string }) {
  const list = useApi('/admin/knowledge?level=all&drafts=0', knowledgeListSchema, !brand);
  const session = useSession();
  const meta = useMeta();
  const open = (id: string) => { window.location.href = `/admin/knowledge?open=${id}`; };
  if (brand) return <><BrandKnowledge brand={brand} /><Link className="inline-link" href="/admin/knowledge">Mở kho kiến thức</Link></>;
  return <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
    {list.data && <>
      <section className="brain-section">
        <h2>Theo tầng</h2>
        <ul className="brain-tree">{treeOf(list.data.data, meta.data?.industries ?? []).map((branch) => <li key={branch.id} data-depth={branch.depth}>
          <span>{branch.label}</span>
          <span className="text-sm text-muted">{[branch.live ? `${n.format(branch.live)} đang dùng` : null, branch.drafts ? `${n.format(branch.drafts)} nháp` : null].filter(Boolean).join(' · ') || '—'}</span>
        </li>)}</ul>
      </section>
      <Samples />
      <section className="brain-section">
        <h2>Theo tài liệu</h2>
        <Sources rows={list.data.data} catalog={list.data.catalog} open={open} isAdmin={session.data?.user.role === 'admin'} />
      </section>
      <Link className="inline-link" href="/admin/knowledge">Mở kho kiến thức</Link>
    </>}
  </Load>;
}

/* ── Tab 3: Vận hành ──────────────────────────────────────────────────────────────────────────── */

const nowSteps: PipelineStep[] = ['plan_draft', 'plan_approval', 'script_write', 'caption_write', 'edit_spec_write', 'bundle', 'bundle_approval'];

function TodoPanel({ todo, view }: { todo: Todo; view: (runId: string) => void }) {
  const acknowledge = useApiAction();
  const alert = todo.alert;
  return <div className="grid gap-3">
    <p className="font-medium">{todo.title}{alert?.detail ? <span className="text-muted"> · {alert.detail}</span> : null}</p>
    {todo.where && <p className="text-sm text-muted">{todo.where}</p>}
    {alert && <p>Cách xử lý: {alert.action}</p>}
    {todo.id === 'queue' && <p>Cách xử lý: kiểm tra worker còn chạy không; khởi động lại API nếu hàng đợi không giảm.</p>}
    {todo.id === 'sweep' && <p>Cách xử lý: khi bộ quét dừng, các cảnh báo không còn đáng tin. Khởi động lại API và báo kỹ thuật.</p>}
    {alert && <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" pending={acknowledge.isPending} onClick={() => acknowledge.mutate({ path: `/admin/alerts/${alert.id}/acknowledge` })}>Đã nhận</Button>
      {alert.jobRunId && <button type="button" className="inline-link" onClick={() => view(alert.jobRunId ?? '')}>Xem bài</button>}
    </div>}
    {acknowledge.error && <p className="text-sm text-danger" role="alert">{acknowledge.error.message}</p>}
  </div>;
}

function Items({ items, now, view }: { items: BrainLiveItem[]; now: number; view: (runId: string) => void }) {
  if (!items.length) return <p className="text-muted">Không có bài nào ở bước này.</p>;
  return <ol className="brain-oldest">{items.map((item) => <li key={item.jobRunId ?? item.ideaId} data-tone={item.alert ?? undefined}>
    <button type="button" onClick={() => item.jobRunId && view(item.jobRunId)} disabled={!item.jobRunId}>
      <span className="brain-oldest-age">{ageOf(item.enteredAt, now)}</span>
      <span><strong>{item.topic}</strong><span className="text-sm text-muted"> · {item.brandName}</span></span>
      <span className="text-sm text-muted">{item.label} · {pipelineWaitLabels[item.wait]}{item.dueAt ? ` · hạn ${dateTime(item.dueAt)}` : ''}</span>
    </button>
  </li>)}</ol>;
}

type OpsPanel = { todo: Todo } | { step: PipelineStep } | { runId: string };

function Operations({ live, design, now, goKnowledge }: { live: BrainLive; design?: BrainDesign; now: number; goKnowledge: () => void }) {
  const [panel, setPanel] = useState<OpsPanel | null>(null);
  const [pausing, setPausing] = useState(false);
  const todos = todosOf(live, now);
  const runs = design?.steps.reduce((sum, step) => sum + step.runs, 0) ?? 0;
  const failed = design?.steps.reduce((sum, step) => sum + step.checks.filter((row) => row.outcome === 'failed').reduce((total, row) => total + row.count, 0), 0) ?? 0;
  const view = (runId: string) => setPanel({ runId });
  const node = panel && 'step' in panel ? live.nodes.find((row) => row.step === panel.step) : undefined;
  return <>
    <section className="brain-section">
      <h2>Cần xử lý <span className="mono text-muted">{n.format(todos.length)}</span></h2>
      {todos.length
        ? <ol className="brain-todos">{todos.map((todo) => <li key={todo.id} data-state={todo.alert?.state}>
          <Dot tone={todo.tone} />
          <span><span className="font-medium">{todo.title}</span>{todo.where ? <span className="text-sm text-muted"> · {todo.where}</span> : null}</span>
          <span className="text-sm text-muted">{todo.since ? ageOf(todo.since, now) : ''}</span>
          <button type="button" className="inline-link" onClick={() => (todo.open ? goKnowledge() : setPanel({ todo }))}>Xem</button>
        </li>)}</ol>
        : <p className="text-muted">Không có gì cần xử lý.</p>}
      {live.alerts.some((alert) => alert.state === 'acknowledged') && <p className="mt-2 text-sm text-muted">
        {n.format(live.alerts.filter((alert) => alert.state === 'acknowledged').length)} cảnh báo đã nhận, chờ hết lỗi.</p>}
    </section>
    <section className="brain-section">
      <h2>Ngay lúc này</h2>
      <p className="brain-now">{nowSteps.map((step) => {
        const row = live.nodes.find((item) => item.step === step);
        const tone = row?.alerts.critical ? 'critical' : row?.alerts.warning ? 'warning' : 'ok';
        return <button key={step} type="button" data-tone={tone} onClick={() => setPanel({ step })}>{pipelineStepLabels[step]} <strong>{n.format(row?.open ?? 0)}</strong></button>;
      })}</p>
    </section>
    <section className="brain-section">
      <h2>30 ngày</h2>
      <p>Giao {n.format(live.done.delivered)} bộ · Chủ quán duyệt {n.format(live.done.approved)} · Dừng {n.format(live.done.cancelled)} · Trượt kiểm tra {percent(failed, runs)}</p>
    </section>
    <div className="mb-4"><Button onClick={() => setPausing(true)}>Tạm dừng…</Button></div>
    <p className="text-sm text-muted">Cập nhật lúc {clock.format(new Date(live.at))}, tự làm mới mỗi 30 giây.</p>
    <Modal side open={pausing} setOpen={setPausing} title="Tạm dừng">
      <PauseForm brands={live.brands} close={() => setPausing(false)} />
    </Modal>
    <Modal side open={panel !== null} setOpen={(value) => { if (!value) setPanel(null); }}
      title={panel && 'step' in panel ? pipelineStepLabels[panel.step] : panel && 'todo' in panel ? 'Cần xử lý' : 'Chi tiết bài'}>
      {panel && 'todo' in panel && <TodoPanel todo={panel.todo} view={view} />}
      {node && <Items items={node.items} now={now} view={view} />}
      {panel && 'runId' in panel && <RunDetail key={panel.runId} runId={panel.runId} />}
    </Modal>
  </>;
}

function PauseBand({ pause }: { pause: PipelinePause }) {
  const resume = useApiAction();
  return <div className="brain-pause" role="status">
    <Dot tone="warning">Đang tạm dừng {pause.label}</Dot>
    <span className="text-sm">· từ {clock.format(new Date(pause.pausedAt))} · {pause.reason}</span>
    <button type="button" className="inline-link" disabled={resume.isPending} onClick={() => resume.mutate({ path: `/admin/pauses/${pause.id}/resume` })}>Chạy lại</button>
    <ErrorText error={resume.error} />
  </div>;
}

type PauseScope = 'all' | 'step' | 'brand';
const pauseScopes: { id: PauseScope; label: string }[] = [{ id: 'all', label: 'Cả hệ thống' }, { id: 'step', label: 'Một bước' }, { id: 'brand', label: 'Một quán' }];

/** Stop all of it, one step or one brand. Steps keep their state and nothing is charged until someone resumes. */
function PauseForm({ brands, close }: { brands: BrainLive['brands']; close: () => void }) {
  const [scope, setScope] = useState<PauseScope>('step');
  const [step, setStep] = useState<string>('script_write');
  const [brand, setBrand] = useState(brands[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const pause = useApiAction();
  const body = scope === 'all' ? { scope, reason: reason.trim() } : { scope, value: scope === 'step' ? step : brand, reason: reason.trim() };
  return <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); pause.mutate({ path: '/admin/pauses', body }, { onSuccess: close }); }}>
    <fieldset className="brain-pause-scope">
      <legend className="field-label text-[13px] font-medium">Dừng</legend>
      {pauseScopes.map((item) => <label key={item.id} className="inline-flex min-h-9 items-center gap-2 text-sm">
        <input type="radio" name="pause-scope" checked={scope === item.id} onChange={() => setScope(item.id)} />{item.label}
      </label>)}
    </fieldset>
    {scope === 'step' && <Field label="Bước">{(props) => <select {...props} className="control" value={step} onChange={(event) => setStep(event.currentTarget.value)}>
      {pausableStepSchema.options.map((value) => <option key={value} value={value}>{pipelineStepLabels[value]}</option>)}
    </select>}</Field>}
    {scope === 'brand' && <Field label="Quán">{(props) => <select {...props} className="control" value={brand} onChange={(event) => setBrand(event.currentTarget.value)}>
      {brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select>}</Field>}
    <Field label="Lý do">{(props) => <input {...props} className="control" value={reason} maxLength={300} onChange={(event) => setReason(event.currentTarget.value)} />}</Field>
    <p className="text-sm text-muted">Bài đang ở bước bị dừng giữ nguyên, không trừ credit; chạy lại thì đi tiếp ngay.</p>
    <div><Button type="submit" variant="primary" pending={pause.isPending} disabled={!reason.trim() || (scope === 'brand' && !brand)}>Tạm dừng</Button></div>
    <ErrorText error={pause.error} />
  </form>;
}

/* ── The page ─────────────────────────────────────────────────────────────────────────────────── */

type Mode = 'agents' | 'knowledge' | 'ops';
const modes: { id: Mode; label: string }[] = [{ id: 'agents', label: 'Đội agent' }, { id: 'knowledge', label: 'Kiến thức' }, { id: 'ops', label: 'Vận hành' }];
// Links from before the three tabs keep working.
const oldModes: Record<string, Mode> = { live: 'ops', design: 'agents', overview: 'ops' };

/** Three questions, one tab each: how the brain works, what it knows, and whether anything needs someone now. */
export function Brain() {
  const [mode, setMode] = useState<Mode>('agents');
  const [brand, setBrand] = useState('');
  const [agent, setAgent] = useState<{ step: PipelineStep; sample: boolean } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = useApi(`/admin/brain/live${brand ? `?brand=${brand}` : ''}`, brainLiveSchema);
  const all = useApi('/admin/brain/live', brainLiveSchema);
  const design = useApi(`/admin/brain/design${brand ? `?brand=${brand}` : ''}`, brainDesignSchema);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get('mode') ?? '';
    if (modes.some((item) => item.id === asked)) setMode(asked as Mode);
    else if (oldModes[asked]) setMode(oldModes[asked]);
    setBrand(params.get('brand') ?? '');
  }, []);
  useEffect(() => {
    const params = new URLSearchParams();
    if (mode !== 'agents') params.set('mode', mode);
    if (brand) params.set('brand', brand);
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [mode, brand]);
  useEffect(() => {
    // Thirty seconds is fresh enough for steps that take minutes to days.
    const timer = setInterval(() => { setNow(Date.now()); void live.refetch(); }, 30_000);
    return () => clearInterval(timer);
  }, [live]);
  const status = live.data ? worst(todosOf(live.data, now), live.data.pauses.length > 0) : null;
  const blueprint = agent ? pipelineBlueprint.find((row) => row.step === agent.step) : undefined;
  return <>
    <PageHeader title="Bộ não" action={<div className="brain-head">
      {status && <button type="button" className="brain-status" onClick={() => setMode('ops')}><Dot tone={status}>{statusLabels[status]}</Dot></button>}
      <label className="brain-scope">
        <span className="sr-only">Quán</span>
        <select className="control" value={brand} onChange={(event) => setBrand(event.currentTarget.value)}>
          <option value="">Tất cả quán</option>
          {all.data?.brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
    </div>} />
    {live.data?.pauses.map((pause) => <PauseBand key={pause.id} pause={pause} />)}
    <TabStrip label="Bộ não" value={mode} onChange={setMode} items={modes} />
    {mode === 'agents' && <Load loading={design.isLoading} error={design.error} retry={() => void design.refetch()}>
      {design.data && <Agents design={design.data} live={live.data} open={(step) => setAgent({ step, sample: false })} />}
    </Load>}
    {mode === 'knowledge' && <Knowledge brand={brand} />}
    {mode === 'ops' && <Load loading={live.isLoading} error={live.error} retry={() => void live.refetch()}>
      {live.data && <Operations live={live.data} design={design.data} now={now} goKnowledge={() => setMode('knowledge')} />}
    </Load>}
    <Modal side open={agent !== null} setOpen={(value) => { if (!value) setAgent(null); }}
      title={agent ? `${pipelineStepLabels[agent.step]}${agent.sample ? ' · một bài thật' : ''}` : ''}>
      {agent && blueprint && (agent.sample
        ? <>
          <button type="button" className="inline-link mb-3 block self-start text-left" onClick={() => setAgent({ ...agent, sample: false })}>← Quay lại</button>
          <Sample step={agent.step} brand={brand} />
        </>
        : <AgentPanel blueprint={blueprint} stats={design.data?.steps.find((row) => row.step === agent.step)} sample={() => setAgent({ ...agent, sample: true })} />)}
    </Modal>
  </>;
}

