'use client';

import { SelectControl } from '@/components/pickers';
import {
  metricScheduleSchema, pageResponseSchema, submissionResponseSchema, taskResponseSchema, type TaskView,
} from '@campaign/shared';
import { ArrowRight, Check, Copy, MapPin, MessagesSquare, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { z } from 'zod';
import { UploadField, imageAccept, imageHint } from '@/components/forms';
import {
  Button, Countdown, DeadlineChip, Empty, ErrorText, Field, LinkButton, Load, Modal, MoneyInput,
  PageHeader, Section, StatusBadge, Stepper, TabStrip,
} from '@/components/ui';
import { dateTime, integer, money } from '@/lib/format';
import { useApi, useApiAction, useMeta } from '@/lib/use-api';

const taskPage = pageResponseSchema(taskResponseSchema);
const tasksByTab = {
  doing: ['accepted', 'drafting', 'changes_requested', 'ready_to_post', 'overdue', 'disputed', 'waitlisted'],
  review: ['in_review', 'posted'],
  done: ['approved', 'paid', 'cancelled', 'replaced'],
};

export function CreatorJobs() {
  const meta = useMeta();
  const [channel, setChannel] = useState('');
  const [area, setArea] = useState('');
  const [minFee, setMinFee] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const params = new URLSearchParams();
  if (channel) params.set('channel', channel);
  if (area) params.set('areaCode', area);
  if (minFee) params.set('minFee', String(minFee));
  const filters = params.toString();
  const query = useApi('/creator/invitations' + (filters ? '?' + filters : ''), taskPage);
  const live = query.data?.data.filter((row) => row.status === 'invited' && row.allowedActions.includes('accept'));
  const pinned = live?.reduce<TaskView | undefined>((earliest, row) => !earliest || row.inviteExpiresAt < earliest.inviteExpiresAt ? row : earliest, undefined);
  const list = query.data?.data.filter((row) => row.id !== pinned?.id);
  return <>
    <PageHeader title="Việc mới" action={<Button aria-expanded={showFilters} aria-controls="job-filters" onClick={() => setShowFilters(!showFilters)}>
      <SlidersHorizontal className="size-4" aria-hidden />{filters ? 'Bộ lọc đang dùng' : 'Bộ lọc'}
    </Button>} />
    {pinned && <section className="mb-5 grid gap-2"><h2 className="text-base! leading-6!">Lời mời sắp hết hạn</h2><JobCard task={pinned} pinned /></section>}
    <section id="job-filters" hidden={!showFilters} className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Field label="Kênh">{(props) => <SelectControl label="Kênh" {...props} value={channel} onValueChange={(picked) => setChannel(picked)}>
        <option value="">Tất cả kênh</option>{meta.data?.channels.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
      <Field label="Khu vực">{(props) => <SelectControl label="Khu vực" {...props} value={area} onValueChange={(picked) => setArea(picked)}>
        <option value="">Tất cả khu vực</option>{meta.data?.areas.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
      <Field label="Thù lao từ">{(props) => <MoneyInput {...props} value={minFee} onChange={setMinFee} />}</Field>
    </section>
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {list?.length ? <section className="grid gap-3"><h2>Lời mời khác</h2>
        {list.map((task) => <JobCard key={task.id} task={task} />)}</section> : !pinned && <Empty
        text="Chưa có việc phù hợp. Cập nhật khu vực để nhận thêm lời mời."
        action={<LinkButton href="/creator/profile">Cập nhật hồ sơ</LinkButton>} />}
    </Load>
  </>;
}

function JobCard({ task, pinned, mine }: { task: TaskView; pinned?: boolean; mine?: boolean }) {
  const meta = useMeta();
  const href = `${mine ? '/creator/tasks' : '/creator/jobs'}/${task.id}`;
  const [step, next] = nextSteps[task.status] ?? [0, 'Công việc đã kết thúc.'];
  return <article className="panel overflow-hidden">
    <div className={`grid items-start gap-4 px-4 pt-4 pb-3 sm:px-5 sm:pt-5 ${task.briefImageUrl ? "grid-cols-[minmax(0,1fr)_96px] sm:grid-cols-[minmax(0,1fr)_140px]" : ""}`}>
      <div className="min-w-0">
        <p className="text-[13px] leading-5 text-muted">{task.brandName} · {meta.data?.channels.find((item) => item.id === task.channel)?.label ?? task.channel}</p>
        <h3 className="mt-1 wrap-break-word text-base font-semibold leading-6">{task.campaignName}</h3>
        <p className="money mt-2">{money(task.fee)}</p>
        <div className="mt-1 grid gap-0.5">
          <DeadlineChip at={mine ? task.dueAt : task.inviteExpiresAt} label={mine ? 'Nộp trước' : 'Nhận trước'} neutral={pinned} />
          {pinned && <Countdown at={task.inviteExpiresAt} />}
        </div>
      </div>
      {task.briefImageUrl && <img loading={pinned ? 'eager' : 'lazy'} src={task.briefImageUrl} className="aspect-4/3 w-full rounded-md object-cover" alt="Ảnh món trong brief" />}
    </div>
    <div className="mx-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 text-[13px] leading-5 text-muted sm:mx-5">
      {!mine && <span>{task.remainingSlots} suất còn lại</span>}
      {task.areaCode && <span className="flex items-center gap-1"><MapPin className="size-4" strokeWidth={1.5} aria-hidden />{meta.data?.areas.find((item) => item.id === task.areaCode)?.label ?? task.areaCode}</span>}
      {mine && <StatusBadge status={task.status} />}
    </div>
    {mine && <p className="mx-4 mb-3 text-sm text-muted sm:mx-5">{step ? next : 'Theo dõi bước tiếp theo.'}</p>}
    <div className="px-4 pb-4 sm:px-5">
      <LinkButton href={href} variant={pinned ? 'primary' : 'secondary'} className="w-full justify-between sm:w-auto sm:gap-5">
        {mine ? 'Mở công việc' : task.allowedActions.includes('accept') ? 'Xem và nhận việc' : 'Xem lời mời'}
        <ArrowRight className="size-4" aria-hidden />
      </LinkButton>
    </div>
  </article>;
}

export function CreatorTasks() {
  const [tab, setTab] = useState<keyof typeof tasksByTab>('doing');
  const query = useApi('/creator/tasks?pageSize=100', taskPage);
  const rows = query.data?.data.filter((row) => tasksByTab[tab].includes(row.status));
  return <>
    <PageHeader title="Việc của tôi" description="Theo dõi các công việc đã nhận và bước cần làm tiếp theo." />
    <TabStrip items={([{ id: 'doing', label: 'Đang làm' }, { id: 'review', label: 'Chờ duyệt' }, { id: 'done', label: 'Hoàn tất' }] as const)
      .map((item) => ({ ...item, count: query.data?.data.filter((row) => tasksByTab[item.id].includes(row.status)).length }))}
      value={tab} onChange={setTab} label="Trạng thái công việc" />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {rows?.length ? <div className="grid gap-3">{rows.map((row) => <JobCard key={row.id} task={row} mine />)}</div> :
        <Empty text="Chưa có công việc ở bước này." action={<LinkButton href="/creator">Xem việc mới</LinkButton>} />}
    </Load>
  </>;
}

export function CreatorTaskDetail({ id, invitation = false }: { id: string; invitation?: boolean }) {
  const query = useApi(`/creator/${invitation ? 'jobs' : 'tasks'}/${id}`, taskResponseSchema);
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {query.data && <TaskDetail task={query.data} invitation={invitation} />}
  </Load>;
}

const stepLabels = ['Nhận việc', 'Làm nội dung', 'Duyệt nháp', 'Đăng bài', 'Đối soát'];
const nextSteps: Partial<Record<TaskView['status'], [number, string]>> = {
  invited: [0, 'Đọc brief và nhận việc trước khi lời mời hết hạn.'],
  waitlisted: [0, 'Việc này đã đủ người. Bạn đang trong danh sách dự bị.'],
  accepted: [1, 'Trải nghiệm hoặc tìm hiểu sản phẩm trước khi bắt đầu.'],
  drafting: [1, 'Tải bản nháp và thêm nhãn quảng cáo ở đầu caption.'],
  in_review: [2, 'Thương hiệu đang xem bản nháp. Theo dõi thông báo để biết kết quả.'],
  changes_requested: [2, 'Xem góp ý rồi tải bản nháp mới trước hạn nộp.'],
  ready_to_post: [3, 'Đăng nội dung đã duyệt lên kênh của bạn rồi nộp link.'],
  posted: [4, 'Nộp số liệu và ảnh minh chứng theo từng mốc.'],
  approved: [4, 'Bài đã đạt. Tài chính đang chuẩn bị chi trả.'],
  paid: [4, 'Khoản chi đã được xác nhận. Xem chi tiết trong Thu nhập.'],
  overdue: [1, 'Công việc đã quá hạn. Vận hành sẽ xem xét gia hạn hoặc thay người.'],
  disputed: [4, 'Vận hành đang xử lý khiếu nại.'],
};

function TaskDetail({ task, invitation }: { task: TaskView; invitation: boolean }) {
  const router = useRouter();
  const meta = useMeta();
  const mutation = useApiAction<{ status: string }>();
  const posting = useApiAction();
  const [experienced, setExperienced] = useState(!!task.experiencedAt);
  const [caption, setCaption] = useState('');
  const [draftFile, setDraftFile] = useState('');
  const [url, setUrl] = useState('');
  const [decline, setDecline] = useState(false);
  const [dispute, setDispute] = useState(false);
  const [reason, setReason] = useState('');
  const [copied, setCopied] = useState(false);
  const [clientError, setClientError] = useState<unknown>();
  const [result, setResult] = useState('');
  const path = `/creator/tasks/${task.id}`;
  const can = (name: TaskView['allowedActions'][number]) => task.allowedActions.includes(name);
  const submissions = useApi(path + '/submissions', z.array(submissionResponseSchema), !invitation);
  const timeline = useApi<{ id: string; from: string | null; to: string; at: string; reason: string | null }[]>(path + '/history', undefined, !invitation);
  const [step, next] = nextSteps[task.status] ?? [0, 'Công việc đã kết thúc.'];
  const label = meta.data?.adLabels[0];
  const permitted = meta.data?.adLabels.some((entry) => {
    const normalized = caption.trimStart().normalize('NFC').toLocaleLowerCase('vi');
    const candidate = entry.normalize('NFC').toLocaleLowerCase('vi');
    return normalized.startsWith(candidate) && /^(?:$|[\s:.,–—!?])/.test(normalized.slice(candidate.length));
  });
  function simple(action: 'accept' | 'decline' | 'start') {
    setResult('');
    mutation.mutate({ path: path + '/' + action, body: { version: task.version, ...(action === 'start' ? { experiencedConfirmed: experienced } : {}) } }, {
      onSuccess: (data) => {
        if (action === 'accept' && data.status === 'accepted') router.push(path);
        else if (action === 'accept') setResult('Việc này đã đủ người. Bạn đang trong danh sách dự bị.');
        if (action === 'decline') { setDecline(false); router.push('/creator'); }
      },
    });
  }

  function submitDraft() {
    if (!experienced) { setClientError(new Error('Xác nhận đã trải nghiệm hoặc hiểu rõ sản phẩm.')); return; }
    if (!permitted) { setClientError(new Error('Caption cần ghi rõ đây là nội dung quảng cáo ở đầu bài.')); return; }
    setClientError(undefined);
    posting.mutate({ path: path + '/drafts', body: { version: task.version, caption, fileId: draftFile, experiencedConfirmed: true } }, {
      onSuccess: () => { setCaption(''); setDraftFile(''); setResult('Đã gửi nháp để thương hiệu duyệt.'); },
    });
  }

  return <>
    <PageHeader title={task.campaignName} description={task.brandName} back={invitation ? '/creator' : '/creator/tasks'}
      action={!invitation && <LinkButton href={`/creator/messages?task=${task.id}`}><MessagesSquare className="size-4" aria-hidden />Nhắn tin</LinkButton>} />
    <div className="grid gap-4">
      <Section className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div>
          <p className="text-sm text-muted">Thù lao mỗi bài</p><p className="text-[28px] font-semibold leading-9">{money(task.fee)}</p>
        </div><StatusBadge status={task.status} /></div>
        <DeadlineChip label={invitation ? "Hạn nhận" : "Hạn nộp"} at={invitation ? task.inviteExpiresAt : task.dueAt} />
        <Stepper steps={stepLabels} current={step} />
        <div className="border-t border-line pt-3"><p className="text-sm font-medium text-muted">Bước tiếp theo</p>
          <p className="mt-1">{next}</p></div>
      </Section>
      <Section title="Brief">
        {task.briefImageUrl && <img loading="lazy" src={task.briefImageUrl} className="mb-3 max-h-56 w-full rounded-md object-cover" alt="Ảnh đính kèm brief" />}
        <p className="whitespace-pre-wrap wrap-break-word">{task.brief}</p>
        {task.briefUrl && <a className="inline-link mt-2 inline-block" href={task.briefUrl} rel="noreferrer" target="_blank">Xem quán hoặc fanpage</a>}
        <div className="mt-3 grid gap-3 border-t border-line pt-3 text-sm">
          {!!task.checklist.length && <div><h3 className="font-semibold">Checklist</h3><ul className="list-inside list-disc text-muted">{task.checklist.map((value, index) => <li key={index}>{value}</li>)}</ul></div>}
          {!!task.forbidden.length && <div><h3 className="font-semibold">Điều không được nói</h3><ul className="list-inside list-disc text-muted">{task.forbidden.map((value, index) => <li key={index}>{value}</li>)}</ul></div>}
          <p className="text-muted">Giữ bài ít nhất {task.keepDays} ngày.</p>
        </div>
      </Section>
      {task.status === 'changes_requested' && <Load loading={submissions.isLoading} error={submissions.error} retry={() => void submissions.refetch()}>
        {submissions.data?.find((item) => item.review?.decision === 'changes_requested')?.review && <Section title="Góp ý từ thương hiệu">
          {submissions.data.find((item) => item.review?.decision === 'changes_requested')?.review?.reason}
        </Section>}
      </Load>}
      {(can('start') || can('submit_draft')) && <Section title={can('start') ? 'Xác nhận trải nghiệm' : 'Nộp bản nháp'} className="grid gap-4">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={experienced}
          onChange={(event) => setExperienced(event.currentTarget.checked)} />Tôi đã trải nghiệm hoặc hiểu rõ sản phẩm.</label>
        {can('submit_draft') && <>
          <UploadField label="Tệp bản nháp" purpose="draft" accept={imageAccept + ',video/mp4,video/quicktime'}
            hint="Ảnh tối đa 10 MB hoặc video MP4, MOV tối đa 200 MB." selection={draftFile} onFile={setDraftFile} />
          <Field label="Caption" hint={label ? `Bắt đầu bằng ${label}.` : 'Đặt nhãn quảng cáo ở đầu caption.'}>{(props) => <textarea {...props} className="control"
            value={caption} onChange={(e) => setCaption(e.currentTarget.value)} />}</Field>
          {label && <Button className="justify-self-start" onClick={async () => {
            const text = `${label} Mình đã thử món và muốn chia sẻ trải nghiệm tại quán.`;
            try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
            if (!caption) setCaption(text);
          }}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}Sao chép caption mẫu</Button>}
        </>}
      </Section>}
      {can('post_link') && <Section title="Link bài đăng"><Field label="Dán link bài đăng">{(props) => <input {...props} className="control" type="url"
        value={url} onChange={(e) => setUrl(e.currentTarget.value)} />}</Field></Section>}
      {can('submit_metrics') && <MetricsForm task={task} />}
      {result && <p className="border-t border-line pt-3 text-sm text-success" role="status">{result}</p>}
      <ErrorText error={clientError ?? posting.error ?? (decline || dispute ? undefined : mutation.error)} />
      {(can('accept') || can('start') || can('submit_draft') || can('post_link')) && <div className="task-sticky flex flex-wrap gap-2">
        {can('accept') && <Button variant="primary" className="flex-1" pending={mutation.isPending} onClick={() => simple('accept')}>Nhận việc</Button>}
        {can('decline') && <Button onClick={() => setDecline(true)}>Từ chối</Button>}
        {can('start') && <Button variant="primary" className="w-full" disabled={!experienced} pending={mutation.isPending} onClick={() => simple('start')}>Bắt đầu làm</Button>}
        {can('submit_draft') && <Button variant="primary" className="w-full" disabled={!draftFile || !caption.trim() || !experienced}
          pending={posting.isPending} onClick={submitDraft}>Nộp nháp</Button>}
        {can('post_link') && <Button variant="primary" className="w-full" disabled={!url.trim()} pending={posting.isPending}
          onClick={() => posting.mutate({ path: path + '/post-link', body: { version: task.version, url } })}>Nộp link bài đăng</Button>}
      </div>}
      {can('open_dispute') && <Button variant="ghost" className="justify-self-start" onClick={() => setDispute(true)}>Gửi khiếu nại</Button>}
      {!invitation && <Load loading={timeline.isLoading} error={timeline.error} retry={() => void timeline.refetch()}>
        {!!timeline.data?.length && <Section title="Lịch sử"><ol className="divide-y divide-line">{timeline.data.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
          <time className="mono text-muted">{dateTime(row.at)}</time><StatusBadge status={row.to} />{row.reason && <span>{row.reason}</span>}</li>)}</ol></Section>}
      </Load>}
    </div>
    <Modal open={decline} setOpen={setDecline} title="Từ chối lời mời" description="Lời mời này sẽ được chuyển cho người khác.">
      <ErrorText error={mutation.error} /><Button variant="primary" pending={mutation.isPending} onClick={() => simple('decline')}>Xác nhận từ chối</Button>
    </Modal>
    <Modal open={dispute} setOpen={setDispute} title="Gửi khiếu nại">
      <Field label="Lý do khiếu nại">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
      <ErrorText error={mutation.error} />
      <Button variant="primary" disabled={!reason.trim()} pending={mutation.isPending} onClick={() =>
        mutation.mutate({ path: path + '/disputes', body: { version: task.version, reason } },
          { onSuccess: () => { setDispute(false); setResult('Đã gửi khiếu nại cho vận hành.'); } })}>Gửi khiếu nại</Button>
    </Modal>
  </>;
}

function MetricsForm({ task }: { task: TaskView }) {
  const path = `/creator/tasks/${task.id}/metrics`;
  const query = useApi(path, z.array(metricScheduleSchema));
  const mutation = useApiAction();
  const [selected, setSelected] = useState('');
  const [views, setViews] = useState(0);
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState(0);
  const [shares, setShares] = useState(0);
  const [fileId, setFileId] = useState('');
  const available = query.data?.filter((row) => !row.snapshot && new Date(row.dueAt).getTime() <= Date.now()) ?? [];
  const formFields = [['Lượt xem', views, setViews], ['Lượt thích', likes, setLikes], ['Bình luận', comments, setComments], ['Chia sẻ', shares, setShares]] as const;
  return <Section title="Số liệu bài đăng">
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      <div className="grid gap-4">
        <ul className="divide-y divide-line">{query.data?.map((row) => <li key={row.checkpointHours} className="flex flex-wrap items-center justify-between gap-1 py-2 text-sm">
          <span>{row.checkpointHours} giờ · {dateTime(row.dueAt)}</span>
          <span className="text-muted">{row.snapshot ? `${integer(row.snapshot.views)} lượt xem · Nộp tay` : 'Chưa nộp'}</span>
        </li>)}</ul>
        {available.length ? <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate({ path, body: { checkpointHours: Number(selected), version: task.version, views, likes, comments, shares, fileId } },
            { onSuccess: () => { setSelected(''); setFileId(''); } });
        }}>
          <Field label="Mốc ghi số liệu">{(props) => <SelectControl label="Mốc ghi số liệu" {...props} required value={selected} onValueChange={(picked) => setSelected(picked)}>
            <option value="">Chọn mốc</option>{available.map((row) => <option key={row.checkpointHours} value={row.checkpointHours}>{row.checkpointHours} giờ</option>)}</SelectControl>}</Field>
          <div className="grid grid-cols-2 gap-3">{formFields.map(([label, value, set]) => <Field key={label} label={label}>{(props) => <input {...props}
            className="control" type="number" min="0" value={value} onChange={(e) => set(Number(e.currentTarget.value))} />}</Field>)}</div>
          <UploadField key={selected} label="Ảnh chụp số liệu" purpose="metrics" accept={imageAccept} hint={imageHint} selection={fileId} onFile={setFileId} />
          <ErrorText error={mutation.error} />
          <Button type="submit" variant="primary" disabled={selected === '' || !fileId} pending={mutation.isPending}>Nộp số liệu</Button>
        </form> : <p className="text-sm text-muted">Chưa có mốc mới cần nộp.</p>}
      </div>
    </Load>
  </Section>;
}
