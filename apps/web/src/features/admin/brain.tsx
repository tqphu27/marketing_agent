'use client';

import {
  brainOverviewSchema, jobCheckRuleLabels, jobRunKindLabels, jobRunStateLabels, knowledgeLevelLabels, knowledgeLevels,
  type BrainOverview, type JobRunState,
} from '@campaign/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Load, PageHeader } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';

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

/** The whole loop on one page: what each stage reads, where work stops, and which stages are not built yet. */
export function Brain() {
  const overview = useApi('/admin/brain', brainOverviewSchema);
  return <>
    <PageHeader title="Bộ não" description="Toàn bộ vòng làm nội dung, từ kiến thức tới bài học. Số liệu tính trong 30 ngày gần nhất, trừ khi ghi khác." />
    <Load loading={overview.isLoading} error={overview.error} retry={() => void overview.refetch()}>
      {overview.data && <>
        <Flow data={overview.data} />
        <p className="mt-4 text-sm text-muted">Tính từ {dateTime(overview.data.since)}. «Một phần» là bước đã chạy nhưng còn thiếu phần ghi bên dưới.</p>
      </>}
    </Load>
  </>;
}
