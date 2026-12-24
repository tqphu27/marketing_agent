import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  adminBillingOrdersSchema, adminBillingPackageSchema, adminBillingPackagesSchema, adminBillingTransactionsSchema, billingHistorySchema, billingMethodCurrency,
  billingOptionsSchema, billingOrderDetailSchema, billingOrderSchema, billingRedirectSchema, billingSetupSchema, billingSubscriptionSchema, liveSubscriptionStatuses,
  publicBillingPackageSchema, publicBillingPackagesSchema, type BillingMethod, type BillingOrderInput, type BillingPackageInput, type SessionUser,
} from '@campaign/shared';
import type { BillingOrder, BillingPackage, BillingSubscription, Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { lockBrand } from '../assistant/credit-balance';
import { AuditService } from '../audit/audit.service';
import { BrandsService } from '../brands/brands.service';
import { SettingsService } from '../settings/settings.service';
import { BillingMoney, codeAlphabet, codePrefix, isLive } from './money';
import { billingMethods, DodoClient, methodReady, SepayClient, simulatedTopUp } from './providers';

type Tx = Prisma.TransactionClient;
type User = Pick<SessionUser, 'id' | 'role'>;
const pageSize = 30;
/** An open order is handed back instead of a new one only while there is still time to pay it. */
const reuseLeftMs = 30 * 60_000;
const checkGapMs = 5000;
/** The same day next month, or that month's last day when it is shorter. */
export function monthAfter(date: Date) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (next.getUTCDate() !== date.getUTCDate()) next.setUTCDate(0);
  return next;
}
const newCode = () => codePrefix + Array.from({ length: 8 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('');
const priceIn = (row: BillingPackage, method: BillingMethod) => (method === 'sepay' ? row.priceVnd : row.dodoProductId ? row.priceUsdCents : null);
const publicView = (row: BillingPackage) => publicBillingPackageSchema.parse({ ...row, priceUsdCents: priceIn(row, 'dodo') });
const adminView = (row: BillingPackage) => adminBillingPackageSchema.parse({ ...row, updatedAt: row.updatedAt.toISOString() });

@Injectable()
export class BillingOrders {
  private readonly checked = new Map<string, number>();

  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly audit: AuditService, private readonly money: BillingMoney,
    private readonly dodo: DodoClient, private readonly sepay: SepayClient, private readonly settings: SettingsService, @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** What anyone may see: only packages on sale through a method that is open. */
  async onSale() {
    return publicBillingPackagesSchema.parse({ data: (await this.selling()).map(({ row, methods }) => ({
      ...publicView(row), ...(methods.includes('sepay') ? {} : { priceVnd: null }), ...(methods.includes('dodo') ? {} : { priceUsdCents: null }),
    })), ...await this.planFacts() });
  }

  async options(brandId: string, user: User) {
    await this.brands.access(user, brandId);
    const [selling, facts, current, onTrial] = await Promise.all([this.selling(), this.planFacts(), this.currentPlan(brandId), this.onTrial(brandId)]);
    const packages = selling.map(({ row, methods }) => ({ ...publicView(row), methods }));
    return billingOptionsSchema.parse({ packages, ...facts, current, onTrial, methods: billingMethods(this.config).filter((row) => row.ready).map((row) => row.id), simulated: simulatedTopUp(this.config) });
  }

  async history(brandId: string, user: User) {
    await this.brands.access(user, brandId);
    const [orders, subscriptions] = await Promise.all([
      this.database.billingOrder.findMany({ where: { brandId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.database.billingSubscription.findMany({ where: { brandId, status: { in: [...liveSubscriptionStatuses] } }, include: { order: true }, orderBy: { createdAt: 'desc' } }),
    ]);
    const received = await this.received(orders);
    return billingHistorySchema.parse({ orders: orders.map((row) => this.view(row, received)), subscriptions: subscriptions.map(subscriptionView) });
  }

  async create(brandId: string, input: BillingOrderInput, user: User) {
    await this.brands.requireMember(user, brandId);
    if (!methodReady(this.config, input.method)) throw ruleViolation('PAYMENT_METHOD_CLOSED', 'Cách trả này đang tạm ngưng. Bạn chọn cách khác nhé.');
    const made = await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const row = await tx.billingPackage.findFirst({ where: { id: input.packageId, active: true } });
      const amount = row && priceIn(row, input.method);
      if (!row || !amount) throw ruleViolation('PACKAGE_NOT_ON_SALE', 'Gói này không còn bán. Bạn tải lại trang để xem các gói hiện có.');
      if (input.method === 'dodo' && row.interval === 'month') await this.requireNoPlan(tx, brandId);
      const terms = {
        packageId: row.id, provider: input.method, currency: billingMethodCurrency[input.method], amount, packageName: row.name, interval: row.interval, credits: row.credits,
        modelMicroUsd: row.modelMicroUsd, productId: input.method === 'dodo' ? row.dodoProductId : null,
      };
      // Pressing the button twice, or coming back to it, continues the same order.
      const open = await tx.billingOrder.findFirst({
        where: { brandId, status: 'pending', expiresAt: { gt: new Date(Date.now() + reuseLeftMs) }, ...terms }, orderBy: { createdAt: 'desc' },
      });
      if (open && (input.method === 'sepay' || open.checkoutUrl)) return { order: open, fresh: false };
      if (open && Date.now() - open.createdAt.getTime() < 60_000) throw conflict('Trang thanh toán đang được mở. Bạn chờ vài giây rồi thử lại.');
      return { fresh: true, order: await tx.billingOrder.create({ data: {
        ...terms, code: newCode(), brandId, createdById: user.id, expiresAt: new Date(Date.now() + this.config.BILLING_ORDER_TTL_HOURS * 3_600_000),
      } }) };
    });
    if (made.fresh && input.method === 'dodo') await this.openCheckout(made.order, user.id);
    return this.get(brandId, made.order.id, user);
  }

  async get(brandId: string, orderId: string, user: User) {
    const order = await this.order(brandId, orderId, user);
    const view = this.view(order, await this.received([order]));
    const open = view.status === 'pending' || (view.status === 'review' && view.received > 0 && order.expiresAt > new Date());
    const transfer = open && order.provider === 'sepay' && this.config.SEPAY_BANK && this.config.SEPAY_ACCOUNT_NUMBER ? {
      bank: this.config.SEPAY_BANK, accountNumber: this.config.SEPAY_ACCOUNT_NUMBER, accountName: this.config.SEPAY_ACCOUNT_NAME ?? null, content: order.code, amount: order.amount - view.received,
    } : null;
    return billingOrderDetailSchema.parse({ ...view, transfer, checkoutUrl: view.status === 'pending' ? order.checkoutUrl : null });
  }

  async qr(brandId: string, orderId: string, user: User) {
    const { transfer } = await this.get(brandId, orderId, user);
    if (!transfer) throw notFound();
    try {
      return await this.sepay.qr({ bank: transfer.bank, account: transfer.accountNumber, amount: transfer.amount, content: transfer.content });
    } catch {
      throw new ApiError(502, 'QR_UNAVAILABLE', 'Chưa tạo được mã QR. Bạn chuyển khoản theo thông tin bên dưới nhé.');
    }
  }

  /** Coming back from Dodo's page proves nothing: ask Dodo itself, in case its webhook is late. */
  async check(brandId: string, orderId: string, user: User) {
    const order = await this.order(brandId, orderId, user);
    const now = Date.now();
    for (const [id, at] of this.checked) if (now - at > checkGapMs) this.checked.delete(id);
    if (order.provider === 'dodo' && ['pending', 'expired'].includes(order.status) && !this.checked.has(order.id)) {
      this.checked.set(order.id, now);
      await this.askDodo(order);
    }
    return this.get(brandId, orderId, user);
  }

  async cancel(brandId: string, orderId: string, user: User) {
    await this.brands.requireMember(user, brandId);
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const done = await tx.billingOrder.updateMany({ where: { id: orderId, brandId, status: 'pending' }, data: { status: 'cancelled' } });
      if (!done.count && !await tx.billingOrder.count({ where: { id: orderId, brandId } })) throw notFound('Không tìm thấy đơn này.');
      if (!done.count) throw conflict('Đơn này không còn chờ thanh toán.');
    });
    return this.get(brandId, orderId, user);
  }

  async setRenewal(brandId: string, subscriptionId: string, renew: boolean, user: User) {
    const row = await this.plan(brandId, subscriptionId, user);
    const at = new Date();
    const state = await this.dodo.setRenewal(row.providerRef, renew);
    await this.money.syncSubscription(state, at);
    return subscriptionView(await this.database.billingSubscription.findUniqueOrThrow({ where: { id: row.id }, include: { order: true } }));
  }

  async changeCard(brandId: string, subscriptionId: string, user: User) {
    const row = await this.plan(brandId, subscriptionId, user);
    return billingRedirectSchema.parse({ url: await this.dodo.paymentMethodUrl(row.providerRef, this.returnUrl(user.role, brandId)) });
  }

  /** Every ten minutes: close old orders and look for money whose webhook never came. */
  async sweep() {
    await this.database.billingOrder.updateMany({ where: { status: 'pending', expiresAt: { lt: new Date() } }, data: { status: 'expired' } });
    const failures: unknown[] = [];
    const attempt = async (work: () => Promise<unknown>) => { try { await work(); } catch (error) { failures.push(error); } };
    if (methodReady(this.config, 'sepay') && this.sepay.canList()) await attempt(() => this.sweepSepay());
    if (methodReady(this.config, 'dodo')) {
      const orders = await this.database.billingOrder.findMany({
        where: { provider: 'dodo', status: { in: ['pending', 'expired'] }, checkoutRef: { not: null }, createdAt: { lt: new Date(Date.now() - 120_000) }, expiresAt: { gt: new Date(Date.now() - 86_400_000) } },
        orderBy: { createdAt: 'desc' }, take: 100,
      });
      for (const order of orders) await attempt(() => this.askDodo(order));
      await this.sweepPlans(attempt);
    }
    // Tried again on the next run; the failure is worth a retry and a log line, not a lost order.
    if (failures.length) throw failures[0];
  }

  private async sweepSepay() {
    const first = await this.database.billingOrder.findFirst({ where: { provider: 'sepay' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (!first) return;
    const since = new Date(Math.max(first.createdAt.getTime(), Date.now() - 2 * 86_400_000));
    for (const transfer of await this.sepay.incoming(since)) await this.money.receiveTransfer(transfer);
  }

  /** Plans whose next charge is due, and every few hours those whose charge failed. */
  private async sweepPlans(attempt: (work: () => Promise<unknown>) => Promise<void>) {
    const hours = (count: number) => new Date(Date.now() - count * 3_600_000);
    const due = await this.database.billingSubscription.findMany({ where: { provider: 'dodo', OR: [
      { status: { in: ['pending', 'active'] }, currentPeriodEnd: { lt: hours(1) }, updatedAt: { lt: hours(1) } },
      { status: { in: ['on_hold', 'past_due'] }, updatedAt: { lt: hours(6) } },
    ] }, take: 100 });
    for (const row of due) {
      await attempt(async () => {
        const at = new Date();
        for (const payment of await this.dodo.subscriptionPayments(row.providerRef)) await this.money.receiveDodoPayment(payment, 'api');
        await this.money.syncSubscription(await this.dodo.subscription(row.providerRef), at);
        await this.database.billingSubscription.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
      });
    }
  }

  private async askDodo(order: BillingOrder) {
    if (!order.checkoutRef) return;
    const payment = await this.dodo.checkoutPayment(order.checkoutRef);
    if (!payment) return;
    const at = new Date();
    await this.money.receiveDodoPayment(payment, 'api');
    if (payment.subscription_id) await this.money.syncSubscription(await this.dodo.subscription(payment.subscription_id), at);
  }

  private async openCheckout(order: BillingOrder, userId: string) {
    const buyer = await this.database.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true, role: true } });
    const back = this.returnUrl(buyer.role, order.brandId, order.id);
    try {
      const session = await this.dodo.createCheckout({
        productId: order.productId!, orderId: order.id, customer: buyer.email ? { email: buyer.email, name: buyer.name } : undefined, returnUrl: back, cancelUrl: back,
        expiresInMinutes: Math.min(1440, Math.max(15, Math.round((order.expiresAt.getTime() - Date.now()) / 60_000))),
      });
      await this.database.billingOrder.update({ where: { id: order.id }, data: { checkoutRef: session.session_id, checkoutUrl: session.checkout_url } });
    } catch (error) {
      await this.database.billingOrder.updateMany({ where: { id: order.id, status: 'pending' }, data: { status: 'cancelled', note: 'Chưa mở được trang thanh toán.' } });
      throw error;
    }
  }

  /** Staff with a brand of their own use it from the admin area. */
  private returnUrl(role: SessionUser['role'], brandId: string, orderId?: string) {
    return `${this.config.WEB_ORIGIN}${role.startsWith('brand_') ? '/brand' : '/admin/my-brand'}/billing?${new URLSearchParams({ brand: brandId, ...(orderId ? { order: orderId } : {}) })}`;
  }

  private async requireNoPlan(tx: Tx, brandId: string) {
    const live = await tx.billingSubscription.findFirst({ where: { brandId, status: { in: [...liveSubscriptionStatuses] } }, select: { id: true } });
    if (live) throw conflict('Bạn đang có một gói theo tháng. Dừng gia hạn gói đó và chờ hết kỳ trước khi đổi sang gói khác.');
  }

  private async plan(brandId: string, id: string, user: User) {
    await this.brands.requireMember(user, brandId);
    const row = await this.database.billingSubscription.findFirst({ where: { id, brandId } });
    if (!row) throw notFound('Không tìm thấy gói này.');
    if (!isLive(row.status)) throw conflict('Gói này đã kết thúc.');
    if (!methodReady(this.config, 'dodo')) throw ruleViolation('PAYMENT_METHOD_CLOSED', 'Cách trả này đang tạm ngưng.');
    return row;
  }

  private async order(brandId: string, id: string, user: User) {
    await this.brands.access(user, brandId);
    const order = await this.database.billingOrder.findFirst({ where: { id, brandId } });
    if (!order) throw notFound('Không tìm thấy đơn này.');
    return order;
  }

  private async selling() {
    const rows = await this.database.billingPackage.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const open = billingMethods(this.config).filter((row) => row.ready).map((row) => row.id);
    return rows.map((row) => ({ row, methods: open.filter((method) => priceIn(row, method)) })).filter(({ methods }) => methods.length);
  }

  private async planFacts() {
    const { business } = await this.settings.get();
    return { trialCredits: this.config.TRIAL_CREDITS, creditsPerPost: business.VIDEO_IDEA_CREDITS };
  }

  /** A plan that renews by card, or else the last month paid by transfer while that month lasts. */
  private async currentPlan(brandId: string) {
    const plan = await this.database.billingSubscription.findFirst({
      where: { brandId, status: { in: liveSubscriptionStatuses.filter((status) => status !== 'pending') } }, include: { order: true }, orderBy: { createdAt: 'desc' },
    });
    if (plan) {
      return { packageId: plan.order.packageId, packageName: plan.order.packageName, method: plan.provider, until: plan.currentPeriodEnd?.toISOString() ?? null, renews: !plan.cancelAtPeriodEnd };
    }
    const month = await this.database.billingOrder.findFirst({ where: { brandId, provider: 'sepay', interval: 'month', status: 'paid', paidAt: { not: null } }, orderBy: { paidAt: 'desc' } });
    if (!month?.paidAt) return null;
    const until = monthAfter(month.paidAt);
    return until > new Date() ? { packageId: month.packageId, packageName: month.packageName, method: month.provider, until: until.toISOString(), renews: false } : null;
  }

  private async onTrial(brandId: string) {
    const [trial, paid] = await Promise.all([
      this.database.auditEvent.count({ where: { entity: 'brand', entityId: brandId, to: 'trial_granted' } }), this.database.billingOrder.count({ where: { brandId, paidAt: { not: null } } }),
    ]);
    return trial > 0 && !paid;
  }

  /** What came in for orders that are still short. */
  private async received(orders: BillingOrder[]) {
    const ids = orders.filter((row) => row.status === 'review').map((row) => row.id);
    if (!ids.length) return new Map<string, number>();
    const sums = await this.database.billingTransaction.groupBy({ by: ['orderId'], where: { orderId: { in: ids }, status: 'review', problem: 'underpaid' }, _sum: { amount: true } });
    return new Map(sums.map((row) => [row.orderId!, Number(row._sum.amount ?? 0)]));
  }

  private view(row: BillingOrder, received: Map<string, number>) {
    return billingOrderSchema.parse({
      id: row.id, code: row.code, packageName: row.packageName, interval: row.interval, method: row.provider, currency: row.currency, amount: row.amount, credits: row.credits,
      status: row.status === 'pending' && row.expiresAt <= new Date() ? 'expired' : row.status, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
      paidAt: row.paidAt?.toISOString() ?? null, received: received.get(row.id) ?? 0, note: row.note,
    });
  }

  // Staff screens.

  setup() {
    return billingSetupSchema.parse({ methods: billingMethods(this.config).map((row) => ({ ...row, webhookUrl: `${this.config.WEB_ORIGIN}/api/v1/webhooks/billing/${row.id}` })) });
  }

  async packages() {
    return adminBillingPackagesSchema.parse({ data: (await this.database.billingPackage.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })).map(adminView) });
  }

  savePackage(id: string | null, input: BillingPackageInput, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const before = id ? await tx.billingPackage.findUnique({ where: { id } }) : null;
      if (id && !before) throw notFound('Không tìm thấy gói này.');
      const row = id ? await tx.billingPackage.update({ where: { id }, data: input }) : await tx.billingPackage.create({ data: input });
      if (input.recommended) await tx.billingPackage.updateMany({ where: { id: { not: row.id }, recommended: true }, data: { recommended: false } });
      const terms = (value: BillingPackage) => `${value.active ? 'bán' : 'ẩn'}, ${value.credits} credit, ${value.priceVnd ?? '-'} VND, ${value.priceUsdCents ?? '-'} cent, ${value.modelMicroUsd} micro-USD`;
      await this.audit.record(tx, { entity: 'billing_package', entityId: row.id, from: before ? terms(before) : undefined, to: terms(row), actorId, reason: row.name });
      return adminView(row);
    });
  }

  async orders({ page, search }: { page: number; search?: string }) {
    const where: Prisma.BillingOrderWhereInput = search ? { OR: [{ code: { contains: search.toUpperCase() } }, { brand: { name: { contains: search, mode: 'insensitive' } } }] } : {};
    const [rows, total] = await Promise.all([
      this.database.billingOrder.findMany({ where, include: { brand: { select: { name: true } }, createdBy: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.database.billingOrder.count({ where }),
    ]);
    const received = await this.received(rows);
    return adminBillingOrdersSchema.parse({ data: rows.map((row) => ({ ...this.view(row, received), brandId: row.brandId, brandName: row.brand.name, createdBy: row.createdBy.name })), meta: { page, pageSize, total } });
  }

  async transactions({ page, search, status }: { page: number; search?: string; status: string }) {
    const where: Prisma.BillingTransactionWhereInput = { status, ...(search ? { OR: [
      { providerRef: { contains: search } }, { bankRef: { contains: search } }, { content: { contains: search, mode: 'insensitive' } }, { order: { code: { contains: search.toUpperCase() } } },
      { brand: { name: { contains: search, mode: 'insensitive' } } },
    ] } : {}) };
    const [rows, total] = await Promise.all([
      this.database.billingTransaction.findMany({ where, include: { brand: { select: { name: true } }, order: { select: { code: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.database.billingTransaction.count({ where }),
    ]);
    return adminBillingTransactionsSchema.parse({ data: rows.map((row) => ({
      id: row.id, method: row.provider, kind: row.kind, reference: row.providerRef, bankReference: row.bankRef, amount: Number(row.amount), currency: row.currency, content: row.content,
      occurredAt: row.occurredAt.toISOString(), status: row.status, problem: row.problem, credits: row.credits, orderCode: row.order?.code ?? null, brandName: row.brand?.name ?? null,
      resolution: row.resolution, resolvedAt: row.resolvedAt?.toISOString() ?? null,
    })), meta: { page, pageSize, total } });
  }
}

const subscriptionView = (row: BillingSubscription & { order: BillingOrder }) => billingSubscriptionSchema.parse({
  id: row.id, packageName: row.order.packageName, amount: row.order.amount, currency: row.order.currency, credits: row.order.credits, status: row.status,
  cancelAtPeriodEnd: row.cancelAtPeriodEnd, currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
});
