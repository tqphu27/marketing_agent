'use client';

import {
  brainDesignSchema, brainLiveSchema, brainOverviewSchema, pipelineBlueprint, jobCheckRuleLabels, jobRunKindLabels, jobRunStateLabels, knowledgeLevelLabels, knowledgeLevels,
  pipelineActorLabels, pipelineStepLabels, pipelineWaitLabels, pipelineWaitSchema,
  type BlueprintBranch, type BlueprintStep, type BrainDesign, type BrainLive, type BrainLiveItem, type BrainLiveNode, type BrainOverview, type JobRunState, type PipelineAlert, type PipelineStep,
} from '@campaign/shared';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Load, Modal, PageHeader, TabStrip } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';
import { RunDetail, span } from './runs';

const n = new Intl.NumberFormat('vi-VN');
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');

type Build = 'live' | 'partial';
const buildLabels: Record<Build, string> = { live: 'Đang chạy', partial: 'Một phần' };

function Stage({ index, title, build, href, linkLabel, lead, children, missing }: {
  index: number; title: string; build: Build; href?: string; linkLabel?: string; lead: ReactNode; children?: ReactNode; missing?: string[];
}) {
  return <li className="brain-stage" data-build={build}>
    <header>
      <span className="brain-index" aria-hidden>{index}</span>
      <h2>{title}</h2>
      <span className="brain-build">{buildLabels[build]}</span>
    </header>
    <div className="brain-lead">{lead}</div>
    {children && <dl className="brain-rows">{children}</dl>}
    {missing?.length ? <ul className="brain-missing" aria-label="Chưa có">{missing.map((item) => <li key={item}>{item}</li>)}</ul> : null}
    {href && <Link className="inline-link brain-link" href={href}>{linkLabel}</Link>}
  </li>;
}

const Row = ({ label, value }: { label: string; value: ReactNode }) => <div><dt>{label}</dt><dd>{value}</dd></div>;

const shownStates: JobRunState[] = ['committed', 'waiting_user', 'needs_review', 'waiting_credit', 'queued', 'cancelled_no_charge'];
function jobLine(states: BrainOverview['jobs'][number]['states']) {
  const parts = shownStates.filter((state) => states[state]).map((state) => `${jobRunStateLabels[state]} ${n.format(states[state] ?? 0)}`);
  return parts.length ? parts.join(' · ') : 'Chưa có lần chạy';
}

function Flow({ data }: { data: BrainOverview }) {
  const knowledgeTotal = knowledgeLevels.reduce((sum, level) => sum + data.knowledge.published[level], 0);
  const runs = data.jobs.reduce((sum, job) => sum + job.total, 0);
  const failed = data.checks.failed.reduce((sum, row) => sum + row.count, 0);
  return <ol className="brain-flow">
    <Stage index={1} title="Kiến thức" build="live" href="/admin/knowledge" linkLabel="Mở kho kiến thức"
      lead={<><strong>{n.format(knowledgeTotal)}</strong> mục đang dùng · {n.format(data.knowledge.drafts)} bản nháp chờ phát hành</>}>
      {knowledgeLevels.map((level) => <Row key={level} label={knowledgeLevelLabels[level]} value={n.format(data.knowledge.published[level])} />)}
      <Row label="Được job đọc" value={`${n.format(data.knowledge.readByJobs)} mục`} />
    </Stage>
    <Stage index={2} title="Dữ kiện của quán" build="live" href="/admin/brands" linkLabel="Xem thương hiệu"
      lead={<>Giá, địa chỉ và câu chuyện lấy từ hồ sơ quán, không để máy tự viết.</>}>
      <Row label="Quán" value={n.format(data.facts.brands)} />
      <Row label="Món có giá" value={n.format(data.facts.menuItems)} />
      <Row label="Chi nhánh" value={n.format(data.facts.branches)} />
      <Row label="Câu chuyện đã xác nhận" value={n.format(data.facts.materials)} />
    </Stage>
    <Stage index={3} title="Các bước làm bài" build="live" href="/admin/runs" linkLabel="Xem từng lần chạy"
      lead={<><strong>{n.format(runs)}</strong> lần chạy trong 30 ngày</>}>
      {data.jobs.map((job) => <Row key={job.kind} label={jobRunKindLabels[job.kind]} value={jobLine(job.states)} />)}
    </Stage>
    <Stage index={4} title="Kiểm tra đầu ra" build="partial" href="/admin/runs" linkLabel="Xem bước cần kiểm tra"
      lead={<><strong>{percent(data.checks.passed, data.checks.attempts)}</strong> lần kiểm tra đạt · {n.format(failed)} lần trượt</>}
      missing={['Chấm giọng văn bằng mô hình thứ hai', 'Bộ bài mẫu để thử trước khi phát hành']}>
      <Row label="Cấu trúc, luật cứng, so khớp dữ kiện" value="Chạy cho mọi bước" />
      {data.checks.failed.map((row) => <Row key={row.rule} label={`Trượt: ${jobCheckRuleLabels[row.rule] ?? row.rule}`} value={n.format(row.count)} />)}
      <Row label="Thiếu chất liệu, hỏi chủ quán" value={n.format(data.checks.needsInput)} />
    </Stage>
    <Stage index={5} title="Duyệt và trừ credit" build="live"
      lead={<>Chủ quán duyệt kế hoạch; credit chỉ trừ khi đủ bộ nội dung đã qua kiểm tra.</>}>
      <Row label="Kế hoạch chờ duyệt" value={n.format(data.approval.plansWaiting)} />
      <Row label="Thẻ chờ chủ quán" value={n.format(data.approval.cardsPending)} />
      <Row label="Chờ nạp credit" value={n.format(data.approval.waitingCredit)} />
      <Row label="Đã trừ (30 ngày)" value={`${n.format(data.approval.charged)} bộ · ${n.format(data.approval.chargedCredits)} credit`} />
    </Stage>
    <Stage index={6} title="Nội dung" build="live" lead={<><strong>{n.format(data.output.review + data.output.approved + data.output.posted)}</strong> bộ nội dung</>}>
      <Row label="Chờ chủ quán duyệt" value={n.format(data.output.review)} />
      <Row label="Đã duyệt" value={n.format(data.output.approved)} />
      <Row label="Đã đăng" value={n.format(data.output.posted)} />
    </Stage>
    <Stage index={7} title="Số liệu sau đăng" build="partial" missing={['Lấy số tự động từ TikTok, Facebook']}
      lead={<><strong>{n.format(data.metrics.posts)}</strong> bài có số liệu</>}>
      <Row label="Lần ghi số (24h, 72h, 7 ngày)" value={n.format(data.metrics.snapshots)} />
    </Stage>
    <Stage index={8} title="Bài học" build="partial" missing={['Đề xuất bài học thành kiến thức để duyệt']}
      lead={<><strong>{n.format(data.lessons.active)}</strong> bài học còn hiệu lực</>}>
      <Row label="Quay lại bước 1" value="Nhân viên đưa vào kho bằng tay" />
    </Stage>
  </ol>;
}

const minute = 60_000;
const ageOf = (at: string, now: number) => span(Math.max(0, now - new Date(at).getTime()));
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

type Tone = 'ok' | 'warning' | 'critical';
const toneLabels: Record<Tone, string> = { ok: 'Bình thường', warning: 'Cần theo dõi', critical: 'Cần xử lý ngay' };

function Signal({ tone, label }: { tone: Tone; label?: string }) {
  return <span className="brain-signal" data-tone={tone}><span className="status-dot" aria-hidden />{label ?? toneLabels[tone]}</span>;
}

function Tile({ title, tone, value, note }: { title: string; tone: Tone; value: ReactNode; note: ReactNode }) {
  return <li className="brain-tile" data-tone={tone}>
    <h2>{title}</h2>
    <p className="brain-tile-value">{tone !== 'ok' && <Signal tone={tone} label="" />}{value}</p>
    <p className="brain-tile-note">{note}</p>
  </li>;
}

/** Four answers in five seconds: is anything broken, is the line moving, is the money right, can the alarms be trusted. */
function Health({ live, now }: { live: BrainLive; now: number }) {
  const { queue, sweep, money } = live.health;
  const critical = live.alerts.filter((alert) => alert.severity === 'critical' && alert.state === 'open').length;
  const stalled = queue.oldestReadyAt !== null && now - new Date(queue.oldestReadyAt).getTime() > 15 * minute;
  const swept = sweep.lastRunAt ? `Kiểm tra lúc ${clock.format(new Date(sweep.lastRunAt))}` : 'Chưa kiểm tra lần nào';
  return <ul className="brain-health" aria-label="Sức khoẻ hệ thống">
    <Tile title="Cảnh báo cần xử lý ngay" tone={critical ? 'critical' : 'ok'} value={critical ? `${n.format(critical)} cảnh báo` : 'Không có'}
      note={critical ? 'Xem danh sách bên dưới' : 'Không có lỗi về tiền, hàng đợi hay hạn chờ'} />
    <Tile title="Hàng đợi làm nội dung" tone={stalled ? 'critical' : 'ok'}
      value={queue.ready ? `${n.format(queue.ready)} việc chờ` : 'Không có việc chờ'}
      note={<>{n.format(queue.active)} đang chạy{queue.oldestReadyAt ? ` · việc chờ lâu nhất ${ageOf(queue.oldestReadyAt, now)}` : ''}</>} />
    <Tile title="Toàn vẹn credit" tone={money.violations ? 'critical' : sweep.stale ? 'warning' : 'ok'}
      value={money.violations ? `${n.format(money.violations)} sai lệch` : 'Không có sai lệch'} note={swept} />
    <Tile title="Bộ quét cảnh báo" tone={sweep.stale ? 'critical' : 'ok'}
      value={sweep.stale ? 'Không chạy' : 'Đang chạy'}
      note={sweep.stale ? `${swept}. Khi bộ quét dừng, các cảnh báo không còn đáng tin.` : `${swept} · quét mỗi phút`} />
  </ul>;
}

const toneOf = (node: BrainLiveNode): Tone => (node.alerts.critical ? 'critical' : node.alerts.warning ? 'warning' : 'ok');
const gates = new Set<PipelineStep>(['plan_approval', 'bundle_approval']);

function Node({ node, now, open }: { node: BrainLiveNode; now: number; open: (step: PipelineStep) => void }) {
  const tone = toneOf(node);
  const waits = pipelineWaitSchema.options.filter((wait) => node.byWait[wait]);
  return <li className="brain-node" data-gate={gates.has(node.step) || undefined} data-tone={tone}>
    <button type="button" onClick={() => open(node.step)} aria-label={`Xem các bài ở bước ${pipelineStepLabels[node.step]}`}>
      <span className="brain-node-title">{pipelineStepLabels[node.step]}</span>
      <span className="brain-node-count">{n.format(node.open)}<small> bài</small></span>
      {waits.length
        ? <span className="brain-node-waits">{waits.map((wait) => <span key={wait}>{pipelineWaitLabels[wait]} {n.format(node.byWait[wait])}</span>)}</span>
        : <span className="brain-node-waits text-muted">Không có bài</span>}
      {node.oldestAt && <span className="brain-node-age">Lâu nhất {ageOf(node.oldestAt, now)}</span>}
      {tone !== 'ok' && <Signal tone={tone} label={`${n.format(node.alerts.critical + node.alerts.warning)} cảnh báo`} />}
    </button>
  </li>;
}

/** The fixed pipeline, left to right, with the open work counted at each step. Caption and edit spec run side by side. */
function FlowMap({ live, now, open }: { live: BrainLive; now: number; open: (step: PipelineStep) => void }) {
  const node = (step: PipelineStep) => live.nodes.find((row) => row.step === step);
  const one = (step: PipelineStep) => {
    const value = node(step);
    return value ? <Node key={step} node={value} now={now} open={open} /> : null;
  };
  const caption = node('caption_write');
  const edit = node('edit_spec_write');
  return <ol className="brain-map" aria-label="Sơ đồ quy trình đang chạy">
    {one('plan_draft')}
    {one('plan_approval')}
    {one('script_write')}
    <li className="brain-lanes"><ol>
      {caption && <Node node={caption} now={now} open={open} />}
      {edit && <Node node={edit} now={now} open={open} />}
    </ol></li>
    {one('bundle')}
    {one('bundle_approval')}
    <li className="brain-node brain-end">
      <div>
        <span className="brain-node-title">Kết quả 30 ngày</span>
        <span className="brain-node-waits">
          <span>Đã giao {n.format(live.done.delivered)} bộ</span>
          <span>Chủ quán duyệt {n.format(live.done.approved)}</span>
          <span>Dừng, không trừ credit {n.format(live.done.cancelled)}</span>
        </span>
      </div>
    </li>
  </ol>;
}

function AlertRow({ alert, now, view }: { alert: PipelineAlert; now: number; view: (runId: string) => void }) {
  const acknowledge = useApiAction();
  const where = [alert.brandName, alert.topic, alert.step ? pipelineStepLabels[alert.step] : null].filter(Boolean).join(' · ');
  return <li className="brain-alert" data-tone={alert.severity} data-state={alert.state}>
    <div className="brain-alert-head">
      <Signal tone={alert.severity} />
      <span className="text-sm text-muted">từ {ageOf(alert.firstSeenAt, now)} trước</span>
    </div>
    <p className="brain-alert-title">{alert.title}{alert.detail ? <span className="text-muted"> · {alert.detail}</span> : null}</p>
    {where && <p className="text-sm text-muted">{where}</p>}
    <p className="text-sm">Cách xử lý: {alert.action}</p>
    <div className="brain-alert-actions">
      {alert.jobRunId && <button type="button" className="inline-link" onClick={() => view(alert.jobRunId ?? '')}>Xem bài</button>}
      {alert.state === 'open'
        ? <Button variant="ghost" pending={acknowledge.isPending} onClick={() => acknowledge.mutate({ path: `/admin/alerts/${alert.id}/acknowledge` })}>Đã nhận</Button>
        : <span className="text-sm text-muted">Đã nhận{alert.acknowledgedByName ? ` bởi ${alert.acknowledgedByName}` : ''}, chờ hết lỗi</span>}
    </div>
    {acknowledge.error && <p className="text-sm text-danger" role="alert">{acknowledge.error.message}</p>}
  </li>;
}

/** Oldest open work anywhere on the map: what has been stuck longest, and on whom. */
function Oldest({ live, now, view }: { live: BrainLive; now: number; view: (runId: string) => void }) {
  const items = live.nodes.flatMap((node) => node.items.map((item) => ({ ...item, step: node.step })))
    .sort((a, b) => a.enteredAt.localeCompare(b.enteredAt)).slice(0, 8);
  if (!items.length) return <p className="text-muted">Không có bài nào đang mở.</p>;
  return <ol className="brain-oldest">{items.map((item) => <li key={`${item.step}-${item.jobRunId ?? item.ideaId}`} data-tone={item.alert ?? undefined}>
    <button type="button" onClick={() => item.jobRunId && view(item.jobRunId)} disabled={!item.jobRunId}>
      <span className="brain-oldest-age">{ageOf(item.enteredAt, now)}</span>
      <span><strong>{item.topic}</strong><span className="text-sm text-muted"> · {item.brandName}</span></span>
      <span className="text-sm text-muted">{pipelineStepLabels[item.step]} · {item.label}{item.dueAt ? ` · hạn ${dateTime(item.dueAt)}` : ''}</span>
    </button>
  </li>)}</ol>;
}

function NodeItems({ items, now, view }: { items: BrainLiveItem[]; now: number; view: (runId: string) => void }) {
  if (!items.length) return <p className="text-muted">Không có bài nào ở bước này.</p>;
  return <ol className="brain-oldest">{items.map((item) => <li key={item.jobRunId ?? item.ideaId} data-tone={item.alert ?? undefined}>
    <button type="button" onClick={() => item.jobRunId && view(item.jobRunId)} disabled={!item.jobRunId}>
      <span className="brain-oldest-age">{ageOf(item.enteredAt, now)}</span>
      <span><strong>{item.topic}</strong><span className="text-sm text-muted"> · {item.brandName}</span></span>
      <span className="text-sm text-muted">{item.label} · {pipelineWaitLabels[item.wait]}{item.dueAt ? ` · hạn ${dateTime(item.dueAt)}` : ''}</span>
    </button>
  </li>)}</ol>;
}

type Panel = { step: PipelineStep; runId?: undefined } | { runId: string; step?: PipelineStep } | null;

function Live({ brand }: { brand: string }) {
  const live = useApi(`/admin/brain/live${brand ? `?brand=${brand}` : ''}`, brainLiveSchema);
  const [panel, setPanel] = useState<Panel>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // A control room refreshes itself; thirty seconds is fresh enough for steps that take minutes to days.
    const timer = setInterval(() => { setNow(Date.now()); void live.refetch(); }, 30_000);
    return () => clearInterval(timer);
  }, [live]);
  const data = live.data;
  const node = panel?.step ? data?.nodes.find((row) => row.step === panel.step) : undefined;
  const view = (runId: string) => setPanel((current) => ({ runId, step: current?.step }));
  return <Load loading={live.isLoading} error={live.error} retry={() => void live.refetch()}>
    {data && <>
      <Health live={data} now={now} />
      <section className="brain-section">
        <h2>Quy trình đang chạy</h2>
        <p className="text-sm text-muted">Mỗi ô là một bước. Số lớn là số bài đang nằm ở bước đó, chia theo đang chờ ai. Ô chỉ đổi màu khi có cảnh báo. Bấm vào ô để xem từng bài.</p>
        <FlowMap live={data} now={now} open={(step) => setPanel({ step })} />
      </section>
      <div className="brain-columns">
        <section className="brain-section">
          <h2>Cảnh báo <span className="mono text-muted">{data.alerts.length}</span></h2>
          {data.alerts.length
            ? <ol className="brain-alerts">{data.alerts.map((alert) => <AlertRow key={alert.id} alert={alert} now={now} view={view} />)}</ol>
            : <p className="text-muted">Không có cảnh báo. Mọi bước đang trong ngưỡng.</p>}
        </section>
        <section className="brain-section">
          <h2>Chờ lâu nhất lúc này</h2>
          <Oldest live={data} now={now} view={view} />
        </section>
      </div>
      <p className="mt-4 text-sm text-muted">Cập nhật lúc {clock.format(new Date(data.at))}, tự làm mới mỗi 30 giây.</p>
    </>}
    <Modal side open={panel !== null} setOpen={(value) => { if (!value) setPanel(null); }}
      title={panel?.runId ? 'Chi tiết bước' : panel?.step ? pipelineStepLabels[panel.step] : ''}>
      {panel?.runId
        ? <>
          {panel.step && <button type="button" className="inline-link mb-3" onClick={() => setPanel({ step: panel.step as PipelineStep })}>← Quay lại danh sách</button>}
          <RunDetail key={panel.runId} runId={panel.runId} />
        </>
        : node && <NodeItems items={node.items} now={now} view={view} />}
    </Modal>
  </Load>;
}

type Mode = 'live' | 'design' | 'overview';
const modes: { id: Mode; label: string }[] = [
  { id: 'live', label: 'Đang chạy' }, { id: 'design', label: 'Thiết kế' }, { id: 'overview', label: 'Tổng quan 30 ngày' },
];
const modeIds = new Set<string>(modes.map((item) => item.id));

/** The control room: the pipeline as it runs now, the alerts on it, and the 30-day view of the whole loop. */
export function Brain() {
  const [mode, setMode] = useState<Mode>('live');
  const [brand, setBrand] = useState('');
  const brands = useApi('/admin/brain/live', brainLiveSchema);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get('mode');
    if (asked && modeIds.has(asked)) setMode(asked as Mode);
    setBrand(params.get('brand') ?? '');
  }, []);
  useEffect(() => {
    const params = new URLSearchParams();
    if (mode !== 'live') params.set('mode', mode);
    if (brand) params.set('brand', brand);
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [mode, brand]);
  return <>
    <PageHeader title="Bộ não" description="Quy trình làm nội dung đang chạy thế nào, tắc ở đâu và có gì nguy hiểm."
      action={mode !== 'overview' ? <label className="brain-scope">
        <span className="sr-only">Phạm vi</span>
        <select className="control" value={brand} onChange={(event) => setBrand(event.currentTarget.value)}>
          <option value="">Tất cả quán</option>
          {brands.data?.brands.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label> : undefined} />
    <TabStrip label="Chế độ xem" value={mode} onChange={setMode} items={modes} />
    {mode === 'live' ? <Live brand={brand} /> : mode === 'design' ? <Design brand={brand} /> : <Overview />}
  </>;
}

const readSources: Record<BlueprintStep['reads'][number]['source'], string> = {
  knowledge: 'Kho kiến thức', facts: 'Hồ sơ quán', owner: 'Chủ quán', previous: 'Bước trước',
};
const outcomeLabels: Record<BlueprintBranch['outcome'], string> = { next: 'Đi tiếp', wait: 'Chờ', review: 'Chờ nhân viên', stop: 'Dừng', retry: 'Chạy lại' };

function branchCount(branch: BlueprintBranch, stats: BrainDesign['steps'][number] | undefined) {
  if (!stats) return 0;
  if (branch.moves.length) return branch.moves.reduce((sum, [from, to]) => sum + stats.moves.filter((row) => row.from === from && row.to === to).reduce((total, row) => total + row.count, 0), 0);
  return stats.events.filter((row) => row.event === branch.event).reduce((sum, row) => sum + row.count, 0);
}

function DesignNode({ blueprint, stats, selected, choose }: {
  blueprint: BlueprintStep; stats?: BrainDesign['steps'][number]; selected: boolean; choose: (step: PipelineStep) => void;
}) {
  const built = blueprint.checks.filter((check) => check.built).length;
  return <li className="brain-node" data-gate={blueprint.type === 'gate' || undefined} data-selected={selected || undefined}>
    <button type="button" aria-pressed={selected} onClick={() => choose(blueprint.step)}>
      <span className="brain-node-title">{pipelineStepLabels[blueprint.step]}</span>
      <span className="brain-node-waits">
        <span>{blueprint.type === 'gate' ? 'Cổng chủ quán' : `${n.format(built)} lớp kiểm tra`}</span>
        <span>{n.format(blueprint.branches.length)} nhánh</span>
        {blueprint.type === 'job' && stats && <span className="text-muted">{n.format(stats.runs)} lần chạy · {percent(stats.passed, stats.runs)} đạt</span>}
      </span>
    </button>
  </li>;
}

function Spec({ blueprint, stats, design }: { blueprint: BlueprintStep; stats?: BrainDesign['steps'][number]; design: BrainDesign }) {
  const deadline = (branch: BlueprintBranch) => branch.deadline === 'story'
    ? `hạn ${span(design.deadlines.storyHours * 3_600_000)}` : branch.deadline === 'card' ? `hạn ${span(design.deadlines.cardHours * 3_600_000)}` : null;
  const counted = new Set<string>();
  let knowledgeIndex = 0;
  return <article className="brain-spec">
    <header>
      <h3>{pipelineStepLabels[blueprint.step]} <span className="text-sm text-muted">· {blueprint.type === 'gate' ? 'Cổng chủ quán' : 'Bước hệ thống làm'}</span></h3>
      <p>{blueprint.purpose}</p>
    </header>
    <div className="brain-spec-col">
    <section>
      <h4>Đọc gì</h4>
      <ul className="brain-spec-list">{blueprint.reads.map((read) => {
        const knowledge = read.source === 'knowledge' ? stats?.knowledge[knowledgeIndex++] : undefined;
        return <li key={read.label}>
          <span>{read.label}</span> <span className="text-sm text-muted">· {readSources[read.source]}</span>
          {read.source === 'knowledge' && (knowledge?.items.length
            ? <span className="brain-spec-refs">{knowledge.items.map((item) => <a key={item.id} className="inline-link" href={`/admin/knowledge?open=${item.id}`}>{item.title} · {knowledgeLevelLabels[item.level]} v{item.version}</a>)}</span>
            : <span className="brain-spec-refs text-danger">Chưa có mục đang dùng</span>)}
        </li>;
      })}</ul>
    </section>
    <section>
      <h4>Làm ra</h4>
      <p>{blueprint.makes}</p>
    </section>
    <section>
      <h4>Ai can thiệp</h4>
      <p>{blueprint.people}</p>
      {blueprint.gaps.length > 0 && <ul className="brain-missing mt-2" aria-label="Chưa có">{blueprint.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
    </section>
    </div>
    <div className="brain-spec-col">
    {blueprint.checks.length > 0 ? <section>
      <h4>Kiểm tra theo thứ tự</h4>
      <ol className="brain-spec-checks">{blueprint.checks.map((check) => {
        const fails = stats?.checks.filter((row) => row.rule === check.rule).reduce((sum, row) => sum + row.count, 0) ?? 0;
        const first = !counted.has(check.rule);
        counted.add(check.rule);
        return <li key={`${check.rule}-${check.label}`} data-built={check.built || undefined}>
          <strong>{check.label}</strong>{!check.built && <span className="text-sm text-muted"> · Chưa có</span>}
          <p className="text-sm text-muted">{check.what}</p>
          {check.built && first && blueprint.type === 'job' && <p className="text-sm">{fails ? `Dừng ở đây ${n.format(fails)} lần trong 30 ngày` : 'Chưa dừng bài nào trong 30 ngày'}</p>}
        </li>;
      })}</ol>
      {stats?.checks.some((row) => row.outcome === 'error') && <p className="mt-2 text-sm">Lỗi hệ thống: {n.format(stats.checks.filter((row) => row.outcome === 'error').reduce((sum, row) => sum + row.count, 0))} lần trong 30 ngày</p>}
    </section> : <section>
      <h4>Kiểm tra</h4>
      <p className="text-muted">Không có kiểm tra tự động. Chủ quán quyết định ở bước này.</p>
    </section>}
    </div>
    <section className="brain-spec-wide">
      <h4>Rẽ nhánh</h4>
      <table className="brain-spec-branches">
        <thead><tr><th>Khi</th><th>Thì</th><th>Ai</th><th className="text-right whitespace-nowrap">30 ngày</th></tr></thead>
        <tbody>{blueprint.branches.map((branch) => <tr key={branch.when} data-outcome={branch.outcome}>
          <td>{branch.when}</td>
          <td>{branch.then}{deadline(branch) ? <span className="text-muted"> · {deadline(branch)}</span> : null} <span className="text-sm text-muted">({outcomeLabels[branch.outcome]})</span></td>
          <td className="whitespace-nowrap">{pipelineActorLabels[branch.by]}</td>
          <td className="text-right mono">{n.format(branchCount(branch, stats))}</td>
        </tr>)}</tbody>
      </table>
    </section>
  </article>;
}

/** The pipeline as designed: the same steps as the live map, each opened to what it reads, checks and decides. */
function Design({ brand }: { brand: string }) {
  const design = useApi(`/admin/brain/design${brand ? `?brand=${brand}` : ''}`, brainDesignSchema);
  const [step, choose] = useState<PipelineStep>('script_write');
  const statsOf = (value: PipelineStep) => design.data?.steps.find((row) => row.step === value);
  const blueprint = pipelineBlueprint.find((row) => row.step === step) ?? pipelineBlueprint[0];
  const node = (value: PipelineStep) => {
    const item = pipelineBlueprint.find((row) => row.step === value);
    return item ? <DesignNode key={value} blueprint={item} stats={statsOf(value)} selected={value === step} choose={choose} /> : null;
  };
  return <Load loading={design.isLoading} error={design.error} retry={() => void design.refetch()}>
    {design.data && <>
      <section className="brain-section">
        <h2>Quy trình chuẩn</h2>
        <p className="text-sm text-muted">
          Mỗi bài đi qua đúng các bước này theo thứ tự. Chọn một bước để xem nó đọc gì, kiểm tra gì và rẽ nhánh khi nào.
          {design.data.brandName ? ` Kiến thức hiển thị là bản quán ${design.data.brandName} đang dùng.` : ' Chọn một quán để xem đúng phiên bản kiến thức quán đó đang dùng.'}
        </p>
        <ol className="brain-map" aria-label="Sơ đồ quy trình chuẩn">
          {node('plan_draft')}{node('plan_approval')}{node('script_write')}
          <li className="brain-lanes"><ol>{node('caption_write')}{node('edit_spec_write')}</ol></li>
          {node('bundle')}{node('bundle_approval')}
          <li className="brain-node brain-end"><div><span className="brain-node-title">Kết thúc</span><span className="brain-node-waits"><span>Bộ nội dung đã duyệt</span><span>hoặc dừng, không trừ credit</span></span></div></li>
        </ol>
      </section>
      <Spec blueprint={blueprint} stats={statsOf(blueprint.step)} design={design.data} />
      <p className="mt-4 text-sm text-muted">Số liệu tính từ {dateTime(design.data.since)}. Bản thiết kế này được kiểm bằng test: đổi quy trình trong code mà không cập nhật ở đây thì test báo lỗi.</p>
    </>}
  </Load>;
}

function Overview() {
  const overview = useApi('/admin/brain', brainOverviewSchema);
  return <Load loading={overview.isLoading} error={overview.error} retry={() => void overview.refetch()}>
    {overview.data && <>
      <p className="mb-4 text-sm text-muted">Toàn bộ vòng làm nội dung, từ kiến thức tới bài học, trong 30 ngày gần nhất.</p>
      <Flow data={overview.data} />
      <p className="mt-4 text-sm text-muted">Tính từ {dateTime(overview.data.since)}. «Một phần» là bước đã chạy nhưng còn thiếu phần ghi bên dưới.</p>
    </>}
  </Load>;
}
