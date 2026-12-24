'use client';

import { billingSchema } from '@campaign/shared';
import { Empty, Load, PageHeader, Table } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { usePathname, useRouter } from 'next/navigation';
import { BillingOrders, BillingPurchase } from './billing';
import { BrandFilter, useBrandQueries, useBrandScope } from '@/features/brand/brand-switch';

/**
 * Spec 3 screens: billing sells packages and reads the credit book. Plan and results live in insights.tsx, content and library in media.tsx.
 */
const entryTypes: Record<string, string> = { topup: 'Nạp', hold: 'Giữ', charge: 'Trừ', release: 'Trả lại', refund: 'Hoàn' };
const credits = new Intl.NumberFormat('vi-VN');

/** Credit is kept per brand: with every brand in view, one balance per brand; one brand shows its credit book. */
export function BillingScreen({ brand, order }: { brand?: string; order?: string }) {
  const scope = useBrandScope(brand);
  const router = useRouter();
  const pathname = usePathname();
  const brandId = scope.tagged ? undefined : scope.ids[0];
  const openOrder = (id: string | null) => brandId && router.replace(`${pathname}?${new URLSearchParams({ brand: brandId, ...(id ? { order: id } : {}) })}`, { scroll: id !== null });
  const books = useBrandQueries(scope.ids, (id) => `/brands/${id}/billing`, billingSchema);
  const billing = { data: scope.tagged ? undefined : books.results[0]?.data };
  return <>
    <PageHeader title="Chi phí" compact />
    <BrandFilter place="row" brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
    {scope.tagged && <Load loading={scope.list.isLoading || books.isLoading} error={books.error} retry={books.refetch}>
      <Table rows={books.results} keyOf={(row) => row.brandId} columns={[
        { label: 'Thương hiệu', render: (row) => <button type="button" className="inline-link" onClick={() => scope.setBrand(row.brandId)}>{scope.nameOf(row.brandId)}</button> },
        { label: 'Số dư', numeric: true, render: (row) => `${credits.format(row.data.balance)} credit` },
        { label: 'Giao dịch gần nhất', render: (row) => row.data.entries[0] ? dateTime(row.data.entries[0].createdAt) : '—' },
      ]} />
      <p className="ai-muted ai-kpi-note">Credit tính riêng cho từng thương hiệu. Chọn một thương hiệu để mua thêm hoặc xem các giao dịch.</p>
    </Load>}
    {!scope.tagged && <Load loading={scope.list.isLoading || books.isLoading} error={scope.list.error ?? books.error} retry={books.refetch}>
      {billing.data && <>
        <div className="ai-billing-balance">
          <span>Số dư hiện có</span>
          <strong>{credits.format(billing.data.balance)} credit</strong>
        </div>
        {brandId && <>
          <BillingPurchase key={brandId} brandId={brandId} orderId={order} openOrder={openOrder} />
          <BillingOrders brandId={brandId} openOrder={openOrder} />
        </>}
        <h2 className="ai-section-title">Sổ credit</h2>
        {billing.data.entries.length ? <Table rows={billing.data.entries} keyOf={(row) => row.id} columns={[
          { label: 'Thời gian', render: (row) => dateTime(row.createdAt) },
          { label: 'Loại', render: (row) => entryTypes[row.type] ?? row.type },
          { label: 'Credit', numeric: true, render: (row) => `${row.credits > 0 ? '+' : ''}${credits.format(row.credits)}` },
          { label: 'Số dư sau', numeric: true, render: (row) => credits.format(row.balanceAfter) },
          { label: 'Ghi chú', render: (row) => row.note ?? '—' },
        ]} /> : <Empty text="Chưa có giao dịch credit nào." />}
      </>}
    </Load>}
  </>;
}

export { ResultsScreen } from './insights';
export { PlanScreen } from './plan';
export { ContentScreen, LibraryScreen } from './media';
