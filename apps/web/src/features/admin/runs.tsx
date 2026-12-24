'use client';

import {
  itemKindLabels, jobAttemptOutcomeLabels, jobCheckRuleLabels, jobCheckStatusLabels, knowledgeLevelLabels, jobQueueSchema, jobRunDetailSchema, jobRunKindLabels,
  jobRunStateLabels, pipelineActorLabels, pipelineEventLabels, pipelineStepLabels, pipelineTimelineSchema, type PipelineTimelineEntry, videoCaptionSchema, videoEditSpecSchema, videoPipelinesSchema, videoPlanSchema, videoScriptSchema,
  type ItemKind, type JobQueueFilter, type JobRunDetail, type JobRunKind, type JobRunState, type JobRunSummary, type VideoPipeline,
  beatLabel, postFormatName,
} from '@campaign/shared';
import { useState } from 'react';
import { Button, Empty, Load, Modal, PageHeader, TabStrip, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

const credits = new Intl.NumberFormat('vi-VN');
const vnd = new Intl.NumberFormat('vi-VN');

/** "còn 6 ngày" / "quá hạn": how long a waiting step can still wait. */
function remaining(at: string | null) {
  if (!at) return null;
  const hours = Math.round((new Date(at).getTime() - Date.now()) / 3_600_000);
  if (hours <= 0) return 'đã quá hạn';
  return hours < 48 ? `còn ${hours} giờ` : `còn ${Math.round(hours / 24)} ngày`;
}

/** "4 phút", "2 giờ", "3 ngày": how long something took or has been waiting. */
export function span(ms: number) {
  if (ms < 1000) return 'dưới 1 giây';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} giây`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} giờ` : `${Math.round(hours / 24)} ngày`;
}

const ageOf = (at: string) => span(Date.now() - new Date(at).getTime());

export function RunState({ state }: { state: JobRunState }) {
  return <span className="status-badge" data-run={state}><span className="status-dot" aria-hidden />{jobRunStateLabels[state]}</span>;
}

/** One line on why a step is where it is: the last failed check, or how long it may still wait. */
function reasonOf(run: JobRunSummary) {
  if (run.state === 'waiting_user') return `Chờ câu chuyện thật · ${remaining(run.waitUntil) ?? ''}`;
  if (run.state === 'waiting_credit') return `Đã qua kiểm tra, chờ nạp credit · ${remaining(run.waitUntil) ?? ''}`;
  if (run.state === 'waiting_allowance') return `Gói hết hạn mức, tự làm tiếp khi có thêm · ${remaining(run.waitUntil) ?? ''}`;
  if (run.state === 'needs_review' && run.lastCheck?.status === 'failed') {
    return `${jobCheckRuleLabels[run.lastCheck.rule ?? ''] ?? 'Kiểm tra'}: ${run.lastCheck.detail ?? 'trượt'}`;
  }
  if (run.state === 'needs_review') return 'Thông tin thương hiệu đổi trong lúc làm';
  if (run.state === 'cancelled_no_charge') return 'Đã dừng, không trừ credit';
  return null;
}

type Gate = { label: string; tone: 'done' | 'waiting' | 'stopped' | 'pending'; note: string };

function approvalGate(pipeline: VideoPipeline): Gate {
  const status = pipeline.planItemStatus;
  if (status === 'cancelled') return { label: 'Chủ thương hiệu duyệt', tone: 'stopped', note: 'Đã huỷ' };
  if (status === 'review') return { label: 'Chủ thương hiệu duyệt', tone: 'waiting', note: 'Chờ chủ thương hiệu duyệt kế hoạch' };
  if (status) return { label: 'Chủ thương hiệu duyệt', tone: 'done', note: 'Đã duyệt' };
  return { label: 'Chủ thương hiệu duyệt', tone: 'pending', note: 'Chưa tới bước này' };
}

function chargeGate(pipeline: VideoPipeline, script?: JobRunSummary): Gate {
  if (pipeline.charge) return { label: 'Trừ credit', tone: 'done', note: `−${credits.format(pipeline.charge.credits)} credit · ${dateTime(pipeline.charge.createdAt)}` };
  if (script?.state === 'waiting_credit') return { label: 'Trừ credit', tone: 'waiting', note: 'Chờ nạp đủ credit' };
  if (script?.state === 'cancelled_no_charge' || pipeline.planItemStatus === 'cancelled') return { label: 'Trừ credit', tone: 'stopped', note: 'Không trừ' };
  return { label: 'Trừ credit', tone: 'pending', note: `Sẽ trừ ${credits.format(pipeline.credits)} credit khi đủ bộ nội dung` };
}

const stepKinds: JobRunKind[] = ['plan_draft', 'script_write', 'caption_write', 'edit_spec_write'];

function Pipeline({ pipeline, open }: { pipeline: VideoPipeline; open: (id: string) => void }) {
  const runOf = (kind: JobRunKind) => pipeline.runs.find((run) => run.kind === kind);
  const job = (kind: JobRunKind) => {
    const run = runOf(kind);
    if (!run) return <li key={kind} className="run-step" data-tone="pending"><span className="run-step-label">{jobRunKindLabels[kind]}</span><span className="run-step-note">Chưa tới bước này</span></li>;
    const reason = reasonOf(run);
    return <li key={kind} className="run-step" data-tone={run.state === 'committed' ? 'done' : run.state === 'cancelled_no_charge' ? 'stopped' : run.state === 'queued' ? 'running' : 'waiting'}>
      <button type="button" onClick={() => open(run.id)} aria-label={`Xem chi tiết bước ${jobRunKindLabels[kind]}`}>
        <span className="run-step-label">{jobRunKindLabels[kind]}</span>
        <RunState state={run.state} />
        {reason && <span className="run-step-note">{reason}</span>}
        {run.attempts > 1 && <span className="run-step-note">{run.attempts} lần chạy</span>}
      </button>
    </li>;
  };
  const gate = (value: Gate) => <li key={value.label} className="run-step run-gate" data-tone={value.tone}>
    <span className="run-step-label">{value.label}</span><span className="run-step-note">{value.note}</span>
  </li>;
  return <li className="run-pipeline">
    <header>
      <h3>{pipeline.topic}</h3>
      <p className="text-muted">{dateTime(pipeline.scheduledAt)} · {pipeline.personaName} · {credits.format(pipeline.credits)} credit</p>
    </header>
    <ol className="run-steps">
      {job(stepKinds[0])}
      {gate(approvalGate(pipeline))}
      {stepKinds.slice(1).map(job)}
      {gate(chargeGate(pipeline, runOf('script_write')))}
    </ol>
  </li>;
}

/** Brand page section: every video idea as its chain of steps, newest first. */
export function VideoPipelines({ brandId }: { brandId: string }) {
  const pipelines = useApi(`/admin/brands/${brandId}/video-runs`, videoPipelinesSchema);
  const [runId, setRunId] = useState<string | null>(null);
  return <section className="mt-8">
    <h2 className="mb-1">Quy trình nội dung</h2>
    <p className="mb-3 text-sm text-muted">Mỗi bài đi qua các bước dưới đây. Bấm vào một bước để xem đầu vào, kết quả kiểm tra và đầu ra.</p>
    <Load loading={pipelines.isLoading} error={pipelines.error} retry={() => void pipelines.refetch()}>
      {pipelines.data?.data.length
        ? <ol className="run-pipelines">{pipelines.data.data.map((pipeline) => <Pipeline key={pipeline.ideaId} pipeline={pipeline} open={setRunId} />)}</ol>
        : <Empty text="Thương hiệu này chưa có bài video nào đi qua quy trình." />}
    </Load>
    <RunDetailModal runId={runId} close={() => setRunId(null)} />
  </section>;
}

export function RunDetailModal({ runId, close }: { runId: string | null; close: () => void }) {
  return <Modal side open={runId !== null} setOpen={(value) => { if (!value) close(); }} title="Chi tiết bước">
    {runId && <RunDetail key={runId} runId={runId} />}
  </Modal>;
}

function Facts({ snapshot, kind }: { snapshot: unknown; kind: JobRunKind }) {
  const value = (snapshot ?? {}) as { plan?: unknown; facts?: { kind?: ItemKind; dish?: string; priceVnd?: number | null; address?: string | null }; material?: { text?: string } | null };
  const plan = videoPlanSchema.safeParse(value.plan).data;
  return <dl className="run-facts">
    {plan && <>
      <div><dt>Chủ đề</dt><dd>{plan.topic}</dd></div>
      <div><dt>Thông điệp chính</dt><dd>{plan.keyMessage}</dd></div>
      <div><dt>Người kể</dt><dd>{plan.personaName}</dd></div>
      <div><dt>Giờ đăng</dt><dd>{dateTime(plan.scheduledAt)} · TikTok</dd></div>
    </>}
    {value.facts && <>
      <div><dt>{itemKindLabels[value.facts.kind ?? 'dish']}</dt><dd>{value.facts.dish}</dd></div>
      <div><dt>Giá</dt><dd>{value.facts.priceVnd ? `${vnd.format(value.facts.priceVnd)} đồng` : '—'}</dd></div>
      <div><dt>Địa chỉ</dt><dd>{value.facts.address ?? '—'}</dd></div>
    </>}
    {kind === 'script_write' && <div><dt>Câu chuyện đã xác nhận</dt><dd>{value.material?.text ?? <span className="text-muted">Chưa có</span>}</dd></div>}
  </dl>;
}

function Output({ kind, output }: { kind: JobRunKind; output: unknown }) {
  if (kind === 'script_write') {
    const script = videoScriptSchema.safeParse(output).data;
    if (script) return <>{script.format && <p className="text-muted">Kiểu bài: {postFormatName(script.format)}</p>}<ol className="run-list">{script.beats.map((beat, index) => <li key={index}><strong>{beatLabel(beat.section)}, {beat.seconds} giây.</strong> {beat.line}</li>)}</ol></>;
  }
  if (kind === 'caption_write') {
    const caption = videoCaptionSchema.safeParse(output).data;
    if (caption) return <p className="run-caption">{caption.caption}{caption.hashtags.length ? `\n\n${caption.hashtags.join(' ')}` : ''}</p>;
  }
  if (kind === 'edit_spec_write') {
    const spec = videoEditSpecSchema.safeParse(output).data;
    if (spec) return <ol className="run-list">{spec.shots.map((shot, index) => <li key={index}><strong>{shot.seconds} giây.</strong> {shot.description}{shot.camera ? ` Góc máy: ${shot.camera}.` : ''} <span className="text-muted">Chữ trên màn hình «{shot.onScreen}»</span></li>)}</ol>;
  }
  if (kind === 'plan_draft') {
    const plan = videoPlanSchema.safeParse(output).data;
    if (plan) return <p>{plan.topic} · {dateTime(plan.scheduledAt)} · Video TikTok</p>;
  }
  return <pre className="run-raw">{JSON.stringify(output, null, 2)}</pre>;
}

function Step({ run, open, current }: { run: JobRunSummary; open: (id: string) => void; current?: boolean }) {
  return <li><button type="button" className="inline-link" disabled={current} onClick={() => open(run.id)}>{jobRunKindLabels[run.kind]}</button> <RunState state={run.state} /></li>;
}

/** Mounted with key={runId}, so opening another run starts fresh; links in the chain move within the panel. */
export function RunDetail({ runId }: { runId: string }) {
  const [id, go] = useState(runId);
  const detail = useApi(`/admin/job-runs/${id}`, jobRunDetailSchema);
  const retry = useApiAction();
  const data: JobRunDetail | undefined = detail.data;
  return <Load loading={detail.isLoading} error={detail.error} retry={() => void detail.refetch()}>
    {data && <div className="run-detail">
      <header>
        <p className="text-muted">{data.brandName} · {data.topic}</p>
        <h3>{jobRunKindLabels[data.kind]} <RunState state={data.state} /></h3>
        {reasonOf(data) && <p>{reasonOf(data)}</p>}
        {data.canRetry && <div className="run-actions">
          <Button pending={retry.isPending} onClick={() => retry.mutate({ path: `/job-runs/${data.id}/retry` })}>Chạy lại bước này</Button>
          <p className="text-sm text-muted">{data.kind === 'script_write' ? 'Kịch bản, caption và brief quay/dựng sẽ được làm lại từ dữ liệu hiện tại. ' : ''}Thao tác được ghi vào Nhật ký.</p>
          {retry.error && <p className="text-sm text-danger" role="alert">{retry.error.message}</p>}
        </div>}
      </header>

      <section>
        <h4>Các lần chạy và kiểm tra</h4>
        {data.checks.length ? <ol className="run-checks">{data.checks.map((check, index) => <li key={`${index}-${check.contextHash ?? ''}`} data-check={check.status}>
          <strong>Lần {index + 1}: {jobCheckStatusLabels[check.status] ?? check.status}</strong>
          {check.rule && <span> · {jobCheckRuleLabels[check.rule] ?? check.rule}</span>}
          {check.detail && <p>{check.detail}</p>}
          {check.contextHash && <small className="text-muted">Ngữ cảnh {check.contextHash.slice(0, 10)}</small>}
        </li>)}</ol> : <p className="text-muted">Chưa chạy lần nào.</p>}
      </section>

      {data.artifact && <>
        <section>
          <h4>Đầu vào đã dùng</h4>
          <Facts snapshot={data.artifact.contextSnapshot} kind={data.kind} />
          <details className="run-details"><summary>Xem dữ liệu gốc</summary><pre className="run-raw">{JSON.stringify(data.artifact.contextSnapshot, null, 2)}</pre></details>
        </section>
        <section>
          <h4>Đầu ra</h4>
          <Output kind={data.kind} output={data.artifact.output} />
        </section>
      </>}

      <section>
        <h4>Kiến thức đã dùng</h4>
        {data.knowledge.length ? <ul className="run-list">{data.knowledge.map((ref) => <li key={ref.id}>
          <a className="inline-link" href={`/admin/knowledge?open=${ref.id}`}>{ref.title}</a> <span className="text-muted">· {knowledgeLevelLabels[ref.level]} · {ref.key} v{ref.version}</span>
        </li>)}</ul> : <p className="text-muted">Chưa ghi lại (bước chạy trước khi có kho kiến thức).</p>}
      </section>

      <section>
        <h4>Chuỗi bước</h4>
        <ul className="run-chain">
          {data.parent && <Step run={data.parent} open={go} />}
          <Step run={data} open={go} current />
          {data.children.map((child) => <Step key={child.id} run={child} open={go} />)}
        </ul>
      </section>

      <section>
        <h4>Thông tin kỹ thuật</h4>
        <dl className="run-facts">
          <div><dt>Prompt</dt><dd>{data.promptVersion}</dd></div>
          <div><dt>Playbook</dt><dd>{data.playbookVersion}</dd></div>
          <div><dt>Token vào / ra</dt><dd>{credits.format(data.inputTokens)} / {credits.format(data.outputTokens)}</dd></div>
          <div><dt>Credit</dt><dd>{data.charge ? `−${credits.format(data.charge.credits)} · ${dateTime(data.charge.createdAt)}` : 'Chưa trừ'}</dd></div>
          <div><dt>Tạo lúc</dt><dd>{dateTime(data.createdAt)}</dd></div>
          <div><dt>Mã</dt><dd className="run-mono">{data.id}</dd></div>
        </dl>
      </section>

      <section>
        <h4>Dòng thời gian của bài</h4>
        <p className="text-sm text-muted">Mọi lần đổi trạng thái, lần chạy và thao tác của chủ thương hiệu, nhân viên trên bài này. Dòng của bước đang xem được tô đậm.</p>
        <Timeline ideaId={data.ideaId} runId={data.id} />
      </section>
    </div>}
  </Load>;
}

function entryText(entry: PipelineTimelineEntry) {
  if (entry.type === 'attempt') {
    const rule = entry.rule ? ` · ${jobCheckRuleLabels[entry.rule] ?? entry.rule}` : '';
    return `Lần chạy ${entry.attempt}: ${entry.outcome ? jobAttemptOutcomeLabels[entry.outcome] : ''}${rule}`;
  }
  if (entry.event === 'state_changed' && entry.toState) {
    return entry.fromState ? `${jobRunStateLabels[entry.fromState]} → ${jobRunStateLabels[entry.toState]}` : jobRunStateLabels[entry.toState];
  }
  return entry.event ? pipelineEventLabels[entry.event] : '';
}

function entryDuration(entry: PipelineTimelineEntry, open: boolean) {
  if (entry.type === 'attempt') return entry.durationMs === null ? null : `chạy ${span(entry.durationMs)}`;
  if (entry.event !== 'state_changed') return null;
  if (entry.durationMs !== null) return `ở trạng thái này ${span(entry.durationMs)}`;
  return open ? `đang ở đây ${ageOf(entry.at)}` : null;
}

/** The post's whole history from the pipeline log, oldest first. */
function Timeline({ ideaId, runId }: { ideaId: string; runId: string }) {
  const timeline = useApi(`/admin/ideas/${ideaId}/timeline`, pipelineTimelineSchema);
  const entries = timeline.data?.entries ?? [];
  const discarded = new Set(entries.flatMap((entry) => (entry.event === 'discarded' && entry.jobRunId ? [entry.jobRunId] : [])));
  return <Load loading={timeline.isLoading} error={timeline.error} retry={() => void timeline.refetch()}>
    {entries.length ? <ol className="run-timeline">{entries.map((entry) => {
      const open = entry.toState !== null && !['committed', 'cancelled_no_charge'].includes(entry.toState) && !discarded.has(entry.jobRunId ?? '');
      const duration = entryDuration(entry, open);
      const failed = entry.outcome === 'failed' || entry.outcome === 'error';
      return <li key={entry.id} data-current={entry.jobRunId === runId || undefined} data-failed={failed || undefined}>
        <time dateTime={entry.at}>{dateTime(entry.at)}</time>
        <div>
          <p><span className="run-timeline-step">{pipelineStepLabels[entry.step]}</span> {entryText(entry)}</p>
          {entry.detail && <p className="text-sm text-muted">{entry.detail}</p>}
          <p className="text-sm text-muted">{entry.actorName ?? pipelineActorLabels[entry.actor]}{duration ? ` · ${duration}` : ''}</p>
        </div>
      </li>;
    })}</ol> : <p className="text-muted">Chưa có sự kiện nào.</p>}
  </Load>;
}

const filters: { id: JobQueueFilter; label: string }[] = [
  { id: 'attention', label: 'Đang dừng' }, { id: 'waiting', label: 'Chờ chủ thương hiệu' }, { id: 'all', label: 'Tất cả' },
];

/** All brands: the steps that stopped, oldest first, so nothing waits unseen. */
export function JobQueue() {
  const [filter, setFilter] = useState<JobQueueFilter>('attention');
  const queue = useApi(`/admin/job-runs?filter=${filter}`, jobQueueSchema);
  const [runId, setRunId] = useState<string | null>(null);
  const counts = queue.data?.counts;
  return <>
    <PageHeader title="Quy trình nội dung" description="Các bước làm bài video của mọi thương hiệu: bước nào đang dừng, vì sao, và đang chờ ai." />
    <TabStrip label="Lọc bước" value={filter} onChange={setFilter} items={filters.map((item) => ({ ...item, count: counts?.[item.id] }))} />
    <Load loading={queue.isLoading} error={queue.error} retry={() => void queue.refetch()}>
      {queue.data?.data.length ? <Table rows={queue.data.data} keyOf={(row) => row.id} onRowClick={(row) => setRunId(row.id)} columns={[
        { label: 'Thương hiệu', render: (row) => row.brandName },
        { label: 'Bài', render: (row) => row.topic },
        { label: 'Bước', render: (row) => jobRunKindLabels[row.kind] },
        { label: 'Trạng thái', render: (row) => <RunState state={row.state} /> },
        { label: 'Lý do', render: (row) => reasonOf(row) ?? '—' },
        { label: 'Ở trạng thái này', render: (row) => ageOf(row.stateEnteredAt) },
      ]} /> : <Empty text={filter === 'attention' ? 'Không có bước nào cần kiểm tra.' : filter === 'waiting' ? 'Không có bước nào đang chờ chủ thương hiệu.' : 'Chưa có bài video nào.'} />}
    </Load>
    <RunDetailModal runId={runId} close={() => setRunId(null)} />
  </>;
}
