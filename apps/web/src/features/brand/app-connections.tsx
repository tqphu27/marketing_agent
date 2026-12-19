'use client';

import { brandMcpOverviewSchema, brandMcpTokenInputSchema } from '@campaign/shared';
import { useState } from 'react';
import { Button, Empty, ErrorText, Field, Load, Section, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

/**
 * Connections that let another app of the owner's read the posts the team has delivered (plan 9.10b): script, caption,
 * hashtags and the brief for filming. Read only; the owner makes and revokes them here.
 */
export function AppConnections() {
  const overview = useApi('/brand/mcp-connections', brandMcpOverviewSchema);
  const create = useApiAction<{ id: string; token: string }>();
  const revoke = useApiAction();
  const [name, setName] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const data = overview.data;
  const live = data?.tokens.filter((row) => !row.revokedAt) ?? [];
  const valid = brandMcpTokenInputSchema.safeParse({ name }).success;
  return <Section title="Kết nối ứng dụng">
    <p className="mb-4 text-sm text-muted">Cho một ứng dụng khác của bạn đọc các bài đội đã giao: kịch bản, caption, hashtag và hướng dẫn quay dựng, để bạn tự thêm thắt hoặc dựng video.
      Ứng dụng chỉ đọc được các bài của thương hiệu này. Không viết, sửa, duyệt hay đăng bài được từ đó; muốn sửa bài, bạn nhắn đội như thường lệ.</p>
    <Load loading={overview.isLoading} error={overview.error} retry={() => void overview.refetch()}>
      {data && !data.enabled && <Empty text="Tính năng này chưa mở. Khi mở, bạn sẽ tạo kết nối ở đây." />}
      {data?.enabled && <>
        {made && <div className="mcp-made">
          <p className="text-sm font-medium">Mã kết nối mới, chỉ hiện một lần:</p>
          <p className="mono text-sm">{made}</p>
          <p className="text-sm text-muted">Địa chỉ: <span className="mono">{data.url}</span></p>
          <p className="text-sm text-muted">Dán địa chỉ và mã này vào ứng dụng của bạn. Mã đi kèm mỗi yêu cầu dưới dạng Authorization: Bearer.</p>
          <button type="button" className="inline-link text-sm" onClick={() => setMade(null)}>Đã lưu mã</button>
        </div>}
        {live.length ? <Table rows={live} keyOf={(row) => row.id} columns={[
          { label: 'Tên', render: (row) => <><span className="font-medium">{row.name}</span> <span className="mono text-sm text-muted">{row.prefix}…</span></> },
          { label: 'Dùng lần cuối', render: (row) => (row.lastUsedAt ? dateTime(row.lastUsedAt) : 'Chưa dùng') },
          { label: 'Thao tác', render: (row) => <Button variant="ghost" pending={revoke.isPending} onClick={() => revoke.mutate({ path: `/brand/mcp-connections/${row.id}/revoke` })}>Thu hồi</Button> },
        ]} /> : <Empty text="Chưa có kết nối nào." />}
        <form className="lesson-form-row mt-4" onSubmit={(event) => {
          event.preventDefault();
          create.mutate({ path: '/brand/mcp-connections', body: { name: name.trim() } }, { onSuccess: (result) => { setMade(result.token); setName(''); } });
        }}>
          <Field label="Tên kết nối" hint='Ví dụ: "Máy tính của mình".'>{(props) => <input {...props} className="control mcp-name" maxLength={80} value={name} onChange={(event) => setName(event.currentTarget.value)} />}</Field>
          <Button type="submit" variant="primary" pending={create.isPending} disabled={!valid}>Tạo kết nối</Button>
        </form>
        <ErrorText error={create.error ?? revoke.error} />
      </>}
    </Load>
  </Section>;
}
