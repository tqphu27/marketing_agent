'use client';

import { billingSchema } from '@campaign/shared';
import { Empty, LinkButton, Load, PageHeader, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { useBrandId } from './use-brand';

/**
 * Spec 3 screens: billing reads the credit book. Plan and results live in insights.tsx, content and library in media.tsx.
 */
const openChat = <LinkButton href="/brand" variant="primary">Mở chat</LinkButton>;

const entryTypes: Record<string, string> = { topup: 'Nạp', hold: 'Giữ', charge: 'Trừ', release: 'Trả lại', refund: 'Hoàn' };
const credits = new Intl.NumberFormat('vi-VN');

export function BillingScreen() {
  const brandId = useBrandId();
  const billing = useApi(`/brands/${brandId.data}/billing`, billingSchema, Boolean(brandId.data));
  return <>
    <PageHeader title="Chi phí" compact />
    <Load loading={brandId.isLoading || billing.isLoading} error={brandId.error ?? billing.error} retry={() => void billing.refetch()}>
      {billing.data && <>
        <div className="ai-billing-balance">
          <span>Số dư hiện có</span>
          <strong>{credits.format(billing.data.balance)} credit</strong>
          <small>Khi cần thêm, thẻ nạp credit sẽ hiện trong chat.</small>
        </div>
        {billing.data.entries.length ? <Table rows={billing.data.entries} keyOf={(row) => row.id} columns={[
          { label: 'Thời gian', render: (row) => dateTime(row.createdAt) },
          { label: 'Loại', render: (row) => entryTypes[row.type] ?? row.type },
          { label: 'Credit', numeric: true, render: (row) => `${row.credits > 0 ? '+' : ''}${credits.format(row.credits)}` },
          { label: 'Số dư sau', numeric: true, render: (row) => credits.format(row.balanceAfter) },
          { label: 'Ghi chú', render: (row) => row.note ?? '—' },
        ]} /> : <Empty text="Chưa có giao dịch credit nào." action={openChat} />}
      </>}
    </Load>
  </>;
}

export { ResultsScreen } from './insights';
export { PlanScreen } from './plan';
export { ContentScreen, LibraryScreen } from './media';
