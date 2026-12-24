'use client';

import {
  billingHistorySchema, billingOptionsSchema, billingOrderDetailSchema, billingOrderStatusLabels, billingRedirectSchema,
  billingSubscriptionStatusLabels, type BillingOrder, type BillingOrderDetail, type BillingOrderStatus, type BillingSubscription,
} from '@campaign/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, ErrorText, LinkButton, Load, Table } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, integer, money } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';
import { amountText, planUntil } from './plans';

const tones: Partial<Record<BillingOrderStatus, string>> = { pending: 'pending_payment', review: 'reconciling', paid: 'paid', refunded: 'resolved' };
export function OrderBadge({ status }: { status: BillingOrderStatus }) {
  return <span className="status-badge" data-status={tones[status]}><span className="status-dot" aria-hidden />{billingOrderStatusLabels[status]}</span>;
}

/** Whether waiting can still change something. */
const waiting = (order?: BillingOrderDetail) => order?.status === 'pending' || order?.status === 'review';

/** The brand's plan and the way to the plans, or the order being paid. */
export function BillingPurchase({ brandId, orderId, openOrder }: { brandId: string; orderId?: string; openOrder: (id: string | null) => void }) {
  return orderId ? <OrderPanel key={orderId} brandId={brandId} orderId={orderId} close={() => openOrder(null)} /> : <CurrentPlan brandId={brandId} />;
}

function CurrentPlan({ brandId }: { brandId: string }) {
  const options = useApi(`/brands/${brandId}/billing/options`, billingOptionsSchema);
  const plans = `${usePathname()}/plans?${new URLSearchParams({ brand: brandId })}`;
  return <Load loading={options.isLoading} error={options.error} retry={() => void options.refetch()}>
    {options.data && <section className="billing-now" aria-label="Gói hiện tại">
      <div><strong>{options.data.current?.packageName ?? (options.data.onTrial ? 'Dùng thử' : 'Chưa có gói')}</strong>
        <p className="ai-muted">{planUntil(options.data.current) ?? (options.data.onTrial ? 'Bạn chọn gói khi muốn dùng tiếp.' : 'Chọn gói để có credit và phần trò chuyện mỗi tháng.')}</p></div>
      <LinkButton href={plans} variant="primary">Xem các gói</LinkButton>
    </section>}
  </Load>;
}

function OrderPanel({ brandId, orderId, close }: { brandId: string; orderId: string; close: () => void }) {
  const client = useQueryClient();
  const path = `/brands/${brandId}/billing/orders/${orderId}`;
  const cancel = useApiAction();
  const [leaving, setLeaving] = useState(false);
  // A card payment is confirmed by asking the provider: coming back from its page proves nothing by itself.
  const order = useQuery({
    queryKey: [path],
    queryFn: async ({ signal }) => {
      const seen = await api(path, { schema: billingOrderDetailSchema, signal });
      return seen.method === 'dodo' && seen.status === 'pending' ? api(`${path}/check`, { method: 'POST', schema: billingOrderDetailSchema, signal }).catch(() => seen) : seen;
    },
    refetchInterval: ({ state }) => (waiting(state.data) ? state.data?.method === 'dodo' ? 8000 : 4000 : false),
  });
  const data = order.data;
  const status = data?.status;
  const before = useRef<BillingOrderStatus>(undefined);
  useEffect(() => {
    // The balance, the credit book and the chat all move when the order does.
    if (before.current && status && before.current !== status) void client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== path });
    before.current = status;
  }, [client, path, status]);
  return <section className="billing-buy" aria-labelledby="billing-order">
    <Load loading={order.isLoading} error={data ? null : order.error} retry={() => void order.refetch()}>
      {data && <>
        <header><h2 id="billing-order">Đơn {data.code}</h2><OrderBadge status={data.status} /></header>
        <p>{data.packageName} · {integer(data.credits)} credit · {amountText(data.amount, data.currency)}</p>
        <div aria-live="polite">{data.status === 'paid' ? <p>Đã nhận tiền lúc {dateTime(data.paidAt)}. Credit đã vào số dư{data.interval === 'month' && data.method === 'dodo' ? ', gói sẽ tự gia hạn mỗi tháng' : ''}.</p>
          : data.status === 'expired' ? <p>Đơn đã quá hạn thanh toán. Nếu bạn đã chuyển tiền trước đó, đội vẫn nhận và cập nhật ở đây.</p>
            : data.note ? <p>{data.note}</p> : null}</div>
        {data.transfer && <Transfer order={data} transfer={data.transfer} qr={`/api/v1${path}/qr?so-tien=${data.transfer.amount}`} />}
        {data.status === 'pending' && <p className="ai-muted">{data.method === 'sepay' ? 'Tiền vào là credit được cộng tự động, thường trong một phút. ' : 'Bạn trả xong thì trang này tự cập nhật. '}Đơn giữ đến {dateTime(data.expiresAt)}.</p>}
        <ErrorText error={cancel.error} />
        <div className="billing-actions">
          {data.checkoutUrl && <Button variant="primary" pending={leaving} onClick={() => { setLeaving(true); window.location.assign(data.checkoutUrl!); }}>Mở trang thanh toán</Button>}
          <Button onClick={close}>{data.status === 'pending' ? 'Quay lại' : 'Mua gói khác'}</Button>
          {data.status === 'pending' && <Button variant="ghost" pending={cancel.isPending} onClick={() => cancel.mutate({ path: `${path}/cancel` })}>Huỷ đơn</Button>}
        </div>
      </>}
    </Load>
  </section>;
}

function Transfer({ order, transfer, qr }: { order: BillingOrder; transfer: NonNullable<BillingOrderDetail['transfer']>; qr: string }) {
  const [broken, setBroken] = useState(false);
  return <div className="billing-transfer">
    {/* eslint-disable-next-line @next/next/no-img-element -- a private picture from the API, made for this order */}
    {broken ? <p className="ai-muted">Chưa tạo được mã QR. Bạn chuyển khoản theo thông tin bên cạnh nhé.</p> : <img src={qr} width={240} height={240} alt={`Mã QR chuyển ${money(transfer.amount)} cho đơn ${order.code}`} onError={() => setBroken(true)} />}
    <dl>
      <Line label="Ngân hàng" value={transfer.bank} />
      <Line label="Số tài khoản" value={transfer.accountNumber} copy />
      {transfer.accountName && <Line label="Chủ tài khoản" value={transfer.accountName} />}
      <Line label={order.received ? 'Số tiền còn thiếu' : 'Số tiền'} value={money(transfer.amount)} copy={String(transfer.amount)} />
      <Line label="Nội dung" value={transfer.content} copy />
    </dl>
    <p className="ai-muted">Quét mã bằng ứng dụng ngân hàng, hoặc chuyển đúng số tiền và nội dung trên. Sai một trong hai thì tiền phải chờ đội kiểm tra.</p>
  </div>;
}

function Line({ label, value, copy }: { label: string; value: string; copy?: boolean | string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(timer);
  }, [done]);
  return <div><dt>{label}</dt><dd><strong>{value}</strong>
    {copy && <Button variant="ghost" aria-label={done ? 'Đã chép' : `Chép ${label.toLowerCase()}`} onClick={() => void navigator.clipboard.writeText(typeof copy === 'string' ? copy : value).then(() => setDone(true), () => undefined)}>
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}</Button>}
  </dd></div>;
}

/** The brand's plan and its orders. */
export function BillingOrders({ brandId, openOrder }: { brandId: string; openOrder: (id: string) => void }) {
  const history = useApi(`/brands/${brandId}/billing/orders`, billingHistorySchema);
  return <Load loading={history.isLoading} error={history.error} retry={() => void history.refetch()}>
    {history.data && <>
      {history.data.subscriptions.map((row) => <Plan key={row.id} brandId={brandId} plan={row} />)}
      {history.data.orders.length > 0 && <section><h2 className="ai-section-title">Đơn mua</h2>
        <Table rows={history.data.orders} keyOf={(row) => row.id} pageSize={10} columns={[
          { label: 'Mã đơn', render: (row) => <button type="button" className="inline-link" onClick={() => openOrder(row.id)}>{row.code}</button> },
          { label: 'Gói', render: (row) => row.packageName },
          { label: 'Số tiền', numeric: true, render: (row) => amountText(row.amount, row.currency) },
          { label: 'Credit', numeric: true, render: (row) => integer(row.credits) },
          { label: 'Trạng thái', render: (row) => <OrderBadge status={row.status} /> },
          { label: 'Tạo lúc', render: (row) => dateTime(row.createdAt) },
        ]} /></section>}
    </>}
  </Load>;
}

function Plan({ brandId, plan }: { brandId: string; plan: BillingSubscription }) {
  const renewal = useApiAction();
  const card = useApiAction();
  const base = `/brands/${brandId}/billing/subscriptions/${plan.id}`;
  const failed = plan.status === 'on_hold' || plan.status === 'past_due';
  return <section className="billing-plan" aria-label={`Gói ${plan.packageName}`}>
    <div><strong>{plan.packageName}</strong> · {integer(plan.credits)} credit mỗi tháng · {amountText(plan.amount, plan.currency)}/tháng
      <p className={failed ? 'text-danger' : 'ai-muted'}>{billingSubscriptionStatusLabels[plan.status]}{plan.currentPeriodEnd && !failed ? plan.cancelAtPeriodEnd ? `, dừng từ ${dateTime(plan.currentPeriodEnd)}` : `, gia hạn ${dateTime(plan.currentPeriodEnd)}` : ''}</p></div>
    <div className="billing-actions">
      <Button pending={card.isPending} onClick={() => card.mutate({ path: `${base}/card` }, { onSuccess: (data) => window.location.assign(billingRedirectSchema.parse(data).url) })}>Đổi thẻ</Button>
      <Button variant="ghost" pending={renewal.isPending} onClick={() => renewal.mutate({ path: `${base}/renewal`, body: { renew: plan.cancelAtPeriodEnd } })}>{plan.cancelAtPeriodEnd ? 'Tiếp tục gia hạn' : 'Dừng gia hạn'}</Button>
    </div>
    <ErrorText error={renewal.error ?? card.error} />
  </section>;
}
