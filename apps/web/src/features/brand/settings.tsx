'use client';

import { SelectControl } from '@/components/pickers';
import { brandMemberSchema, brandResponseSchema, branchResponseSchema, paymentResponseSchema } from '@campaign/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { UploadField, imageAccept } from '@/components/forms';
import { Button, Empty, ErrorText, Field, Load, Modal, PageHeader, Section, StatusBadge, Table, TabStrip } from '@/components/ui';
import { creatorMarket } from '@/lib/features';
import { money } from '@/lib/format';
import { chooseBrand } from '@/lib/brand-choice';
import { AppConnections } from './app-connections';
import { AutoPlanSettings } from './auto-approve';
import { BrandLinks } from './brand-links';
import { BrandFilterMenu, useBrandChoice } from './brand-switch';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';

type Brand = z.infer<typeof brandResponseSchema>;
type Branch = z.infer<typeof branchResponseSchema>;

export function BrandSettings({ onboarding = false }: { onboarding?: boolean }) {
  const [tab, setTab] = useState('profile');
  const session = useSession();
  const isOwner = session.data?.user.role === 'brand_owner';
  const profile = useApi('/brand/profile', brandResponseSchema);
  // Settings act on one brand at a time: the one chosen here, sent with every /brand/* call.
  const choice = useBrandChoice(!onboarding);
  // Verification and payment history belong to the creator marketplace; its API is off with the flag.
  const groups = [{ id: 'profile', label: creatorMarket ? 'Pháp lý' : 'Thương hiệu' }, { id: 'branches', label: 'Chi nhánh' }, { id: 'approval', label: 'Kế hoạch' },
    ...(isOwner ? [{ id: 'members', label: 'Thành viên' }, { id: 'links', label: 'Liên kết thương hiệu' }, { id: 'apps', label: 'Kết nối ứng dụng' }] : []), ...(creatorMarket ? [{ id: 'payments', label: 'Thanh toán' }] : [])];
  return <div className="max-w-3xl">
    <PageHeader title={onboarding ? 'Thiết lập thương hiệu' : 'Cài đặt'} description={onboarding ? 'Thêm hồ sơ doanh nghiệp để vận hành xác minh.' : undefined}
      action={!onboarding && <BrandFilterMenu brands={choice.brands} value={choice.chosen} onChange={(id) => chooseBrand(id)} allowAll={false} />} />
    {!onboarding && <TabStrip items={groups} value={tab} onChange={setTab} label="Các mục cài đặt" />}
    {tab === 'profile' && <Load loading={profile.isLoading} error={profile.error} retry={() => void profile.refetch()}>
      {profile.data && <ProfileForm key={profile.data.version} brand={profile.data} />}
    </Load>}
    {(tab === 'branches' || onboarding) && <Branches />}
    {tab === 'approval' && choice.chosen && <AutoPlanSettings key={choice.chosen} brandId={choice.chosen} />}
    {tab === 'members' && isOwner && <Members />}
    {tab === 'links' && isOwner && choice.chosen && <BrandLinks key={choice.chosen} brandId={choice.chosen} />}
    {tab === 'apps' && isOwner && <AppConnections />}
    {tab === 'payments' && <Payments />}
  </div>;
}

function ProfileForm({ brand }: { brand: Brand }) {
  const meta = useMeta();
  const [name, setName] = useState(brand.name);
  const [legalName, setLegalName] = useState(brand.legalName ?? '');
  const [taxCode, setTaxCode] = useState(brand.taxCode ?? '');
  const [industry, setIndustry] = useState(brand.industry);
  const [fileId, setFileId] = useState('');
  const update = useApiAction();
  const verify = useApiAction();
  const allowVerify = creatorMarket && ['draft', 'rejected'].includes(brand.verificationStatus);
  return <div className="mb-4 grid gap-4">
    <Section title={creatorMarket ? 'Hồ sơ doanh nghiệp' : 'Tên và ngành'} action={creatorMarket && <StatusBadge status={brand.verificationStatus} />}>
      <form className="grid max-w-lg gap-4" onSubmit={(event) => {
        event.preventDefault();
        update.mutate({ path: '/brand/profile', method: 'PUT', body: { name, legalName: legalName || null, taxCode: taxCode || null, industry, version: brand.version } });
      }}>
        <Field label="Tên thương hiệu">{(props) => <input {...props} className="control" value={name} required onChange={(e) => setName(e.currentTarget.value)} />}</Field>
        {creatorMarket && <><Field label="Tên pháp lý">{(props) => <input {...props} className="control" value={legalName} onChange={(e) => setLegalName(e.currentTarget.value)} />}</Field>
        <Field label="Mã số thuế">{(props) => <input {...props} className="control" value={taxCode} onChange={(e) => setTaxCode(e.currentTarget.value)} />}</Field></>}
        <Field label="Ngành hoạt động">{(props) => <SelectControl label="Ngành hoạt động" {...props} value={industry} onValueChange={(picked) => setIndustry(picked)}>
          {meta.data?.industries.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</SelectControl>}</Field>
        <ErrorText error={update.error} />
        <Button type="submit" variant="primary" className="justify-self-start" pending={update.isPending}>Lưu hồ sơ</Button>
      </form>
    </Section>
    {allowVerify && <Section title="Xác minh doanh nghiệp">
      <p className="mb-3 text-sm text-muted">Xác minh giả lập, vận hành duyệt thủ công. Lưu tên pháp lý và mã số thuế trước khi gửi.</p>
      <UploadField label="Giấy tờ doanh nghiệp" purpose="brand_verification" accept={imageAccept + ',application/pdf'}
        hint="Ảnh JPEG, PNG, WebP hoặc PDF, tối đa 10 MB." selection={fileId} onFile={setFileId} />
      <div className="mt-3"><ErrorText error={verify.error} /></div>
      <Button className="mt-3" disabled={!fileId || !brand.legalName || !brand.taxCode} pending={verify.isPending}
        onClick={() => verify.mutate({ path: '/brand/verification', body: { version: brand.version, fileIds: [fileId] } })}>Gửi xác minh</Button>
    </Section>}
  </div>;
}

function Branches() {
  const branches = useApi('/brand/branches', z.array(branchResponseSchema));
  const meta = useMeta();
  const action = useApiAction();
  const [editing, setEditing] = useState<Branch | null>(null);
  const [deleting, setDeleting] = useState<Branch | null>(null);
  const create = () => setEditing({ id: '', name: '', address: '', areaCode: meta.data?.areas[0]?.id ?? '' });
  return <Section title="Chi nhánh" action={<Button onClick={create}><Plus className="size-4" />Thêm chi nhánh</Button>}>
    <Load loading={branches.isLoading} error={branches.error} retry={() => void branches.refetch()}>
      {branches.data?.length ? <Table rows={branches.data} keyOf={(row) => row.id} columns={[
        { label: 'Chi nhánh', render: (row) => row.name },
        { label: 'Địa chỉ', render: (row) => row.address },
        { label: 'Thao tác', render: (row) => <div className="flex flex-wrap gap-1"><Button variant="ghost" onClick={() => setEditing(row)}>Sửa</Button>
          <Button variant="destructive" onClick={() => setDeleting(row)}>Xoá</Button></div> },
      ]} /> : <Empty text={creatorMarket ? 'Chưa có chi nhánh. Thêm chi nhánh để tạo chiến dịch.' : 'Chưa có địa chỉ nào. Thêm địa chỉ để bài viết nhắc đúng nơi khách tìm đến.'} />}
    </Load>
    <Modal open={!!editing} setOpen={(open) => { if (!open) { setEditing(null); action.reset(); } }} title={editing?.id ? 'Sửa chi nhánh' : 'Thêm chi nhánh'}>
      {editing && <form className="grid max-w-lg gap-4" onSubmit={(event) => {
        event.preventDefault();
        action.mutate({ path: '/brand/branches' + (editing.id ? '/' + editing.id : ''), method: editing.id ? 'PATCH' : 'POST', body: editing },
          { onSuccess: () => setEditing(null) });
      }}>
        <Field label="Tên chi nhánh">{(props) => <input {...props} className="control" required value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.currentTarget.value })} />}</Field>
        <Field label="Địa chỉ">{(props) => <input {...props} className="control" required value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.currentTarget.value })} />}</Field>
        <Field label="Khu vực">{(props) => <SelectControl label="Khu vực" {...props} value={editing.areaCode} onValueChange={(picked) => setEditing({ ...editing, areaCode: picked })}>
          {meta.data?.areas.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
        <ErrorText error={action.error} />
        <Button variant="primary" type="submit" pending={action.isPending}>Lưu chi nhánh</Button>
      </form>}
    </Modal>
    <Modal open={!!deleting} setOpen={(open) => { if (!open) { setDeleting(null); action.reset(); } }} title="Xoá chi nhánh"
      description={deleting ? `Bạn muốn xoá ${deleting.name}?` : undefined}>
      <ErrorText error={action.error} />
      <Button variant="primary" pending={action.isPending} onClick={() => deleting && action.mutate({
        path: `/brand/branches/${deleting.id}`, method: 'DELETE',
      }, { onSuccess: () => setDeleting(null) })}>Xác nhận xoá</Button>
    </Modal>
  </Section>;
}

function Members() {
  const members = useApi('/brand/members', z.array(brandMemberSchema));
  const [email, setEmail] = useState('');
  const [removing, setRemoving] = useState<z.infer<typeof brandMemberSchema> | null>(null);
  const action = useApiAction();
  return <Section title="Thành viên">
    <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault();
      action.mutate({ path: '/brand/members', body: { email } }, { onSuccess: () => setEmail('') }); }}>
      <Field label="Email thành viên">{(props) => <input {...props} type="email" className="control" required value={email} onChange={(e) => setEmail(e.currentTarget.value)} />}</Field>
      <Button type="submit" variant="primary" pending={action.isPending}>Thêm thành viên</Button>
    </form>
    <ErrorText error={removing ? undefined : action.error} />
    <Load loading={members.isLoading} error={members.error} retry={() => void members.refetch()}>
      {members.data?.length ? <Table rows={members.data} keyOf={(row) => row.id} columns={[
        { label: 'Tên', render: (row) => row.name }, { label: 'Email', render: (row) => row.email },
        { label: 'Vai trò', render: (row) => row.role === 'brand_owner' ? 'Chủ thương hiệu' : 'Thành viên' },
        { label: 'Thao tác', render: (row) => row.role === 'brand_member' && <Button variant="destructive" onClick={() => setRemoving(row)}>Gỡ thành viên</Button> },
      ]} /> : <Empty text="Chưa có thành viên." />}
    </Load>
    <Modal open={!!removing} setOpen={(open) => { if (!open) setRemoving(null); }} title="Gỡ thành viên" description={removing?.name}>
      <ErrorText error={action.error} /><Button variant="primary" pending={action.isPending} onClick={() => removing && action.mutate({
        path: `/brand/members/${removing.id}`, method: 'DELETE',
      }, { onSuccess: () => setRemoving(null) })}>Xác nhận gỡ</Button>
    </Modal>
  </Section>;
}

function Payments() {
  const query = useApi('/brand/payments', z.array(paymentResponseSchema));
  return <Section title="Lịch sử thanh toán giả lập">
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Mã tham chiếu', render: (row) => <span className="mono">{row.reference}</span> },
        { label: 'Số tiền', render: (row) => money(row.amount) },
        { label: 'Trạng thái', render: () => 'Đã thanh toán · giả lập' },
      ]} /> : <Empty text="Chưa có thanh toán." />}
    </Load>
  </Section>;
}
