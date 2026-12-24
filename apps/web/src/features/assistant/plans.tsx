'use client';

import {
  billingMethodCurrency, billingMethodLabels, billingOptionsSchema, billingOrderDetailSchema, type BillingMethod, type BillingOptions, type PublicBillingPackage, type PublicBillingPackages,
} from '@campaign/shared';
import { Check } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, Empty, ErrorText, LinkButton, Load, PageHeader } from '@/components/ui';
import { BrandFilter, useBrandScope } from '@/features/brand/brand-switch';
import { dateOnly, integer, money } from '@/lib/format';
import { useApi, useApiAction } from '@/lib/use-api';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const amountText = (amount: number, currency: string) => (currency === 'VND' ? money(amount) : currency === 'USD' ? dollars.format(amount / 100) : `${integer(amount)} ${currency}`);

/** Someone in Vietnam, or reading Vietnamese, pays in dong unless they say otherwise. */
const homeMethod = (): BillingMethod => (/^Asia\/(Ho_Chi_Minh|Saigon)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) || navigator.language.startsWith('vi') ? 'sepay' : 'dodo');
const priceOf = (row: PublicBillingPackage, method: BillingMethod) => (method === 'sepay' ? row.priceVnd : row.priceUsdCents);
/** Null when there is no plan, so the caller says its own thing. */
export function planUntil(plan: BillingOptions['current']) {
  if (!plan) return null;
  if (!plan.until) return 'Đang chạy.';
  return plan.renews ? `Tự gia hạn ngày ${dateOnly(plan.until)}.` : `Dùng tới ${dateOnly(plan.until)}, không tự gia hạn.`;
}

const trialLines = ['Đủ mọi tính năng', 'Không cần thẻ, không tự chuyển sang gói trả tiền'];
const samePlans = 'Gói nào cũng có đủ tính năng, chỉ khác số credit và phần trò chuyện với đội. Mỗi gói dùng cho một thương hiệu. Credit còn lại không hết hạn.';

function PlanCard({ name, price, unit, description, worth, lines, badge, featured, action }: {
  name: string; price: string; unit?: string; description?: string; worth: string; lines: string[]; badge?: string; featured?: boolean; action: ReactNode;
}) {
  return <li className="panel plan-card" data-featured={featured ? '' : undefined}>
    <header><h3>{name}</h3>{badge && <span className="plan-badge">{badge}</span>}</header>
    <p className="plan-price"><strong>{price}</strong>{unit && <span>{unit}</span>}</p>
    {description && <p className="ai-muted">{description}</p>}
    <p className="plan-worth">{worth}</p>
    {lines.length > 0 && <ul>{lines.map((line) => <li key={line}><Check className="size-4" aria-hidden />{line}</li>)}</ul>}
    <div className="plan-action">{action}</div>
  </li>;
}

/** Credit alone means little to someone new: say about how many posts it is. */
const worthOf = (credits: number, perPost: number, monthly: boolean) => {
  const posts = perPost > 0 ? Math.floor(credits / perPost) : 0;
  return `${integer(credits)} credit${monthly ? ' mỗi tháng' : ''}${posts ? `, khoảng ${integer(posts)} bài` : ''}`;
};

function MethodChoice({ methods, value, onChange }: { methods: BillingMethod[]; value: BillingMethod; onChange: (method: BillingMethod) => void }) {
  if (methods.length < 2) return null;
  return <div className="ai-chips" role="radiogroup" aria-label="Cách trả">{methods.map((item) =>
    <button key={item} type="button" role="radio" aria-checked={item === value} className="ai-chip" data-selected={item === value ? '' : undefined} onClick={() => onChange(item)}>
      {billingMethodLabels[item]} ({billingMethodCurrency[item]})</button>)}</div>;
}

const noChange = () => () => undefined;
/** The server cannot know where the reader is, so it draws dong first. */
const useHomeMethod = () => useSyncExternalStore(noChange, homeMethod, () => 'sepay' as const);

/** Choosing a plan, or a one-off top-up, for one brand. Paying continues on the billing screen. */
export function PlansScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const billing = usePathname().replace(/\/plans$/, '');
  const brandId = scope.selected?.id ?? (scope.tagged ? undefined : scope.ids[0]);
  return <>
    <PageHeader title="Chọn gói" back={brandId ? `${billing}?brand=${brandId}` : billing} />
    <BrandFilter place="row" brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />
    <Load loading={scope.list.isLoading} error={scope.list.error} retry={() => void scope.list.refetch()}>
      {brandId ? <Plans key={brandId} brandId={brandId} billing={billing} /> : <Empty text="Gói tính riêng cho từng thương hiệu. Bạn chọn một thương hiệu ở trên để xem gói." />}
    </Load>
  </>;
}

function Plans({ brandId, billing }: { brandId: string; billing: string }) {
  const router = useRouter();
  const options = useApi(`/brands/${brandId}/billing/options`, billingOptionsSchema);
  const home = useHomeMethod();
  const [wanted, setWanted] = useState<BillingMethod>();
  const [picked, setPicked] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const buy = useApiAction();
  const data = options.data;
  const methods = (data?.methods ?? []).filter((method) => data?.packages.some((row) => row.methods.includes(method)));
  const method = [wanted, home, methods[0]].find((item) => item && methods.includes(item));
  const rows = (data?.packages ?? []).filter((row) => method && row.methods.includes(method));
  const monthly = rows.filter((row) => row.interval === 'month');
  const single = rows.filter((row) => row.interval === 'once');
  const current = data?.current ?? null;
  // Only one plan can renew by card at a time; the server refuses a second one too.
  const cardPlan = current?.method === 'dodo';
  const main = (monthly.find((row) => row.recommended) ?? monthly[0] ?? single[0])?.id;
  const pay = (packageId: string) => {
    if (!method) return;
    setPicked(packageId);
    buy.mutate({ path: `/brands/${brandId}/billing/orders`, body: { packageId, method } }, { onSuccess: (made) => {
      const order = billingOrderDetailSchema.parse(made);
      if (order.checkoutUrl) { setLeaving(true); window.location.assign(order.checkoutUrl); } else router.push(`${billing}?${new URLSearchParams({ brand: brandId, order: order.id })}`);
    } });
  };
  const card = (row: PublicBillingPackage) => {
    const mine = current?.packageId === row.id;
    const month = row.interval === 'month';
    const blocked = month && cardPlan && method === 'dodo';
    return <PlanCard key={row.id} name={row.name} price={amountText(priceOf(row, method!) ?? 0, billingMethodCurrency[method!])} unit={month ? '/tháng' : undefined} description={row.description}
      worth={worthOf(row.credits, data!.creditsPerPost, month)} lines={row.highlights} featured={row.recommended} badge={mine ? 'Gói hiện tại' : row.recommended ? 'Khuyên dùng' : undefined}
      action={<Button variant={row.id === main && !blocked ? 'primary' : 'secondary'} disabled={blocked || buy.isPending || leaving} pending={(buy.isPending || leaving) && picked === row.id} onClick={() => pay(row.id)}>
        {mine && blocked ? 'Đang dùng' : mine ? 'Mua thêm một tháng' : month ? `Chọn ${row.name}` : `Mua ${row.name}`}</Button>} />;
  };
  return <Load loading={options.isLoading} error={options.error} retry={() => void options.refetch()}>
    {data && (!rows.length ? <Empty text="Hiện chưa có gói nào mở bán trên trang. Bạn liên hệ để đội báo giá và mở thêm credit nhé." action={<LinkButton href="/contact-sales">Liên hệ</LinkButton>} /> : <div className="plans">
      <MethodChoice methods={methods} value={method!} onChange={setWanted} />
      <ErrorText error={buy.error} />
      {cardPlan && <p className="ai-muted">Bạn đang dùng gói {current.packageName}. {planUntil(current)} Muốn đổi sang gói khác bằng thẻ, bạn dừng gia hạn ở màn Chi phí rồi chờ hết kỳ.</p>}
      {monthly.length > 0 && <section aria-label="Gói theo tháng">
        <ul className="plan-grid">
          {data.onTrial && data.trialCredits > 0 && <PlanCard name="Dùng thử" price="Miễn phí" worth={worthOf(data.trialCredits, data.creditsPerPost, false)} lines={trialLines} badge="Đang dùng"
            action={<Button disabled>Đang dùng</Button>} />}
          {monthly.map(card)}
        </ul>
        <p className="ai-muted">{method === 'dodo' ? 'Tự gia hạn mỗi tháng. Bạn dừng lúc nào cũng được ở màn Chi phí.' : 'Trả cho một tháng, không tự gia hạn.'} {samePlans}</p>
      </section>}
      {single.length > 0 && <section aria-labelledby="plan-single"><h2 id="plan-single">Mua thêm credit</h2><ul className="plan-grid">{single.map(card)}</ul><p className="ai-muted">Mua một lần, dùng dần.</p></section>}
    </div>)}
  </Load>;
}

/** The same cards for someone not signed in: every button leads to making an account. */
export function PublicPlans({ data, trialCredits, creditsPerPost, start }: PublicBillingPackages & { start: string }) {
  const home = useHomeMethod();
  const [wanted, setWanted] = useState<BillingMethod>();
  const methods = (['sepay', 'dodo'] as const).filter((method) => data.some((row) => priceOf(row, method)));
  const method = [wanted, home, methods[0]].find((item) => item && methods.includes(item)) ?? 'sepay';
  const rows = data.filter((row) => priceOf(row, method));
  const card = (row: PublicBillingPackage) => <PlanCard key={row.id} name={row.name} price={amountText(priceOf(row, method)!, billingMethodCurrency[method])} unit={row.interval === 'month' ? '/tháng' : undefined}
    description={row.description} worth={worthOf(row.credits, creditsPerPost, row.interval === 'month')} lines={row.highlights} featured={row.recommended} badge={row.recommended ? 'Khuyên dùng' : undefined}
    action={<LinkButton href={start} variant={row.recommended ? 'primary' : 'secondary'}>Bắt đầu</LinkButton>} />;
  const single = rows.filter((row) => row.interval === 'once');
  return <div className="plans plans-public">
    <MethodChoice methods={methods} value={method} onChange={setWanted} />
    <ul className="plan-grid">
      {trialCredits > 0 && <PlanCard name="Dùng thử" price="Miễn phí" worth={worthOf(trialCredits, creditsPerPost, false)} lines={trialLines} action={<LinkButton href={start}>Dùng thử</LinkButton>} />}
      {rows.filter((row) => row.interval === 'month').map(card)}
    </ul>
    {single.length > 0 && <><h3 className="plan-more">Mua thêm credit, dùng dần</h3><ul className="plan-grid">{single.map(card)}</ul></>}
    <p className="ai-muted">{samePlans}</p>
  </div>;
}
