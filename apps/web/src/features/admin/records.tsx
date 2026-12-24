'use client';

import { SelectControl } from '@/components/pickers';
import { channelTypeLabels, leadResponseSchema, metaResponseSchema, pageResponseSchema, sessionUserSchema, settingsResponseSchema, userStatusSchema, creatorTierSchema,
  type BusinessSettings, type Role } from '@campaign/shared';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, Pagination, Section, StatusBadge, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction, useSession } from '@/lib/use-api';
import messages from '@/messages/vi.json';

type Settings = z.infer<typeof settingsResponseSchema>;
type User = z.infer<typeof sessionUserSchema> & { version: number };
const userList = pageResponseSchema(sessionUserSchema.extend({ version: z.int().nonnegative() }));
const roles: Record<Role, string> = {
  admin: 'Quản trị', ops: 'Vận hành', finance: 'Tài chính', creator: 'Người sáng tạo', brand_owner: 'Chủ thương hiệu', brand_member: 'Thành viên thương hiệu',
};
const staff = ['ops', 'finance', 'admin'] as const;
const isStaff = (role: Role) => staff.some((item) => item === role);
const settingLabel: Record<keyof BusinessSettings, string> = {
  INVITE_TTL_HOURS: 'Hạn trả lời lời mời (giờ)',
  DEFAULT_ACCEPT_RATE: 'Tỷ lệ nhận dự kiến',
  REMINDER_BEFORE_DUE_HOURS: 'Nhắc trước hạn (giờ)',
  MAX_REVISIONS: 'Số lần sửa miễn phí mỗi bài',
  REVIEW_SLA_HOURS: 'Hạn duyệt bản nháp (giờ)',
  METRIC_CHECKPOINTS_HOURS: 'Các mốc nộp số liệu (giờ)',
  HOLD_DAYS: 'Số ngày giữ để rà soát',
  NEW_CREATOR_MAX_ACTIVE: 'Số việc cùng lúc của người mới',
  TRUSTED_MIN_APPROVED: 'Số việc đạt để lên hạng tin cậy',
  ANOMALY_VIEW_MULTIPLIER: 'Ngưỡng lượt xem bất thường',
  PLATFORM_FEE_RATE: 'Tỷ lệ phí nền tảng',
  TAX_WITHHOLDING_ENABLED: 'Bật khấu trừ thuế',
  VIDEO_IDEA_CREDITS: 'Credit cho một video',
  VIDEO_REVISION_CREDITS: 'Credit cho mỗi lần sửa thêm',
};

export function AdminSettings() {
  const query = useApi('/admin/settings', settingsResponseSchema);
  return <>
    <PageHeader title="Cấu hình" description="Giá trị nghiệp vụ được áp dụng ở backend." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <SettingForm initial={query.data} />}
    </Load>
  </>;
}

function SettingForm({ initial }: { initial: Settings }) {
  const [settings, setSettings] = useState(initial.business);
  const [checkpoints, setCheckpoints] = useState(initial.business.METRIC_CHECKPOINTS_HOURS.join(', '));
  const [meta, setMeta] = useState(JSON.stringify(initial.meta, null, 2));
  const [clientError, setClientError] = useState<unknown>();
  const action = useApiAction();
  return <form className="grid max-w-4xl gap-4" onSubmit={(event) => {
    event.preventDefault();
    setClientError(undefined);
    try {
      const body = settingsResponseSchema.safeParse({
        business: { ...settings, METRIC_CHECKPOINTS_HOURS: checkpoints.split(',').map((entry) => Number(entry.trim())) },
        meta: JSON.parse(meta),
      });
      if (!body.success) throw new Error('Kiểm tra lại cấu hình và danh mục.');
      action.mutate({ path: '/admin/settings', method: 'PUT', body: body.data });
    } catch (failure) { setClientError(failure); }
  }}>
    <Section title="Luật nghiệp vụ"><div className="grid gap-3 md:grid-cols-2">
      {(Object.entries(settings) as [keyof BusinessSettings, BusinessSettings[keyof BusinessSettings]][]).map(([key, value]) =>
        typeof value === 'boolean'
          ? <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={value} onChange={(event) => setSettings({ ...settings, [key]: event.currentTarget.checked })} />{settingLabel[key]}</label>
          : <Field key={key} label={settingLabel[key]}>{(props) => typeof value === 'number'
            ? <input {...props} className="control" type="number" min="0" step="any" value={value}
              onChange={(e) => setSettings({ ...settings, [key]: Number(e.currentTarget.value) })} />
            : <input {...props} className="control" value={checkpoints} onChange={(e) => setCheckpoints(e.currentTarget.value)} />}</Field>)}
    </div></Section>
    <Section title="Danh mục"><Field label="Danh mục kênh, khu vực, brief và nhãn quảng cáo" hint="Định dạng JSON.">{(props) =>
      <textarea {...props} className="control mono min-h-48" value={meta} onChange={(e) => setMeta(e.currentTarget.value)} />}</Field></Section>
    <ErrorText error={clientError ?? action.error} />
    {action.isSuccess && <p role="status" className="text-success">Đã lưu cấu hình.</p>}
    <Button variant="primary" type="submit" pending={action.isPending} className="justify-self-start">Lưu cấu hình</Button>
  </form>;
}

type Audit = { id: string; entity: string; entityId: string; actorId: string | null; to: string; from: string | null; at: string; reason?: string | null; rule?: string | null };
export function Audit() {
  const [page, setPage] = useState(1);
  const query = useApi<{ data: Audit[]; meta: { total: number } }>(`/admin/audit?page=${page}&pageSize=20`);
  return <>
    <PageHeader title="Nhật ký" description="Xem lịch sử thay đổi trạng thái và lý do quyết định." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.data.length ? <>
        <Table rows={query.data.data} keyOf={(row) => row.id} columns={[
          { label: 'Thời gian', render: (row) => <span className="mono">{dateTime(row.at)}</span> },
          { label: 'Đối tượng', render: (row) => <span>{entities[row.entity] ?? row.entity} · <span className="mono">{row.entityId.slice(0, 8)}</span></span> },
          { label: 'Thay đổi', render: (row) => <div className="flex flex-wrap items-center gap-1">{row.from && <><StatusBadge status={row.from} />→</>}<StatusBadge status={row.to} /></div> },
          { label: 'Người thực hiện', render: (row) => row.actorId ? <span className="mono">{row.actorId.slice(0, 8)}</span> : 'Hệ thống' },
          { label: 'Lý do', render: (row) => row.reason ?? '—' },
        ]} />
        <Pager page={page} total={query.data.meta.total} setPage={setPage} />
      </> : <Empty text="Chưa có sự kiện trong nhật ký." />}
    </Load>
  </>;
}

const entities: Record<string, string> = {
  campaign: 'Chiến dịch', task: 'Công việc', payment: 'Thanh toán', payout: 'Chi trả', refund: 'Hoàn tiền', dispute: 'Tranh chấp',
  brand_verification: 'Xác minh thương hiệu', creator_verification: 'Xác minh creator', user_status: 'Tài khoản',
  user_role: 'Vai trò', metric_flag: 'Cờ bất thường', appeal: 'Kháng nghị', creator_tier: 'Hạng người sáng tạo', brand: 'Thương hiệu',
  occasion: 'Dịp và mùa vụ', action_card: 'Thẻ việc',
};

export function Pager({ page, total, setPage, pageSize = 20 }: { page: number; total: number; setPage: (page: number) => void; pageSize?: number }) {
  return <Pagination page={page} total={total} pageSize={pageSize} onPage={setPage} />;
}

export function Leads() {
  const query = useApi('/admin/leads', z.array(leadResponseSchema));
  const meta = useApi('/meta', metaResponseSchema);
  return <>
    <PageHeader title="Liên hệ tư vấn" description="Các yêu cầu được gửi từ trang công khai." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Doanh nghiệp', render: (row) => <><strong>{row.business}</strong><br />{row.name}</> },
        { label: 'Liên hệ', render: (row) => row.contact },
        { label: 'Kênh, ngành', render: (row) => row.channelType
          ? <>{channelTypeLabels[row.channelType]}<br />{meta.data?.industries.find((item) => item.id === row.industry)?.label ?? row.industry}</>
          : `${row.branchCount ?? '?'} chi nhánh` },
        { label: 'Nhu cầu', render: (row) => row.need },
        { label: 'Nhận lúc', render: (row) => dateTime(row.createdAt) },
      ]} /> : <Empty text="Chưa có yêu cầu liên hệ tư vấn." />}
    </Load>
  </>;
}

export function Users() {
  const session = useSession();
  const admin = session.data?.user.role === 'admin';
  const [page, setPage] = useState(1);
  const query = useApi(`/admin/users?page=${page}&pageSize=20`, userList);
  const action = useApiAction();
  const [edit, setEdit] = useState<{ mode: 'status' | 'tier' | 'role'; row: User }>();
  const [adding, setAdding] = useState(false);
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  function open(mode: 'status' | 'tier' | 'role', row: User) {
    action.reset(); setEdit({ mode, row }); setReason(''); setValue(mode === 'tier' ? 'new' : row[mode]);
  }
  return <>
    <PageHeader title="Người dùng" description="Quản lý hạn chế, vai trò nội bộ và hạng người sáng tạo."
      action={admin && <Button variant="primary" onClick={() => { action.reset(); setName(''); setEmail(''); setValue('ops'); setAdding(true); }}>Tạo tài khoản nội bộ</Button>} />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.data.length ? <>
        <Table rows={query.data.data} keyOf={(row) => row.id} columns={[
          { label: 'Tên', render: (row) => <>{row.name}<br /><small className="text-muted">{row.email ?? row.phone}</small></> },
          { label: 'Vai trò', render: (row) => roles[row.role] },
          { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
          { label: 'Thao tác', render: (row) => row.id !== session.data?.user.id && <div className="flex flex-wrap gap-1">
            {(admin || !isStaff(row.role)) && <Button onClick={() => open('status', row)}>Đổi trạng thái</Button>}
            {row.role === 'creator' && <Button onClick={() => open('tier', row)}>Đổi hạng</Button>}
            {admin && isStaff(row.role) && <Button onClick={() => open('role', row)}>Đổi vai trò</Button>}
          </div> },
        ]} />
        <Pager page={page} setPage={setPage} total={query.data.meta.total} />
      </> : <Empty text="Chưa có người dùng trong danh sách." />}
    </Load>
    <div className="mt-5"><Appeals /></div>
    <Modal open={!!edit || adding} setOpen={(open) => { if (!open) { setEdit(undefined); setAdding(false); } }}
      title={adding ? 'Tạo tài khoản nội bộ' : edit?.mode === 'role' ? 'Đổi vai trò' : edit?.mode === 'tier' ? 'Đổi hạng' : 'Đổi trạng thái'}>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        if (adding) action.mutate({ path: '/admin/users', body: { email, name, role: value } }, { onSuccess: () => setAdding(false) });
        if (edit) action.mutate({ path: `/admin/users/${edit.row.id}/${edit.mode}`, method: 'PATCH',
          body: { [edit.mode]: value, version: edit.row.version, reason } }, { onSuccess: () => setEdit(undefined) });
      }}>
        {adding && <><Field label="Tên">{(props) => <input {...props} className="control" required value={name} onChange={(e) => setName(e.currentTarget.value)} />}</Field>
          <Field label="Email">{(props) => <input {...props} className="control" type="email" required value={email} onChange={(e) => setEmail(e.currentTarget.value)} />}</Field></>}
        <Field label={adding || edit?.mode === 'role' ? 'Vai trò' : edit?.mode === 'tier' ? 'Hạng' : 'Trạng thái'}>{(props) =>
          <SelectControl label="Chọn giá trị" {...props} value={value} onValueChange={(picked) => setValue(picked)}>
            {adding || edit?.mode === 'role' ? staff.map((role) => <option key={role} value={role}>{roles[role]}</option>) :
              edit?.mode === 'tier' ? creatorTierSchema.options.map((tier) => <option key={tier} value={tier}>{{ new: 'Mới', trusted: 'Tin cậy', priority: 'Ưu tiên' }[tier]}</option>) :
                userStatusSchema.options.map((status) => <option key={status} value={status}>{messages.status[status]}</option>)}
          </SelectControl>}</Field>
        {!adding && <Field label="Lý do">{(props) => <textarea {...props} className="control" required value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>}
        <ErrorText error={action.error} /><Button type="submit" variant="primary" pending={action.isPending}>Lưu thay đổi</Button>
      </form>
    </Modal>
  </>;
}

type Appeal = { id: string; reason: string; status: string; version: number; userId: string };
function Appeals() {
  const query = useApi<Appeal[]>('/admin/appeals');
  const action = useApiAction();
  const [active, setActive] = useState<Appeal>();
  const [reason, setReason] = useState('');
  const [accepted, setAccepted] = useState(false);
  return <Section title="Kháng nghị tài khoản">
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Người gửi', render: (row) => <span className="mono">{row.userId.slice(0, 8)}</span> },
        { label: 'Lý do', render: (row) => row.reason },
        { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
        { label: 'Thao tác', render: (row) => row.status === 'open' && <Button onClick={() => {
          setActive(row); setReason(''); setAccepted(false); action.reset();
        }}>Xử lý</Button> },
      ]} /> : <p className="text-sm text-muted">Chưa có kháng nghị.</p>}
    </Load>
    <Modal open={!!active} setOpen={(open) => { if (!open) setActive(undefined); }} title="Xử lý kháng nghị">
      <label className="flex items-center gap-2"><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.currentTarget.checked)} />Chấp nhận và gỡ hạn chế</label>
      <Field label="Lý do">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
      <ErrorText error={action.error} />
      <Button variant="primary" disabled={!reason.trim()} pending={action.isPending} onClick={() => active && action.mutate({
        path: `/admin/appeals/${active.id}/resolve`, body: { version: active.version, accepted, reason },
      }, { onSuccess: () => setActive(undefined) })}>Xác nhận</Button>
    </Modal>
  </Section>;
}
