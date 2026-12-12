'use client';

import { SelectControl } from '@/components/pickers';
import { creatorProfileResponseSchema, payoutResponseSchema, type CreatorInput } from '@campaign/shared';
import Link from 'next/link';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Empty, ErrorText, Field, Load, LinkButton, PageHeader, Section, StatusBadge, Table, TabStrip } from '@/components/ui';
import { dateTime, money } from '@/lib/format';
import { useApi, useApiAction, useMeta, useSession } from '@/lib/use-api';

const tiers = { new: 'Mới', trusted: 'Tin cậy', priority: 'Ưu tiên' };
type Profile = z.infer<typeof creatorProfileResponseSchema>;

export function CreatorProfile({ onboarding = false }: { onboarding?: boolean }) {
  const query = useApi('/creator/profile', creatorProfileResponseSchema);
  return <>
    <PageHeader title={onboarding ? 'Thiết lập hồ sơ' : 'Hồ sơ'} description="Cập nhật khu vực, kênh và thông tin nhận việc." />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <ProfileForm key={query.data.version} profile={query.data} />}
    </Load>
  </>;
}

function ProfileForm({ profile }: { profile: Profile }) {
  const meta = useMeta();
  const session = useSession();
  const update = useApiAction();
  const verify = useApiAction();
  const appeal = useApiAction();
  const [area, setArea] = useState(profile.areaCode ?? '');
  const [interests, setInterests] = useState(profile.interests.join(', '));
  const [lastFour, setLastFour] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [accounts, setAccounts] = useState<CreatorInput['accounts']>(profile.channels);
  const [reason, setReason] = useState('');
  const acceptChannels = meta.data?.channels ?? [];
  const allowVerify = ['draft', 'rejected'].includes(profile.verificationStatus);
  function alter(index: number, values: Partial<CreatorInput['accounts'][number]>) {
    setAccounts(accounts.map((item, i) => i === index ? { ...item, ...values } : item));
  }

  return <div className="grid gap-4">
    <Section title="Mức độ tin cậy" action={<StatusBadge status={profile.verificationStatus} />}>
      <dl className="grid grid-cols-3 gap-3">{[['Hạng', tiers[profile.tier]], ['Đúng hạn', `${Math.round(profile.onTimeRate * 100)}%`], ['Tỷ lệ đạt', `${Math.round(profile.passRate * 100)}%`]].map(([label, value]) =>
        <div className="stat-tile" key={label}><dt className="text-xs text-muted">{label}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}</dl>
    </Section>
    <Section title="Thông tin nhận việc">
      <form className="grid max-w-lg gap-4" onSubmit={(event) => {
        event.preventDefault();
        update.mutate({ path: '/creator/profile', method: 'PUT', body: {
          version: profile.version, areaCode: area || null,
          interests: interests.split(',').map((value) => value.trim()).filter(Boolean), accounts,
          ...(lastFour ? { payoutLastFour: lastFour } : {}),
        } });
      }}>
        <Field label="Khu vực">{(props) => <SelectControl label="Khu vực" {...props} value={area} onValueChange={(picked) => setArea(picked)}>
          <option value="">Chọn khu vực</option>{meta.data?.areas.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</SelectControl>}</Field>
        <Field label="Sở thích ăn uống" hint="Phân tách bằng dấu phẩy.">{(props) => <input {...props} className="control" value={interests} onChange={(e) => setInterests(e.currentTarget.value)} />}</Field>
        <Field label="Bốn số cuối tài khoản nhận tiền" hint={profile.payoutAccountMasked ? `Đã lưu ${profile.payoutAccountMasked}` : 'Ứng dụng chỉ lưu bốn số cuối.'}>{(props) =>
          <input {...props} className="control" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={lastFour}
            onChange={(e) => setLastFour(e.currentTarget.value.replace(/\D/g, ''))} />}</Field>
        {accounts.map((item, index) => <div key={index} className="grid gap-3 border-t border-line pt-4">
          <Field label="Kênh">{(props) => <SelectControl label="Kênh" {...props} value={item.channel} onValueChange={(picked) => alter(index, { channel: picked })}>
            {acceptChannels.map((channel) => <option key={channel.id} value={channel.id}>{channel.label}</option>)}</SelectControl>}</Field>
          <Field label="Link kênh">{(props) => <input {...props} className="control" type="url" required value={item.url} onChange={(e) => alter(index, { url: e.currentTarget.value })} />}</Field>
          <Field label="Số người theo dõi">{(props) => <input {...props} className="control" type="number" min="0" value={item.followersDeclared} onChange={(e) => alter(index, { followersDeclared: Number(e.currentTarget.value) })} />}</Field>
          <Button className="justify-self-start" variant="destructive" onClick={() => setAccounts(accounts.filter((_, i) => index !== i))}>Gỡ kênh</Button>
        </div>)}
        <Button className="justify-self-start" onClick={() => setAccounts([...accounts, { channel: acceptChannels[0]?.id ?? '', url: '', followersDeclared: 0 }])}>Thêm kênh</Button>
        <ErrorText error={update.error} /><Button type="submit" variant="primary" pending={update.isPending}>Lưu hồ sơ</Button>
      </form>
    </Section>
    {allowVerify && <Section title="Xác minh danh tính">
      <p className="mb-3 text-sm text-muted">Xác minh giả lập, vận hành duyệt thủ công. Hãy lưu khu vực và ít nhất một kênh.</p>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.currentTarget.checked)} />
        Tôi đồng ý điều khoản tham gia và sẽ công khai nhãn quảng cáo.</label>
      <ErrorText error={verify.error} /><Button className="mt-2" disabled={!accepted || !profile.areaCode || !profile.channels.length} pending={verify.isPending}
        onClick={() => verify.mutate({ path: '/creator/verification', body: { version: profile.version, acceptedTerms: true } })}>Gửi xác minh</Button>
    </Section>}
    {session.data?.user.status === 'restricted' && <Section title="Kháng nghị hạn chế tài khoản">
      <Field label="Lý do">{(props) => <textarea {...props} className="control" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}</Field>
      <ErrorText error={appeal.error} />
      {appeal.isSuccess ? <p className="mt-2 text-success">Đã gửi kháng nghị.</p> : <Button className="mt-2" disabled={!reason.trim()} pending={appeal.isPending}
        onClick={() => appeal.mutate({ path: '/appeals', body: { reason } })}>Gửi kháng nghị</Button>}
    </Section>}
  </div>;
}

const groups = [{ id: 'reconciling', label: 'Chờ đối soát' }, { id: 'ready', label: 'Chờ chi' }, { id: 'paid', label: 'Đã trả' }] as const;

export function Earnings() {
  const [status, setStatus] = useState<(typeof groups)[number]['id']>('reconciling');
  const reconciling = useApi('/creator/earnings?status=reconciling', z.array(payoutResponseSchema));
  const ready = useApi('/creator/earnings?status=ready', z.array(payoutResponseSchema));
  const paid = useApi('/creator/earnings?status=paid', z.array(payoutResponseSchema));
  const byGroup = { reconciling, ready, paid };
  const query = byGroup[status];
  const total = (rows?: { net: number }[]) => rows?.reduce((sum, row) => sum + row.net, 0) ?? 0;
  return <>
    <PageHeader title="Thu nhập" description="Theo dõi các khoản thu từ công việc đã đăng. Chi trả ở chế độ giả lập." />
    <dl className="earnings-summary">{groups.map((group) => <div key={group.id}>
      <dt>{group.label}</dt><dd className="mono">{money(total(byGroup[group.id].data))}</dd></div>)}</dl>
    <TabStrip items={groups.map((group) => ({ id: group.id, label: group.label, count: byGroup[group.id].data?.length }))} value={status} onChange={setStatus} label="Trạng thái thu nhập" />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data?.length ? <Table rows={query.data} keyOf={(row) => row.id} columns={[
        { label: 'Chiến dịch', render: (row) => <Link className="inline-link" href={`/creator/earnings/${row.id}`}>{row.campaignName}</Link> },
        { label: 'Thực nhận', numeric: true, render: (row) => <span className="mono">{money(row.net)}</span> },
        { label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} /> },
      ]} /> : <Empty text={status === 'paid' ? 'Chưa có khoản nào được trả.' : 'Chưa có khoản thu ở trạng thái này. Khoản thu xuất hiện sau khi bài đăng đạt yêu cầu.'}
        action={<LinkButton href="/creator/tasks">Xem việc của tôi</LinkButton>} />}
    </Load>
  </>;
}

export function EarningDetail({ id }: { id: string }) {
  const query = useApi(`/creator/earnings/${id}`, payoutResponseSchema);
  return <>
    <PageHeader title="Chi tiết khoản thu" back="/creator/earnings" />
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {query.data && <Section title={query.data.campaignName} action={<StatusBadge status={query.data.status} />}>
        <dl className="grid grid-cols-[1fr_auto] gap-2 text-sm">
          <dt>Thù lao gộp</dt><dd className="mono">{money(query.data.gross)}</dd>
          <dt>Thuế đã khấu trừ</dt><dd className="mono">{money(query.data.taxWithheld)}</dd>
          <dt>Thực nhận</dt><dd className="mono font-semibold">{money(query.data.net)}</dd>
          <dt>Thời gian xác nhận</dt><dd>{dateTime(query.data.paidAt)}</dd>
        </dl><p className="mt-3 text-sm text-muted">Chi trả giả lập{query.data.reference ? ` · ${query.data.reference}` : ''}</p>
      </Section>}
    </Load>
  </>;
}
