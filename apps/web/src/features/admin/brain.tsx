'use client';

import {
  brainOverviewSchema, brandStrategySchema, strategySectionLabels,
  itemKindLabels, itemKindSchema,
  brainDesignSchema, brainLiveSchema, brainSampleSchema, brainTrendSchema, evalCaseListSchema, evalOutcomeLabels, jobAttemptOutcomeLabels, jobRunKindLabels,
  pausableStepSchema, jobCheckRuleLabels, knowledgeKindLabels, knowledgeLevelLabels,
  brandFactsSchema, factInputTopicSchema, brandLessonsSchema, factStatusLabels, factTopicLabels, factTopicSchema, knowledgeListSchema, knowledgeResolvedSchema, lessonPromotionsSchema, lessonStatusLabels, pipelineActorLabels, pipelineBlueprint, pipelineStepLabels, pipelineWaitLabels,
  type BlueprintBranch, type BlueprintStep, type BrainDesign, type BrainLive, type BrainLiveItem, type BrainSample, type BrainTrend, type KnowledgeEntry,
  type BrandFact, type FactTopic, type KnowledgeKind, type LessonPromotion, type PipelineAlert, type PipelinePause, type PipelineStep,
} from '@campaign/shared';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, ErrorText, Field, Load, Modal, PageHeader, TabStrip } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';
import { Sources } from './knowledge';
import { Costs } from './costs';
import { ChatObservations } from './chat-observations';
import { Models } from './models';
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

const writes = new Set<PipelineStep>(['plan_draft', 'script_write', 'caption_write', 'edit_spec_write']);
const gates = new Set<PipelineStep>(['plan_approval', 'bundle_approval']);
const flow: (PipelineStep | PipelineStep[])[] = ['plan_draft', 'plan_approval', 'script_write', ['caption_write', 'edit_spec_write'], 'bundle', 'bundle_approval'];
type Stats = BrainDesign['steps'][number];

/** Below 80% passing is red, below 95% yellow; an open alert on the step wins. */
const rateTone = (passed: number, runs: number): Tone => (!runs ? 'ok' : passed / runs < 0.8 ? 'critical' : passed / runs < 0.95 ? 'warning' : 'ok');
function toneOf(step: PipelineStep, stats?: Stats, live?: BrainLive): Tone {
  const node = live?.nodes.find((row) => row.step === step);
  if (node?.alerts.critical) return 'critical';
  if (node?.alerts.warning) return 'warning';
  return gates.has(step) ? 'ok' : rateTone(stats?.passed ?? 0, stats?.runs ?? 0);
}

function FlowNode({ step, design, live, selected, choose }: { step: PipelineStep; design: BrainDesign; live?: BrainLive; selected: boolean; choose: (step: PipelineStep) => void }) {
  const stats = design.steps.find((row) => row.step === step);
  const open = live?.nodes.find((row) => row.step === step)?.open ?? 0;
  const tone = toneOf(step, stats, live);
  const sub = gates.has(step) ? `${n.format(open)} bài chờ`
    : `${stats?.runs ? `đạt ${percent(stats.passed, stats.runs)}` : 'chưa chạy'}${open ? ` · ${n.format(open)} bài` : ''}`;
  return <button type="button" className="flow-node" data-gate={gates.has(step) || undefined} data-tone={tone} aria-pressed={selected} onClick={() => choose(step)}>
    <span className="flow-node-title"><Dot tone={tone} />{pipelineStepLabels[step]}</span>
    <span className="flow-node-sub">{sub}</span>
  </button>;
}

function Agents({ design, live, selected, choose }: { design: BrainDesign; live?: BrainLive; selected: PipelineStep | null; choose: (step: PipelineStep) => void }) {
  const node = (step: PipelineStep) => <FlowNode key={step} step={step} design={design} live={live} selected={selected === step} choose={choose} />;
  return <section className="brain-section">
    <ol className="flow" aria-label="Các bước làm bài">{flow.map((item) => <li key={Array.isArray(item) ? item.join() : item}>
      {Array.isArray(item) ? <div className="flow-lanes">{item.map(node)}</div> : node(item)}
    </li>)}</ol>
    <p className="flow-legend">
      <span><span className="flow-key" /> Đội tự làm</span>
      <span><span className="flow-key" data-gate /> Chờ chủ thương hiệu</span>
      <span>Tỉ lệ đạt kiểm tra 30 ngày · bấm một ô để xem chi tiết</span>
    </p>
  </section>;
}

const sourceLabels: Record<BlueprintStep['reads'][number]['source'], string> = { knowledge: 'Kho', facts: 'Hồ sơ', owner: 'Chủ thương hiệu', previous: 'Bước trước' };
const outcomeLabels: Record<BlueprintBranch['outcome'], string> = { next: 'Đi tiếp', wait: 'Chờ', review: 'Dừng, báo chủ thương hiệu', stop: 'Dừng', retry: 'Chạy lại' };

function branchCount(branch: BlueprintBranch, stats?: Stats) {
  if (!stats) return 0;
  if (branch.moves.length) return branch.moves.reduce((sum, [from, to]) => sum + stats.moves.filter((row) => row.from === from && row.to === to).reduce((total, row) => total + row.count, 0), 0);
  return stats.events.filter((row) => row.event === branch.event).reduce((sum, row) => sum + row.count, 0);
}

function Lines({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <dl className="brain-lines" data-wide={wide || undefined}>{children}</dl>;
}
const Line = ({ label, children }: { label: string; children: ReactNode }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

/** One bar per check: the share of 30 days of runs it let through. Planned checks show as not built yet. */
function RuleBars({ blueprint, stats }: { blueprint: BlueprintStep; stats?: Stats }) {
  const seen = new Set<string>();
  const checks = blueprint.checks.filter((check) => !seen.has(check.label) && seen.add(check.label));
  if (!checks.length) return <p className="text-sm text-muted">Không có kiểm tra tự động.</p>;
  const runs = stats?.runs ?? 0;
  return <ul className="flow-bars">{checks.map((check) => {
    const failed = stats?.checks.filter((row) => row.rule === check.rule).reduce((sum, row) => sum + row.count, 0) ?? 0;
    const tone = rateTone(runs - failed, runs);
    return <li key={check.label} data-built={check.built || undefined}>
      <span>{check.label}</span>
      {check.built
        ? <><span className="flow-bar" data-tone={tone}><span style={{ width: runs ? `${Math.round(((runs - failed) / runs) * 100)}%` : '0%' }} /></span>
          <span className="mono text-sm">{runs ? percent(runs - failed, runs) : '—'}</span></>
        : <span className="text-sm text-muted">chưa có</span>}
    </li>;
  })}</ul>;
}

/** The chosen box opened under the map: what it reads, how each check fares, what it makes. */
/** Whether owners take the scripts as delivered, by writer, and whether the judge's score foretells a revision (plan 5e). */
function Quality({ quality }: { quality: BrainDesign['quality'] }) {
  const writers = { template: 'Theo khung', model: 'Mô hình' } as const;
  const { clean, revised } = quality.judged;
  return <div className="quality-rows mt-3 text-sm">
    <p className="font-medium">Chủ thương hiệu duyệt ngay · 30 ngày</p>
    {quality.byWriter.map((row) => <p key={row.writer}>
      {writers[row.writer]}: {row.delivered
        ? <><span className="mono">{Math.round((row.clean / row.delivered) * 100)}%</span> <span className="text-muted">· {n.format(row.clean)}/{n.format(row.delivered)} bài</span></>
        : <span className="text-muted">chưa có bài giao</span>}
    </p>)}
    <p className="text-muted">Điểm chấm, bài duyệt ngay {clean.average ?? '—'}/100 ({n.format(clean.count)}), bài bị sửa {revised.average ?? '—'}/100 ({n.format(revised.count)})</p>
  </div>;
}

function StepDetail({ step, design, live, now, sample, view }: {
  step: PipelineStep; design: BrainDesign; live?: BrainLive; now: number; sample: () => void; view: (runId: string) => void;
}) {
  const blueprint = pipelineBlueprint.find((row) => row.step === step);
  const stats = design.steps.find((row) => row.step === step);
  const node = live?.nodes.find((row) => row.step === step);
  if (!blueprint) return null;
  const knowledge = stats?.knowledge.flatMap((row) => row.items) ?? [];
  const inputs = blueprint.reads.filter((read) => read.source !== 'knowledge');
  return <section className="flow-detail" aria-label={pipelineStepLabels[step]}>
    <header>
      <h2>{pipelineStepLabels[step]}</h2>
      <p className="text-sm text-muted">{blueprint.purpose}</p>
    </header>
    {gates.has(step)
      ? <Items items={node?.items ?? []} now={now} view={view} />
      : <div className="flow-columns">
        <div>
          <h3>Đọc gì</h3>
          <ul className="flow-reads">
            {knowledge.map((item) => <li key={item.id}><a className="flow-link" href={`/admin/knowledge?open=${item.id}`}>{item.title} v{item.version} <span aria-hidden>›</span></a></li>)}
            {!knowledge.length && blueprint.reads.some((read) => read.source === 'knowledge') && <li className="text-danger">Chưa có kiến thức đang dùng</li>}
            {inputs.map((read) => <li key={read.label} className="text-sm text-muted">{read.label} · {sourceLabels[read.source]}</li>)}
          </ul>
        </div>
        <div>
          <h3>Kiểm gì <span className="text-sm text-muted">· {n.format(stats?.runs ?? 0)} lần, 30 ngày</span></h3>
          <RuleBars blueprint={blueprint} stats={stats} />
          {step === 'script_write' && <p className="mt-3 text-sm">
            Điểm chấm · 7 ngày: {stats?.judge.average == null
              ? <span className="text-muted">chưa có. Kịch bản được chấm khi có mô hình cho Chấm kịch bản ở tab Mô hình.</span>
              : <><span className="mono">{stats.judge.average}/100</span> <span className="text-muted">· {n.format(stats.judge.scored)} kịch bản</span></>}
          </p>}
          {step === 'script_write' && <Quality quality={design.quality} />}
        </div>
        <div>
          <h3>Ra gì</h3>
          <p className="text-sm">{blueprint.makes}</p>
          {writes.has(step) && <Button className="mt-3" onClick={sample}>Xem một bài thật <span aria-hidden>›</span></Button>}
          {node && node.open > 0 && <p className="mt-2 text-sm text-muted">{n.format(node.open)} bài đang ở bước này</p>}
        </div>
      </div>}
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
  </section>;
}

/* ── A real attempt, the same four lines with real values ─────────────────────────────────────── */

const fieldLabels: Record<string, string> = {
  plan: 'Kế hoạch', facts: 'Hồ sơ', material: 'Câu chuyện thật', script: 'Kịch bản', topic: 'Chủ đề', keyMessage: 'Thông điệp',
  personaName: 'Người kể', scheduledAt: 'Giờ đăng', channel: 'Kênh', type: 'Loại', dish: 'Nội dung', kind: 'Loại nội dung', note: 'Ghi chú', priceVnd: 'Giá', address: 'Địa chỉ',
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
  if (field === 'kind' && itemKindSchema.safeParse(value).success) return itemKindLabels[itemKindSchema.parse(value)];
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
    {sample.data && (!attempt ? <p className="text-muted">Bước này chưa chạy lần nào{brand ? ' cho thương hiệu này' : ''}.</p> : <div className="grid gap-4">
      <div>
        <p className="font-medium">{attempt.topic}</p>
        <p className="text-sm text-muted">{attempt.brandName} · {dateTime(attempt.finishedAt)} · lần {n.format(attempt.attempt)}</p>
        <p className="mt-1"><Dot tone={attempt.outcome === 'passed' ? 'ok' : attempt.outcome === 'needs_input' ? 'warning' : 'critical'}>
          {jobAttemptOutcomeLabels[attempt.outcome]}{attempt.detail ? ` · ${attempt.detail}` : ''}</Dot></p>
      </div>
      <Lines>
        <Line label="Vào">{attempt.input === null ? <span className="text-muted">Lần chạy này chưa lưu đầu vào.</span> : <Value value={attempt.input} />}</Line>
        <Line label="Đọc">{attempt.refs.length
          ? <span className="brain-chips">{attempt.refs.map((ref) => ref.key === 'brand.lesson'
            ? <span key={ref.id} className="brain-chip">Bài học: {ref.title}</span>
            : ref.key === 'brand.fact' ? <span key={ref.id} className="brain-chip">Ghi nhớ: {ref.title}</span>
            : <a key={ref.id} className="brain-chip" href={`/admin/knowledge?open=${ref.id}`}>{ref.title} v{ref.version} · {knowledgeLevelLabels[ref.level]}</a>)}</span>
          : '—'}</Line>
        <Line label="Kiểm">{blueprint.checks.length
          ? <span className="brain-chips">{marksOf(blueprint, attempt).map((row) => <span key={row.label} className="brain-check" data-mark={row.mark}>{markSigns[row.mark]} {row.label}</span>)}</span>
          : '—'}</Line>
        <Line label="Ra">{attempt.output === null ? <span className="text-muted">Không có đầu ra.</span> : <Value value={attempt.output} />}</Line>
        {attempt.judge && <Line label="Điểm chấm">
          <p><span className="mono">{attempt.judge.score}/100</span> <span className="text-sm text-muted">· {attempt.judge.model} · {attempt.judge.rubric === 'default' ? 'tiêu chí mặc định' : attempt.judge.rubric}</span></p>
          <ul className="judge-marks">{attempt.judge.marks.map((mark) => <li key={mark.id}>
            <span className="mono">{mark.score}/2</span> <span className="mono text-sm text-muted">{mark.id}</span> <span className="text-sm">{mark.reason}</span>
          </li>)}</ul>
        </Line>}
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
    else if (row.level === 'brand') add(`brand:${row.scope}`, row.brandName ?? 'Thương hiệu', 1, row);
    else if (row.level === 'industry') add(row.scope, industries.find((item) => item.id === row.scopeCode)?.label ?? `Ngành ${row.scopeCode ?? ''}`, 1, row);
    else add(row.scope, `Nhóm ${row.scopeCode ?? ''}`.trim(), 2, row);
  }
  const order: Record<number, number> = { 0: 0, 1: 1, 2: 1 };
  return [...branches.values()].sort((a, b) => order[a.depth] - order[b.depth] || a.id.localeCompare(b.id));
}

const jobs: { label: string; kinds: KnowledgeKind[] }[] = [
  { label: 'Hỏi chủ thương hiệu', kinds: ['question_set'] }, { label: 'Lên ý tưởng', kinds: ['concept_pattern'] },
  { label: 'Viết kịch bản', kinds: ['script_template', 'prompt', 'exemplar'] }, { label: 'Nguyên tắc', kinds: ['principle'] },
  { label: 'Kiểm tra', kinds: ['rule', 'rubric'] }, { label: 'Giọng thương hiệu', kinds: ['voice'] },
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

/** A shop's lessons (plan 7.2, 4b): staff add proposals, the owner or an admin confirms, writers read the newest confirmed ones. */
function BrandLessons({ brand }: { brand: string }) {
  const lessons = useApi(`/admin/brands/${brand}/lessons`, brandLessonsSchema);
  const session = useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const add = useApiAction();
  const confirm = useApiAction();
  const [text, setText] = useState('');
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [days, setDays] = useState(60);
  const live = lessons.data?.data.filter((row) => row.status === 'confirmed' && !row.expired) ?? [];
  const read = new Set(live.slice(0, lessons.data?.limit ?? 0).map((row) => row.id));
  return <Load loading={lessons.isLoading} error={lessons.error} retry={() => void lessons.refetch()}>
    {lessons.data && <section className="brain-section">
      <h2>Bài học</h2>
      <p className="text-sm text-muted">Người viết đọc tối đa {lessons.data.limit} bài học đã xác nhận, còn hạn, mới nhất. Bài học mới là đề xuất cho tới khi chủ thương hiệu (hoặc quản trị viên) xác nhận.</p>
      {lessons.data.data.length ? <ul className="lesson-list">{lessons.data.data.map((row) => <li key={row.id} data-off={row.expired || undefined}>
        <p>{row.text}</p>
        <p className="text-sm text-muted">
          <span className="brain-signal" data-tone={row.status === 'confirmed' ? 'ok' : 'warning'}><span className="status-dot" aria-hidden />{lessonStatusLabels[row.status]}</span>
          {' '}· dựa trên {n.format(row.basedOnPosts)} bài · {row.expired ? 'đã hết hạn' : `hết hạn ${dateTime(row.expiresAt)}`}
          {read.has(row.id) && ' · đang được đọc'}{row.promoted && ' · đã nâng lên Ngành'}
          {row.confirmedByName && ` · ${row.confirmedByName} xác nhận`}
        </p>
        {row.sourceContentIds.length > 0 && <ul className="text-sm">{row.sourceContentIds.map((id) =>
          <li key={id}>{lessons.data?.posts.find((post) => post.id === id)?.topic ?? 'Bài đã lưu trong nguồn'}</li>)}</ul>}
        {isAdmin && row.status === 'proposed' && !row.expired && <Button pending={confirm.isPending}
          onClick={() => confirm.mutate({ path: `/admin/lessons/${row.id}/confirm` }, { onSuccess: () => void lessons.refetch() })}>Xác nhận thay chủ thương hiệu</Button>}
      </li>)}</ul> : <p className="text-sm text-muted">Thương hiệu chưa có bài học nào.</p>}
      <form className="lesson-form" onSubmit={(event) => {
        event.preventDefault();
        add.mutate({ path: `/admin/brands/${brand}/lessons`, body: { text: text.trim(), basedOnPosts: sourceIds.length, sourceContentIds: sourceIds, days } }, { onSuccess: () => { setText(''); setSourceIds([]); void lessons.refetch(); } });
      }}>
        <Field label="Bài học mới" hint="Một điều thấy được từ số liệu của thương hiệu, ví dụ giờ đăng hay kiểu mở đầu nào được xem nhiều hơn.">{(props) => <textarea {...props} className="control" rows={2} maxLength={300} value={text} onChange={(event) => setText(event.currentTarget.value)} />}</Field>
        <div className="lesson-form-row">
          <Field label="Các bài đã đăng làm căn cứ">{(props) => <select {...props} className="control" multiple value={sourceIds}
            onChange={(event) => setSourceIds([...event.currentTarget.selectedOptions].map((option) => option.value))}>
            {lessons.data?.posts.map((post) => <option key={post.id} value={post.id}>{post.topic}</option>)}
          </select>}</Field>
          <Field label="Còn hạn (ngày)">{(props) => <input {...props} className="control mono" type="number" min={7} max={180} value={days} onChange={(event) => setDays(Math.min(180, Math.max(7, event.currentTarget.valueAsNumber || 60)))} />}</Field>
          <Button type="submit" pending={add.isPending} disabled={text.trim().length < 10 || !sourceIds.length}>Thêm đề xuất</Button>
        </div>
      </form>
      <ErrorText error={add.error ?? confirm.error} />
    </section>}
  </Load>;
}

/**
 * What the team remembers about a shop (plan 7.4, 4d): staff propose, an admin confirms or turns a proposal down, and a
 * fact that stops being true is ended or replaced, never deleted. Writers read the newest confirmed ones.
 */
function BrandMemory({ brand }: { brand: string }) {
  const facts = useApi(`/admin/brands/${brand}/facts`, brandFactsSchema);
  const session = useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const add = useApiAction();
  const act = useApiAction();
  const [topic, setTopic] = useState<FactTopic>('other');
  const [text, setText] = useState('');
  const [replacing, setReplacing] = useState<BrandFact | null>(null);
  const [busy, setBusy] = useState('');
  const done = () => void facts.refetch();
  const run = (id: string, step: 'confirm' | 'reject' | 'invalidate') => {
    setBusy(`${id}/${step}`);
    act.mutate({ path: `/admin/facts/${id}/${step}` }, { onSuccess: done });
  };
  const pending = (id: string, step: string) => act.isPending && busy === `${id}/${step}`;
  const state = (row: BrandFact) => row.replacedByText ? 'đã có ghi nhớ thay thế'
    : row.invalidatedAt ? `hết hiệu lực ${dateTime(row.invalidatedAt)}` : row.read ? 'đang được đọc' : null;
  return <Load loading={facts.isLoading} error={facts.error} retry={() => void facts.refetch()}>
    {facts.data && <section className="brain-section">
      <h2>Ghi nhớ</h2>
      <p className="text-sm text-muted">Điều đội biết về thương hiệu, ngoài hồ sơ. Người viết đọc tối đa {facts.data.limit} ghi nhớ đã xác nhận, mới nhất. Ghi nhớ không bị xoá; khi không còn đúng thì cho hết hiệu lực hoặc thay bằng ghi nhớ mới.</p>
      {facts.data.data.length ? <ul className="lesson-list">{facts.data.data.map((row) => <li key={row.id} data-off={(row.status === 'rejected' || (row.status === 'confirmed' && !row.valid)) || undefined}>
        <p><span className="font-medium">{factTopicLabels[row.topic]}:</span> {row.text}</p>
        <p className="text-sm text-muted">
          <span className="brain-signal" data-tone={row.status === 'confirmed' ? 'ok' : row.status === 'proposed' ? 'warning' : undefined}><span className="status-dot" aria-hidden />{factStatusLabels[row.status]}</span>
          {state(row) && ` · ${state(row)}`}
          {row.replacesText && ` · thay cho «${row.replacesText}»`}
          {row.confirmedByName && ` · ${row.confirmedByName} xác nhận`}
        </p>
        {isAdmin && row.status === 'proposed' && <div className="flex flex-wrap gap-2">
          <Button pending={pending(row.id, 'confirm')} onClick={() => run(row.id, 'confirm')}>Xác nhận</Button>
          <Button variant="ghost" pending={pending(row.id, 'reject')} onClick={() => run(row.id, 'reject')}>Không đúng</Button>
        </div>}
        {row.valid && <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => { setReplacing(row); setTopic(row.topic); setText(row.text); }}>Thay bằng ghi nhớ mới</Button>
          {isAdmin && <Button variant="ghost" pending={pending(row.id, 'invalidate')} onClick={() => run(row.id, 'invalidate')}>Hết hiệu lực</Button>}
        </div>}
      </li>)}</ul> : <p className="text-sm text-muted">Đội chưa ghi nhớ gì về thương hiệu.</p>}
      <form className="lesson-form" onSubmit={(event) => {
        event.preventDefault();
        add.mutate({ path: `/admin/brands/${brand}/facts`, body: { topic, text: text.trim(), replacesId: replacing?.id ?? null } }, {
          onSuccess: () => { setText(''); setReplacing(null); done(); },
        });
      }}>
        {replacing && <p className="text-sm">Thay cho «{replacing.text}» · <button type="button" className="inline-link" onClick={() => { setReplacing(null); setText(''); }}>thôi</button></p>}
        <div className="lesson-form-row">
          <Field label="Chủ đề">{(props) => <select {...props} className="control" value={topic} disabled={Boolean(replacing)} onChange={(event) => setTopic(factTopicSchema.parse(event.currentTarget.value))}>
            {factInputTopicSchema.options.map((key) => <option key={key} value={key}>{factTopicLabels[key]}</option>)}
          </select>}</Field>
        </div>
        <Field label={replacing ? 'Ghi nhớ mới' : 'Thêm ghi nhớ'} hint="Giá, địa chỉ, giờ mở cửa, điều cần tránh và người xem nằm trong Hồ sơ, không ghi ở đây.">{(props) => <textarea {...props} className="control" rows={2} maxLength={300} value={text} onChange={(event) => setText(event.currentTarget.value)} />}</Field>
        <div><Button type="submit" pending={add.isPending} disabled={text.trim().length < 5}>{replacing ? 'Đề xuất thay' : 'Thêm đề xuất'}</Button></div>
      </form>
      <ErrorText error={add.error ?? act.error} />
    </section>}
  </Load>;
}

/** Lessons alike in several shops of one industry (plan 7.2): an admin turns a group into an industry principle draft. */
function LessonPromotions() {
  const promotions = useApi('/admin/lesson-promotions', lessonPromotionsSchema);
  const session = useSession();
  const [open, setOpen] = useState<LessonPromotion | null>(null);
  if (!promotions.data?.data.length) return null;
  return <section className="brain-section">
    <h2>Đề xuất nâng lên Ngành</h2>
    <p className="text-sm text-muted">Bài học đã xác nhận, giống nhau ở từ {promotions.data.minBrands} thương hiệu cùng ngành trở lên.</p>
    <ul className="lesson-list">{promotions.data.data.map((group) => <li key={group.lessons[0].id}>
      <p>{group.lessons[0].text}</p>
      <p className="text-sm text-muted">{n.format(group.brands)} thương hiệu · ngành {group.industry} · {group.lessons.map((row) => row.brandName).join(', ')}</p>
      {session.data?.user.role === 'admin' && <Button onClick={() => setOpen(group)}>Tạo bản nháp nguyên tắc</Button>}
    </li>)}</ul>
    <Modal side open={open !== null} setOpen={(value) => { if (!value) setOpen(null); }} title="Nâng bài học lên Ngành">
      {open && <Promote key={open.lessons[0].id} group={open} done={() => { setOpen(null); void promotions.refetch(); }} />}
    </Modal>
  </section>;
}

function Promote({ group, done }: { group: LessonPromotion; done: () => void }) {
  const [title, setTitle] = useState(group.lessons[0].text.slice(0, 160));
  const [text, setText] = useState(group.lessons[0].text);
  const promote = useApiAction<{ id: string }>();
  return <form className="grid gap-3" onSubmit={(event) => {
    event.preventDefault();
    promote.mutate({ path: '/admin/lesson-promotions', body: { lessonIds: group.lessons.map((row) => row.id), title: title.trim(), text: text.trim() } }, {
      onSuccess: (result) => { done(); window.location.href = `/admin/knowledge?open=${result.id}`; },
    });
  }}>
    <ul className="run-list text-sm">{group.lessons.map((row) => <li key={row.id}><span className="font-medium">{row.brandName}:</span> {row.text}</li>)}</ul>
    <Field label="Tên nguyên tắc">{(props) => <input {...props} className="control" maxLength={160} value={title} onChange={(event) => setTitle(event.currentTarget.value)} />}</Field>
    <Field label="Nội dung" hint="Viết thành điều cả ngành dùng được, không nhắc tên thương hiệu.">{(props) => <textarea {...props} className="control" rows={3} maxLength={1000} value={text} onChange={(event) => setText(event.currentTarget.value)} />}</Field>
    <p className="text-sm text-muted">Tạo bản nháp nguyên tắc ở tầng Ngành; thử và phát hành như mọi mục khác.</p>
    <div><Button type="submit" variant="primary" pending={promote.isPending} disabled={!title.trim() || !text.trim()}>Tạo bản nháp</Button></div>
    <ErrorText error={promote.error} />
  </form>;
}

/** Where strategies stand: one brand's sections, or for each section how many brands confirmed it, are asked, or let it pass. */
function Strategies({ brand }: { brand: string }) {
  const all = useApi('/admin/brain', brainOverviewSchema, !brand);
  const one = useApi(`/brands/${brand}/strategy`, brandStrategySchema, Boolean(brand));
  const query = brand ? one : all;
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    <section className="brain-section">
      <h2>Chiến lược</h2>
      <ul className="brain-tree">
        {brand ? one.data?.sections.map((row) => <li key={row.section}>
          <span>{strategySectionLabels[row.section]}</span>
          <Dot tone={row.proposed ? 'warning' : 'ok'}>{row.confirmed ? 'đã xác nhận' : 'chưa có'}{row.proposed ? ' · chờ duyệt' : ''}</Dot>
        </li>) : all.data?.strategy.map((row) => <li key={row.section}>
          <span>{strategySectionLabels[row.section]}</span>
          <Dot tone={row.overdue ? 'warning' : 'ok'}>{n.format(row.confirmed)} đã xác nhận{row.waiting ? ` · ${n.format(row.waiting)} chờ duyệt` : ''}{row.overdue ? ` · ${n.format(row.overdue)} quá hạn` : ''}</Dot>
        </li>)}
      </ul>
    </section>
  </Load>;
}

function Knowledge({ brand }: { brand: string }) {
  const list = useApi('/admin/knowledge?level=all&drafts=0', knowledgeListSchema, !brand);
  const session = useSession();
  const meta = useMeta();
  const open = (id: string) => { window.location.href = `/admin/knowledge?open=${id}`; };
  if (brand) return <><BrandKnowledge brand={brand} /><Strategies brand={brand} /><BrandLessons brand={brand} /><BrandMemory brand={brand} /><Link className="inline-link" href="/admin/knowledge">Mở kho kiến thức</Link></>;
  return <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
    {list.data && <>
      <section className="brain-section">
        <h2>Theo tầng</h2>
        <ul className="brain-tree">{treeOf(list.data.data, meta.data?.industries ?? []).map((branch) => <li key={branch.id} data-depth={branch.depth}>
          <span>{branch.label}</span>
          <span className="text-sm text-muted">{[branch.live ? `${n.format(branch.live)} đang dùng` : null, branch.drafts ? `${n.format(branch.drafts)} nháp` : null].filter(Boolean).join(' · ') || '—'}</span>
        </li>)}</ul>
      </section>
      <Strategies brand="" />
      <Samples />
      <LessonPromotions />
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

/** A small trend line drawn from the values as given, oldest first; nothing is invented when a day had no data. */
function Spark({ values, tone }: { values: number[]; tone?: Tone }) {
  const top = Math.max(...values, 1);
  const points = values.map((value, index) => `${(index / Math.max(values.length - 1, 1)) * 100},${22 - (value / top) * 20}`).join(' ');
  return <svg className="ops-spark" data-tone={tone} viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden><polyline points={points} /></svg>;
}

function Tile({ label, value, sub, tone, spark }: { label: string; value: string; sub?: string; tone?: Tone; spark?: number[] }) {
  return <div className="ops-tile" data-tone={tone}>
    <span className="ops-tile-label">{label}</span>
    <span className="ops-tile-value">{value}</span>
    {spark ? <Spark values={spark} tone={tone} /> : <span className="ops-tile-sub">{sub ?? ''}</span>}
    {spark && sub && <span className="ops-tile-sub">{sub}</span>}
  </div>;
}

const severityLabels: Record<Tone, string> = { critical: 'Nghiêm trọng', warning: 'Cần xem', ok: 'Ổn' };

function TodoRow({ todo, now, open, goKnowledge }: { todo: Todo; now: number; open: () => void; goKnowledge: () => void }) {
  const acknowledge = useApiAction();
  return <li data-state={todo.alert?.state}>
    <span className="ops-chip" data-tone={todo.tone}>{severityLabels[todo.tone]}</span>
    <span className="min-w-0">
      <span className="block font-medium">{todo.title}</span>
      <span className="block text-sm text-muted">{[todo.where, todo.since ? ageOf(todo.since, now) : null].filter(Boolean).join(' · ')}</span>
      <ErrorText error={acknowledge.error} />
    </span>
    <span className="ops-row-actions">
      <Button onClick={todo.open ? goKnowledge : open}>{todo.open ? 'Mở kiến thức' : 'Xem'} <span aria-hidden>›</span></Button>
      {todo.alert?.state === 'open' && <Button variant="ghost" pending={acknowledge.isPending}
        onClick={() => acknowledge.mutate({ path: `/admin/alerts/${todo.alert?.id}/acknowledge` })}>Đã nhận</Button>}
    </span>
  </li>;
}

const systemSteps: PipelineStep[] = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write', 'bundle'];

function Operations({ live, trend, now, goKnowledge }: { live: BrainLive; trend?: BrainTrend; now: number; goKnowledge: () => void }) {
  const [panel, setPanel] = useState<OpsPanel | null>(null);
  const [pausing, setPausing] = useState(false);
  const todos = todosOf(live, now);
  const view = (runId: string) => setPanel({ runId });
  const node = panel && 'step' in panel ? live.nodes.find((row) => row.step === panel.step) : undefined;
  const openAt = (steps: PipelineStep[]) => live.nodes.filter((row) => steps.includes(row.step));
  const doing = openAt(systemSteps).reduce((sum, row) => sum + row.open, 0);
  const owner = openAt([...gates]);
  const oldestOwner = owner.map((row) => row.oldestAt).filter((at): at is string => Boolean(at)).sort()[0];
  const week = trend?.days.slice(-7) ?? [];
  const runs = week.reduce((sum, row) => sum + row.runs, 0);
  const passed = week.reduce((sum, row) => sum + row.passed, 0);
  const approvals = trend?.approvals;
  return <>
    <section className="brain-section">
      <div className="ops-tiles">
        <Tile label="Đang làm" value={n.format(doing)} spark={trend?.days.map((row) => row.started)} sub="bài mới mỗi ngày, 14 ngày" />
        <Tile label="Chờ chủ thương hiệu" value={n.format(owner.reduce((sum, row) => sum + row.open, 0))} sub={oldestOwner ? `lâu nhất ${ageOf(oldestOwner, now)}` : 'không ai phải chờ'} />
        <Tile label="Trượt kiểm tra · 7 ngày" value={runs ? percent(runs - passed, runs) : '—'} tone={rateTone(passed, runs)}
          spark={trend?.days.map((row) => (row.runs ? (row.runs - row.passed) / row.runs : 0))} sub={runs ? `${n.format(runs - passed)} trượt / ${n.format(runs)} lần chạy` : 'chưa có lần chạy'} />
        <Tile label="Bộ đã giao · 7 ngày" value={n.format(week.reduce((sum, row) => sum + row.delivered, 0))} spark={trend?.days.map((row) => row.delivered)} sub="mỗi ngày, 14 ngày" />
        <Tile label="Chủ thương hiệu duyệt ngay · 7 ngày" value={approvals?.approved ? percent(approvals.clean, approvals.approved) : '—'}
          sub={approvals?.approved ? `${n.format(approvals.clean)}/${n.format(approvals.approved)} bộ không cần sửa` : 'chưa có bộ nào được duyệt'} />
      </div>
    </section>
    <section className="brain-section">
      <div className="ops-head">
        <h2>Cần xử lý <span className="mono text-muted">{n.format(todos.length)}</span></h2>
        <Button onClick={() => setPausing(true)}>Tạm dừng…</Button>
      </div>
      {todos.length
        ? <ol className="ops-todos">{todos.map((todo) => <TodoRow key={todo.id} todo={todo} now={now} open={() => setPanel({ todo })} goKnowledge={goKnowledge} />)}</ol>
        : <p className="ops-empty">Không có gì cần xử lý.</p>}
      {live.alerts.some((alert) => alert.state === 'acknowledged') && <p className="mt-2 text-sm text-muted">
        {n.format(live.alerts.filter((alert) => alert.state === 'acknowledged').length)} cảnh báo đã nhận, chờ hết lỗi.</p>}
    </section>
    <section className="brain-section">
      <h2>Ngay lúc này</h2>
      <p className="ops-now">{nowSteps.map((step) => {
        const row = live.nodes.find((item) => item.step === step);
        const tone = row?.alerts.critical ? 'critical' : row?.alerts.warning ? 'warning' : 'ok';
        return <button key={step} type="button" data-tone={tone} data-gate={gates.has(step) || undefined} onClick={() => setPanel({ step })}>
          {pipelineStepLabels[step]} <strong>{n.format(row?.open ?? 0)}</strong>
        </button>;
      })}</p>
    </section>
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
    <ErrorText error={resume.error} />
    <Button pending={resume.isPending} onClick={() => resume.mutate({ path: `/admin/pauses/${pause.id}/resume` })}>Chạy lại</Button>
  </div>;
}

type PauseScope = 'all' | 'step' | 'brand';
const pauseScopes: { id: PauseScope; label: string }[] = [{ id: 'all', label: 'Cả hệ thống' }, { id: 'step', label: 'Một bước' }, { id: 'brand', label: 'Một thương hiệu' }];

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
    {scope === 'brand' && <Field label="Thương hiệu">{(props) => <select {...props} className="control" value={brand} onChange={(event) => setBrand(event.currentTarget.value)}>
      {brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select>}</Field>}
    <Field label="Lý do">{(props) => <input {...props} className="control" value={reason} maxLength={300} onChange={(event) => setReason(event.currentTarget.value)} />}</Field>
    <p className="text-sm text-muted">Bài đang ở bước bị dừng giữ nguyên, không trừ credit; chạy lại thì đi tiếp ngay.</p>
    <div><Button type="submit" variant="primary" pending={pause.isPending} disabled={!reason.trim() || (scope === 'brand' && !brand)}>Tạm dừng</Button></div>
    <ErrorText error={pause.error} />
  </form>;
}

/* ── The page ─────────────────────────────────────────────────────────────────────────────────── */

type Mode = 'agents' | 'knowledge' | 'ops' | 'models' | 'costs' | 'chat';
const modes: { id: Mode; label: string }[] = [
  { id: 'agents', label: 'Đội agent' }, { id: 'knowledge', label: 'Kiến thức' }, { id: 'ops', label: 'Vận hành' }, { id: 'models', label: 'Mô hình' }, { id: 'costs', label: 'Chi phí' }, { id: 'chat', label: 'Trò chuyện' },
];
// Links from before the three tabs keep working.
const oldModes: Record<string, Mode> = { live: 'ops', design: 'agents', overview: 'ops' };

/** One question per tab: how the brain works, what it knows, whether anything needs someone now, which model does what, and what it costs. */
export function Brain() {
  const [mode, setMode] = useState<Mode>('agents');
  const isAdmin = useSession().data?.user.role === 'admin';
  const [brand, setBrand] = useState('');
  const [loadedLocation, setLoadedLocation] = useState(false);
  const [selected, setSelected] = useState<PipelineStep | null>(null);
  const [panel, setPanel] = useState<{ sample: PipelineStep } | { runId: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = useApi(`/admin/brain/live${brand ? `?brand=${brand}` : ''}`, brainLiveSchema);
  const all = useApi('/admin/brain/live', brainLiveSchema);
  const design = useApi(`/admin/brain/design${brand ? `?brand=${brand}` : ''}`, brainDesignSchema);
  const trend = useApi(`/admin/brain/trend${brand ? `?brand=${brand}` : ''}`, brainTrendSchema, mode === 'ops');
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get('mode') ?? '';
    if (modes.some((item) => item.id === asked)) setMode(asked as Mode);
    else if (oldModes[asked]) setMode(oldModes[asked]);
    setBrand(params.get('brand') ?? '');
    setLoadedLocation(true);
  }, []);
  useEffect(() => {
    if (!loadedLocation) return;
    const params = new URLSearchParams();
    if (mode !== 'agents') params.set('mode', mode);
    if (brand) params.set('brand', brand);
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [mode, brand, loadedLocation]);
  useEffect(() => {
    // Thirty seconds is fresh enough for steps that take minutes to days.
    const timer = setInterval(() => { setNow(Date.now()); void live.refetch(); }, 30_000);
    return () => clearInterval(timer);
  }, [live]);
  const status = live.data ? worst(todosOf(live.data, now), live.data.pauses.length > 0) : null;
  return <>
    <PageHeader title="Bộ não" action={<div className="brain-head">
      {status && <button type="button" className="brain-status" onClick={() => setMode('ops')}><Dot tone={status}>{statusLabels[status]}</Dot></button>}
      <label className="brain-scope">
        <span className="sr-only">Thương hiệu</span>
        <select className="control" value={brand} onChange={(event) => setBrand(event.currentTarget.value)}>
          <option value="">Tất cả thương hiệu</option>
          {all.data?.brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
    </div>} />
    {live.data?.pauses.map((pause) => <PauseBand key={pause.id} pause={pause} />)}
    <TabStrip label="Bộ não" value={mode} onChange={setMode} items={modes.filter((item) => item.id !== 'chat' || isAdmin)} />
    {mode === 'agents' && <Load loading={design.isLoading} error={design.error} retry={() => void design.refetch()}>
      {design.data && <>
        <Agents design={design.data} live={live.data} selected={selected} choose={(step) => setSelected(selected === step ? null : step)} />
        {selected && <StepDetail step={selected} design={design.data} live={live.data} now={now}
          sample={() => setPanel({ sample: selected })} view={(runId) => setPanel({ runId })} />}
      </>}
    </Load>}
    {mode === 'knowledge' && <Knowledge brand={brand} />}
    {mode === 'models' && <Models brands={all.data?.brands ?? []} />}
    {mode === 'costs' && <Costs brand={brand} />}
    {mode === 'chat' && isAdmin && <ChatObservations key={brand} brand={brand} />}
    {mode === 'ops' && <Load loading={live.isLoading} error={live.error} retry={() => void live.refetch()}>
      {live.data && <Operations live={live.data} trend={trend.data} now={now} goKnowledge={() => setMode('knowledge')} />}
    </Load>}
    <Modal side open={panel !== null} setOpen={(value) => { if (!value) setPanel(null); }}
      title={panel && 'sample' in panel ? `${pipelineStepLabels[panel.sample]} · một bài thật` : 'Chi tiết bài'}>
      {panel && 'sample' in panel && <Sample step={panel.sample} brand={brand} />}
      {panel && 'runId' in panel && <RunDetail key={panel.runId} runId={panel.runId} />}
    </Modal>
  </>;
}

