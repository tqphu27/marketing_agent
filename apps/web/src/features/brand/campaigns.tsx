'use client';

import { SelectControl } from '@/components/pickers';
import {
  campaignResponseSchema, campaignStatusSchema, pageResponseSchema, reportResponseSchema, reviewQueueItemSchema, submissionResponseSchema, taskResponseSchema,
  type CampaignStatus, type ReportView,
} from '@campaign/shared';
import { ArrowRight, ChevronLeft, ChevronRight, FileDown, Megaphone, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { z } from 'zod';
import { Button, DeadlineChip, Empty, ErrorText, Field, LinkButton, Load, Modal, PageHeader, Section, StatusBadge, Table, TabStrip } from '@/components/ui';
import { dateTime, integer, money } from '@/lib/format';
import { useApi, useApiAction, useMeta } from '@/lib/use-api';
import messages from '@/messages/vi.json';

const listSchema = pageResponseSchema(campaignResponseSchema);
const dashboardSchema = z.object({ actions: z.array(campaignResponseSchema), campaigns: z.array(campaignResponseSchema) });
type Campaign = z.infer<typeof campaignResponseSchema>;
const campaignLabels = messages.status;
const campaignPageSize = 12;
const nextStepLabel: Record<CampaignStatus, string> = {
  draft: 'Hoàn thiện và gửi duyệt', pending_review: 'Chờ vận hành xét duyệt',
  pending_payment: 'Thanh toán ngân sách giả lập', recruiting: 'Mời người sáng tạo',
  running: 'Theo dõi bài nộp', paused: 'Tiếp tục khi sẵn sàng',
  reconciling: 'Đối soát bài đăng và chi phí', completed: 'Xem và tải báo cáo',
  cancelled: 'Đối soát bài đã đăng',
};

export function BrandDashboard() {
  const query = useApi('/brand/dashboard', dashboardSchema);
  const reviews = useApi('/brand/reviews', z.array(reviewQueueItemSchema));
  const reports = useApi('/brand/reports', z.array(reportResponseSchema));
  const reviewsByCampaign = new Map<string, { count: number; first: z.infer<typeof reviewQueueItemSchema> }>();
  for (const review of reviews.data ?? []) {
    const group = reviewsByCampaign.get(review.campaignId);
    if (!group) reviewsByCampaign.set(review.campaignId, { count: 1, first: review });
    else {
      group.count++;
      if (review.reviewDueAt < group.first.reviewDueAt) group.first = review;
    }
  }
  const actions = [
    ...Array.from(reviewsByCampaign.values(), ({ count, first }) => ({
      id: first.id, campaign: first.campaignName,
      text: count === 1 ? 'Duyệt 1 bản nháp' : `Duyệt ${count} bản nháp`, deadline: first.reviewDueAt,
      href: '/brand/reviews?review=' + first.id, button: 'Xem bài nộp',
    })),
    ...(query.data?.actions ?? []).map((entry) => ({ id: entry.id, campaign: entry.name,
      text: 'Thanh toán ngân sách', deadline: entry.startAt, href: '/brand/campaigns/' + entry.id, button: 'Xem thanh toán' })),
  ].sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  return <>
    <PageHeader title="Tổng quan"
      action={<LinkButton variant={actions.length ? 'secondary' : 'primary'} href="/brand/campaigns/new"><Plus className="size-4" />Tạo chiến dịch</LinkButton>} />
    <Load loading={query.isLoading || reviews.isLoading} error={query.error ?? reviews.error} retry={() => { void query.refetch(); void reviews.refetch(); }}>
      {query.data && <div className="grid gap-8 lg:gap-12">
        <section className="section-card" aria-labelledby="brand-actions">
          <h2 id="brand-actions" className="mb-2">Cần bạn làm</h2>
          {actions.length ? <ol className="divide-y divide-line">{actions.map((row, index) =>
            <li className="grid gap-x-4 gap-y-3 py-3 first:pt-2 last:pb-0 sm:grid-cols-[minmax(0,1fr)_176px_160px] sm:items-center sm:gap-5" key={row.id}>
              <div><p className="font-semibold">{row.campaign}</p><p className="text-[13px] text-muted">{row.text}</p></div>
              {row.deadline ? <DeadlineChip label="Hạn" at={row.deadline} /> : <small className="text-muted">Chưa có hạn</small>}
              <LinkButton href={row.href} variant={index === 0 ? 'primary' : 'secondary'} className="justify-self-start sm:w-full">{row.button}</LinkButton>
            </li>)}</ol> : <Empty text="Bạn đã xử lý hết các việc đến lượt mình." />}
        </section>
        <section className="grid gap-3"><h2>Chiến dịch đang triển khai</h2>
          {query.data.campaigns.length ? <CampaignRows rows={query.data.campaigns} reports={reports.data} /> :
            <Empty text="Chưa có chiến dịch đang chạy." action={<LinkButton href="/brand/campaigns">Xem chiến dịch</LinkButton>} />}
        </section>
      </div>}
    </Load>
  </>;
}

export function CampaignList({ admin = false }: { admin?: boolean }) {
  const reports = useApi('/brand/reports', z.array(reportResponseSchema), !admin);
  const [status, setStatus] = useState<CampaignStatus | ''>('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const query = useApi(`${admin ? '/admin' : '/brand'}/campaigns?page=${page}&pageSize=${campaignPageSize}&sort=${sort}${status ? `&status=${status}` : ''}`, listSchema);
  const total = query.data?.meta.total;
  const pageCount = Math.max(1, Math.ceil((total ?? 0) / campaignPageSize));
  return <div className="campaign-list-page">
    <PageHeader title="Chiến dịch" description={admin ? 'Xem và duyệt các chiến dịch.' : 'Quản lý chiến dịch, từ bản nháp đến báo cáo.'}
      action={!admin && <LinkButton variant="primary" className="campaign-create" href="/brand/campaigns/new"><Plus className="size-4" aria-hidden />Tạo chiến dịch</LinkButton>} />
    {!admin && reports.data && reports.data.length > 0 && <PortfolioStats reports={reports.data} />}
    <section className="campaign-collection" aria-label="Danh sách chiến dịch">
      <div className="campaign-toolbar">
        <p className="campaign-count" role="status">{total === undefined ? 'Danh sách chiến dịch' : `${integer(total)} chiến dịch`}</p>
        <div className="campaign-filters">
          <Field label="Trạng thái">{(props) => <SelectControl label="Trạng thái" {...props} value={status} onValueChange={(picked) => { setStatus(picked as CampaignStatus | ''); setPage(1); }}>
            <option value="">Tất cả</option>{campaignStatusSchema.options.map((item) => <option key={item} value={item}>{campaignLabels[item]}</option>)}</SelectControl>}</Field>
          <Field label="Sắp xếp">{(props) => <SelectControl label="Sắp xếp" {...props} value={sort} onValueChange={(picked) => { setSort(picked); setPage(1); }}>
            <option value="newest">Mới nhất</option><option value="oldest">Cũ nhất</option><option value="name">Tên chiến dịch</option></SelectControl>}</Field>
        </div>
      </div>
      <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
        {query.data && (query.data.data.length ? <CampaignRows rows={query.data.data} admin={admin} reports={reports.data} /> :
          <Empty text={status ? 'Không có chiến dịch ở trạng thái đã chọn.' : 'Chưa có chiến dịch nào.'} />)}
      </Load>
      {pageCount > 1 && <nav className="campaign-pagination" aria-label="Phân trang chiến dịch">
        <Button disabled={page <= 1} onClick={() => setPage((current) => current - 1)} aria-label="Trang trước"><ChevronLeft className="size-4" aria-hidden /></Button>
        <span>Trang {page} / {pageCount}</span>
        <Button disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)} aria-label="Trang sau"><ChevronRight className="size-4" aria-hidden /></Button>
      </nav>}
    </section>
  </div>;
}

function CampaignRows({ rows, admin, reports }: { rows: Campaign[]; admin?: boolean; reports?: ReportView[] }) {
  const base = admin ? '/admin/campaigns' : '/brand/campaigns';
  const router = useRouter();
  const reportsById = new Map(reports?.map((item) => [item.id, item]));
  return <div className="campaign-data"><Table rows={rows} keyOf={(row) => row.id} onRowClick={(row) => router.push(`${base}/${row.id}`)} columns={[
    { label: 'Chiến dịch', render: (row) => <Link href={`${base}/${row.id}`} className="campaign-name"><span>{row.name}</span><ArrowRight className="size-4" aria-hidden /></Link> },
    { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
    { label: 'Tiến độ suất', numeric: true, render: (row) => {
      const accepted = reportsById.get(row.id)?.accepted;
      const slots = row.packages.reduce((sum, work) => sum + work.slots, 0);
      return <div className="campaign-progress">
        <div>{accepted === undefined ? <>{integer(slots)} <span>suất</span></> : <>{integer(accepted)} <span>/ {integer(slots)}</span></>}</div>
        {accepted !== undefined && slots > 0 && <progress className="campaign-progress-bar accent-primary" aria-label="Suất đã nhận" max={slots} value={accepted} />}
      </div>;
    } },
    { label: 'Ngân sách đã dùng', numeric: true, render: (row) => {
      const report = reportsById.get(row.id);
      return <div className="campaign-budget">
        {report && <span>{money(report.spent)}</span>}
        <span className="campaign-budget-total">Tổng {money(row.totalAmount)}</span>
      </div>;
    } },
    { label: 'Việc tiếp theo', render: (row) => <div className="campaign-next"><span>{nextStepLabel[row.status]}</span>{row.endAt && <DeadlineChip label="Hạn" at={row.endAt} />}</div> },
  ]} /></div>;
}

const tabs = ['Tổng quan', 'Người tham gia', 'Bài nộp', 'Kết quả', 'Lịch sử'];
const actions = {
  edit: 'Chỉnh sửa nháp', submit: 'Gửi duyệt', approve: 'Duyệt chiến dịch', reject: 'Trả về bản nháp',
  pay: 'Thanh toán giả lập', pause: 'Tạm dừng', resume: 'Chạy lại', cancel: 'Huỷ chiến dịch', duplicate: 'Nhân bản',
};
type CampaignAction = keyof typeof actions;
const confirmation = new Set<CampaignAction>(['pay', 'cancel', 'pause', 'reject']);

export function CampaignDetail({ id, admin = false }: { id: string; admin?: boolean }) {
  const path = `${admin ? '/admin' : '/brand'}/campaigns/${id}`;
  const query = useApi(path, campaignResponseSchema);
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {query.data && <CampaignView record={query.data} admin={admin} path={path} />}
  </Load>;
}

function CampaignView({ record, admin, path }: { record: Campaign; admin: boolean; path: string }) {
  const router = useRouter();
  const meta = useMeta();
  const [tab, setTab] = useState(0);
  const [confirm, setConfirm] = useState<CampaignAction | null>(null);
  const [reason, setReason] = useState('');
  const [paymentKey, setPaymentKey] = useState<string>();
  const action = useApiAction<{ id: string }>();
  const report = useApi(`/brand/campaigns/${record.id}/report`, reportResponseSchema, !admin);
  const briefImage = useApi<{ url: string }>(path + '/brief-image', undefined, !!record.briefImageId);
  const participants = useApi(`/brand/campaigns/${record.id}/tasks`, z.array(taskResponseSchema), !admin);
  const submissions = useApi(`/brand/campaigns/${record.id}/submissions`, z.array(submissionResponseSchema), !admin);
  const history = useApi<{ id: string; at: string; from: string | null; to: string; rule: string | null; reason: string | null }[]>(
    `/brand/campaigns/${record.id}/history`, undefined, !admin && tab === 4);
  const candidates = useApi<{ id: string; name: string; tier: string; approved: boolean }[]>(`/brand/campaigns/${record.id}/candidates`, undefined,
    !admin && tab === 1 && record.selectionMode === 'manual');
  const primary = record.allowedActions.find((name) => ['edit', 'pay', 'approve', 'resume'].includes(name) && (!admin || ['approve', 'pay'].includes(name)));

  function run(name: CampaignAction, confirmed = false) {
    if (name === 'edit') { router.push(`${path}/edit`); return; }
    if (confirmation.has(name) && !confirmed) { setConfirm(name); setReason(''); return; }
    const key = name === 'pay' ? paymentKey ?? crypto.randomUUID() : undefined;
    if (key) setPaymentKey(key);
    action.mutate({ path: `${path}/${name}`, body: { version: record.version, ...(reason ? { reason } : {}) }, key }, {
      onSuccess: (response) => {
        setConfirm(null);
        setPaymentKey(undefined);
        if (name === 'duplicate') router.push(`/brand/campaigns/${response.id}/edit`);
      },
    });
  }

  const secondary = record.allowedActions.filter((name) => name !== primary &&
    (admin ? ['reject'].includes(name) : ['duplicate', 'pause', 'cancel'].includes(name)));
  return <>
    <PageHeader title={record.name} description={nextCampaign(record.status)} back={admin ? '/admin/campaigns' : '/brand/campaigns'}
      action={primary && <Button variant="primary" pending={action.isPending && !confirm} onClick={() => run(primary)}>{actions[primary]}</Button>} />
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <StatusBadge status={record.status} />
      {record.endAt && <DeadlineChip label="Kết thúc" at={record.endAt} />}
      <div className="flex flex-wrap gap-1 sm:ml-auto">{secondary.map((name) => <Button key={name} variant={name === 'cancel' ? 'destructive' : 'ghost'} onClick={() => run(name)}>{actions[name]}</Button>)}</div>
    </div>
    <ErrorText error={confirm ? undefined : action.error} />
    <CampaignSummary record={record} accepted={report.data?.accepted} />
    {!admin && <TabStrip items={tabs.map((label, id) => ({
      id, label, count: id === 1 ? participants.data?.length : id === 2 ? submissions.data?.length : undefined,
    }))} value={tab} onChange={setTab} label="Nội dung chiến dịch" />}
    {(admin || tab === 0) && <div className="grid gap-4">
      {!admin && <Load loading={report.isLoading} error={report.error} retry={() => void report.refetch()}>{report.data && <Funnel report={report.data} />}</Load>}
      <Section title="Brief">
        {briefImage.data && <img src={briefImage.data.url} className="mb-4 aspect-[4/3] w-full max-w-xs rounded-md object-cover" alt="Ảnh đính kèm brief" />}
        <p className="whitespace-pre-wrap wrap-break-word text-muted">{record.brief || 'Chưa có brief.'}</p>
        {record.briefUrl && <a className="inline-link mt-2 inline-block" href={record.briefUrl} target="_blank" rel="noreferrer">Xem quán hoặc fanpage</a>}
        {!!record.checklist.length && <ul className="mt-4 list-inside list-disc text-sm">{record.checklist.map((item, i) => <li key={i}>{item}</li>)}</ul>}
      </Section>
      <Section title="Gói việc">
        {record.packages.length ? <Table rows={record.packages} keyOf={(row) => row.id} columns={[
          { label: 'Kênh', render: (row) => meta.data?.channels.find((item) => item.id === row.channel)?.label ?? row.channel },
          { label: 'Loại nội dung', render: (row) => meta.data?.contentTypes.find((item) => item.id === row.contentType)?.label ?? row.contentType },
          { label: 'Suất', render: (row) => integer(row.slots) },
          { label: 'Thù lao', render: (row) => <span className="mono">{money(row.fee)}</span> },
          { label: 'Hạn nộp', render: (row) => dateTime(row.dueAt) },
          ...(admin ? [{ label: 'Thao tác', render: (row: Campaign['packages'][number]) => <Button onClick={() => action.mutate({ path: `/admin/packages/${row.id}/invite` })} disabled={!['recruiting', 'running'].includes(record.status)}>Mời thêm</Button> }] : []),
        ]} /> : <p className="text-muted">Chưa có gói việc.</p>}
        <p className="mt-3 text-sm">Ngân sách <strong className="mono">{money(record.totalAmount)}</strong></p>
      </Section>
    </div>}
    {!admin && tab === 1 && <div className="grid gap-4">
      {record.selectionMode === 'manual' && <Section title="Ứng viên">
        <Load loading={candidates.isLoading} error={candidates.error} retry={() => void candidates.refetch()}>
          {candidates.data?.length ? <Table rows={candidates.data} keyOf={(row) => row.id} columns={[
            { label: 'Ứng viên', render: (row) => row.name },
            { label: 'Thao tác', render: (row) => <Button onClick={() => action.mutate({ path: `${path}/candidates/decide`,
              body: { creatorId: row.id, approved: !row.approved, version: record.version } })}>{row.approved ? 'Bỏ chọn' : 'Duyệt ứng viên'}</Button> },
          ]} /> : <p className="text-muted">Chưa tìm thấy ứng viên phù hợp.</p>}
        </Load>
      </Section>}
      <Load loading={participants.isLoading} error={participants.error} retry={() => void participants.refetch()}>
        {participants.data?.length ? <Table rows={participants.data} keyOf={(row) => row.id} columns={[
          { label: 'Kênh', render: (row) => <div><p className="font-medium">{meta.data?.channels.find((item) => item.id === row.channel)?.label ?? row.channel}</p>
            <p className="text-small text-muted">{meta.data?.contentTypes.find((item) => item.id === row.contentType)?.label ?? row.contentType}</p></div> },
          { label: 'Khu vực', render: (row) => meta.data?.areas.find((item) => item.id === row.areaCode)?.label ?? row.areaCode ?? '—' },
          { label: 'Thù lao', numeric: true, render: (row) => <span className="mono">{money(row.fee)}</span> },
          { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
          { label: 'Hạn nộp', render: (row) => dateTime(row.dueAt) },
          { label: '', render: (row) => !['invited', 'waitlisted', 'declined', 'expired', 'replaced', 'cancelled'].includes(row.status) ? <Link className="inline-link" href={`/brand/messages?task=${row.id}`}>Nhắn tin</Link> : null },
        ]} /> : <Empty text="Chưa có người tham gia." />}
      </Load>
    </div>}
    {!admin && tab === 2 && <Load loading={submissions.isLoading} error={submissions.error} retry={() => void submissions.refetch()}>
      {submissions.data?.length ? <Table rows={submissions.data} keyOf={(row) => row.id} columns={[
        { label: 'Bài nộp', render: (row) => {
          const task = participants.data?.find((item) => item.id === row.taskId);
          return <div><p className="font-medium">{row.type === 'draft' ? `Nháp, lần ${row.round}` : 'Bài đã đăng'}</p>
            {task && <p className="text-small text-muted">{meta.data?.channels.find((item) => item.id === task.channel)?.label ?? task.channel}</p>}</div>;
        } },
        { label: 'Nội dung', render: (row) => row.url ? <a className="inline-link" href={row.url} target="_blank" rel="noreferrer">Mở bài đăng</a> : <span className="line-clamp-2">{row.caption}</span> },
        { label: 'Kết quả duyệt', render: (row) => row.review ? <div><StatusBadge status={row.review.decision === 'approved' ? 'approved' : 'changes_requested'} />
          {row.review.reason && <p className="mt-1 text-small text-muted">{row.review.reason}</p>}</div> : <StatusBadge status="pending_review" /> },
        { label: 'Nộp lúc', render: (row) => dateTime(row.createdAt) },
      ]} /> : <Empty text="Chưa có bài nộp." />}
      <LinkButton href="/brand/reviews" className="mt-3">Mở hàng chờ duyệt</LinkButton>
    </Load>}
    {!admin && tab === 3 && <Load loading={report.isLoading} error={report.error} retry={() => void report.refetch()}>{report.data && <ReportSummary report={report.data} />}</Load>}
    {!admin && tab === 4 && <Load loading={history.isLoading} error={history.error} retry={() => void history.refetch()}>
      {history.data?.length ? <Section title="Lịch sử trạng thái"><ol className="divide-y divide-line">{history.data.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-2 py-3">
        <time className="mono text-muted">{dateTime(item.at)}</time>{item.from && <StatusBadge status={item.from} />}<ArrowRight className="size-4 text-muted" /><StatusBadge status={item.to} />
        {item.reason && <span className="text-sm text-muted">{item.reason}</span>}</li>)}</ol></Section> : <Empty text="Chưa có lịch sử." />}
    </Load>}
    <Modal open={!!confirm} setOpen={(open) => { if (!open) setConfirm(null); }} title={confirm ? actions[confirm] : ''}
      description={confirm === 'pay' ? `Xác nhận ngân sách ${money(record.totalAmount)}. Giao dịch chỉ được mô phỏng.` :
        confirm === 'cancel' ? 'Huỷ chiến dịch này? Người đang làm sẽ được thông báo.' : undefined}>
      {confirm === 'reject' && <Field label="Lý do">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>}
      <ErrorText error={action.error} />
      <div className="flex justify-end gap-2"><Button onClick={() => setConfirm(null)}>Quay lại</Button>
        <Button variant="primary" disabled={confirm === 'reject' && !reason.trim()} pending={action.isPending} onClick={() => confirm && run(confirm, true)}>Xác nhận</Button></div>
    </Modal>
  </>;
}

function CampaignSummary({ record, accepted }: { record: Campaign; accepted?: number }) {
  const slots = record.packages.reduce((sum, work) => sum + work.slots, 0);
  const items: [string, React.ReactNode][] = [
    ['Ngân sách', <span className="mono" key="b">{money(record.totalAmount)}</span>],
    ['Số suất', <span key="s">{accepted === undefined ? integer(slots) : `${integer(accepted)} / ${integer(slots)}`}</span>],
    ['Kết thúc', record.endAt ? dateTime(record.endAt) : 'Chưa đặt'],
    ['Việc kế tiếp', nextStepLabel[record.status]],
  ];
  return <dl className="campaign-summary">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function nextCampaign(status: CampaignStatus) {
  return ({
    draft: 'Hoàn tất thông tin rồi gửi vận hành duyệt.', pending_review: 'Vận hành đang xem xét chiến dịch.',
    pending_payment: 'Thanh toán giả lập để bắt đầu mời người sáng tạo.', recruiting: 'Đang mời người sáng tạo phù hợp.',
    running: 'Theo dõi bài nộp và tiến độ của người tham gia.', paused: 'Chạy lại chiến dịch khi bạn đã sẵn sàng.',
    reconciling: 'Đang đối soát bài đã đăng và các khoản chi.', completed: 'Xem số liệu và tải báo cáo.',
    cancelled: 'Bài đã đăng tiếp tục được đối soát.',
  })[status];
}

function Funnel({ report }: { report: ReportView }) {
  const entries = [['Đã mời', report.invited, 'gray'], ['Đã nhận', report.accepted, 'blue'], ['Đã nộp', report.submitted, 'violet'],
    ['Đã duyệt', report.approved, 'teal'], ['Đã đăng', report.published, 'green']] as const;
  return <Section title="Tiến độ"><ol className="grid grid-cols-5 gap-2 sm:gap-4">{entries.map(([label, value, hue]) => <li key={label} style={{ '--bar': `var(--hue-${hue})` } as React.CSSProperties} className="min-w-0 border-t border-line pt-2">
    <p className="text-[13px] text-muted">{label}</p><p className="text-xl font-semibold tabular-nums">{integer(value)}</p>
    <div className="mt-2 h-1 bg-line"><div className="funnel-bar h-full origin-left bg-(--bar)" style={{ transform: `scaleX(${report.invited ? Math.min(1, value / report.invited) : 0})` }} /></div>
  </li>)}</ol><p className="mt-4 text-sm text-muted">Đã chi {money(report.spent)} / {money(report.budget)}</p></Section>;
}

function PortfolioStats({ reports }: { reports: ReportView[] }) {
  const ranked = [...reports].filter((report) => report.views > 0).sort((a, b) => b.views - a.views).slice(0, 3);
  const views = reports.reduce((sum, report) => sum + report.views, 0);
  const posts = reports.reduce((sum, report) => sum + report.published, 0);
  const interactions = reports.reduce((sum, report) => sum + report.interactions, 0);
  return <section className="portfolio-stats" aria-label="Kết quả toàn bộ chiến dịch">
    <div className="portfolio-totals">
      <h2>Kết quả toàn bộ chiến dịch</h2>
      <dl>{[['Lượt xem', views], ['Tương tác', interactions], ['Bài đã đăng', posts]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{integer(Number(value))}</dd></div>)}</dl>
    </div>
    <div className="portfolio-ranking"><h2>Dẫn đầu về lượt xem</h2>
      {ranked.length ? <ol>{ranked.map((report, rank) => <li key={report.id} style={{ '--bar': `var(--hue-${['blue', 'teal', 'violet'][rank]})` } as React.CSSProperties}>
        <Link href={`/brand/campaigns/${report.id}`}>{report.name}</Link><strong>{integer(report.views)}</strong>
        <progress aria-label={report.name} max={ranked[0].views} value={report.views} className="accent-primary bar-colored" />
      </li>)}</ol> : <p>Chưa có lượt xem được ghi nhận.</p>}
    </div>
  </section>;
}

function ReportSummary({ report }: { report: ReportView }) {
  const stats = [['Bài đã đăng', integer(report.published)], ['Lượt xem', integer(report.views)],
    ['Tương tác', integer(report.interactions)], ['Chi phí / 1.000 lượt xem', report.costPerThousandViews === null ? '—' : money(report.costPerThousandViews)]];
  return <Section title={report.name}><dl className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">{stats.map(([label, value]) =>
    <div key={label} className="py-2 sm:px-4 sm:first:pl-0"><dt className="text-sm text-muted">{label}</dt><dd className="text-xl font-semibold">{value}</dd></div>)}</dl>
    <p className="mt-4 border-t border-line pt-3 text-sm text-muted">Nguồn số liệu nộp tay · {dateTime(report.capturedAt)}</p>
  </Section>;
}

export function BrandReports() {
  const reports = useApi('/brand/reports', z.array(reportResponseSchema));
  return <><PageHeader title="Báo cáo" description="Xem lượt xem, tương tác và chi phí theo chiến dịch."
    action={<a className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line px-3 text-sm font-semibold" href="/api/v1/brand/reports/export.csv"><FileDown className="size-4" />Xuất CSV</a>} />
    <Load loading={reports.isLoading} error={reports.error} retry={() => void reports.refetch()}>
      {reports.data?.length ? <div className="grid gap-4"><PortfolioStats reports={reports.data} />{reports.data.map((report) => <ReportSummary key={report.id} report={report} />)}</div> :
        <Empty text="Chưa có kết quả để báo cáo." action={<LinkButton href="/brand/campaigns"><Megaphone className="size-4" />Xem chiến dịch</LinkButton>} />}
    </Load></>;
}
