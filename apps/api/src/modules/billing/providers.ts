import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { billingSubscriptionStatusSchema, type BillingMethod } from '@campaign/shared';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { ApiError } from '../../core/http';

const toleranceSeconds = 300;
const timeoutMs = 15_000;

/** Which ways to pay are open. A test account never sells anything in production. */
export function billingMethods(config: Config) {
  const production = config.NODE_ENV === 'production';
  const missing = (names: (keyof Config)[]) => names.filter((name) => !config[name]).map(String);
  const rows: { id: BillingMethod; testMode: boolean; missing: string[] }[] = [
    { id: 'sepay', testMode: config.SEPAY_SANDBOX, missing: missing(['SEPAY_WEBHOOK_SECRET', 'SEPAY_BANK', 'SEPAY_ACCOUNT_NUMBER']) },
    { id: 'dodo', testMode: config.DODO_PAYMENTS_ENVIRONMENT !== 'live_mode', missing: missing(['DODO_PAYMENTS_API_KEY', 'DODO_PAYMENTS_WEBHOOK_KEY']) },
  ];
  return rows.map((row) => ({ ...row, ready: !row.missing.length && !(production && row.testMode) }));
}
export const methodReady = (config: Config, id: BillingMethod) => billingMethods(config).some((row) => row.id === id && row.ready);
export const simulatedTopUp = (config: Config) => config.FEATURE_SIMULATED_TOPUP && config.NODE_ENV !== 'production';

const same = (left: Buffer, right: Buffer) => left.length === right.length && timingSafeEqual(left, right);
const fresh = (seconds: string, now: number) => /^\d{1,12}$/.test(seconds) && Math.abs(now / 1000 - Number(seconds)) <= toleranceSeconds;

/** SePay: `sha256=` + HMAC of `{timestamp}.{raw body}`. */
export function sepaySigned(secret: string, headers: { signature?: string; timestamp?: string }, raw: Buffer, now = Date.now()) {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(headers.signature ?? '')?.[1];
  if (!given || !headers.timestamp || !fresh(headers.timestamp, now)) return false;
  return same(Buffer.from(given, 'hex'), createHmac('sha256', secret).update(`${headers.timestamp}.`).update(raw).digest());
}

/** Dodo follows Standard Webhooks: base64 HMAC of `{id}.{timestamp}.{raw body}`, possibly several while a key is being changed. */
export function dodoSigned(secret: string, headers: { id?: string; signature?: string; timestamp?: string }, raw: Buffer, now = Date.now()) {
  if (!headers.id || !headers.signature || !headers.timestamp || !fresh(headers.timestamp, now)) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  if (!key.length) return false;
  const expected = createHmac('sha256', key).update(`${headers.id}.${headers.timestamp}.`).update(raw).digest();
  return headers.signature.split(' ').some((part) => part.startsWith('v1,') && same(Buffer.from(part.slice(3), 'base64'), expected));
}

const text = z.string().nullish().transform((value) => value?.trim() || null);
/** "2026-12-24 09:30:00", always Vietnam time. */
const vietnamTime = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).transform((value, ctx) => {
  const date = new Date(`${value.replace(' ', 'T')}+07:00`);
  if (Number.isNaN(date.getTime())) { ctx.addIssue({ code: 'custom', message: 'Ngày giờ không hợp lệ.' }); return z.NEVER; }
  return date;
});
export interface Transfer {
  ref: string; source: 'webhook' | 'api'; bankRef: string | null; accounts: string[]; amount: number; occurredAt: Date; content: string | null;
  /** Every text that may carry the order code. */
  texts: string[];
}
const words = (...values: (string | null)[]) => values.filter((value): value is string => Boolean(value));
export const sepayWebhookSchema = z.object({
  id: z.union([z.int().positive(), z.string().regex(/^\d{1,20}$/)]).transform(String), transactionDate: vietnamTime, accountNumber: z.string().trim().min(1), subAccount: text, code: text, content: text,
  description: text, transferType: z.enum(['in', 'out']), transferAmount: z.int().min(0), referenceCode: text,
});
export const webhookTransfer = (row: z.infer<typeof sepayWebhookSchema>): Transfer => ({
  ref: row.id, source: 'webhook', bankRef: row.referenceCode, accounts: words(row.accountNumber, row.subAccount), amount: row.transferAmount,
  occurredAt: row.transactionDate, content: row.content, texts: words(row.code, row.content, row.description),
});
const sepayListSchema = z.object({
  data: z.array(z.object({
    id: z.union([z.string(), z.number()]).transform(String), transaction_date: vietnamTime, account_number: z.string(), va: text, transfer_type: z.string().nullish(),
    amount_in: z.coerce.number().int(), transaction_content: text, reference_number: text, code: text,
  })),
  meta: z.object({ pagination: z.object({ has_more: z.boolean().default(false) }) }),
});

async function call(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

@Injectable()
export class SepayClient {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  readonly canList = () => Boolean(this.config.SEPAY_API_TOKEN);

  /** Money that came in since `since`, at most `pages` pages of 100. */
  async incoming(since: Date, pages = 20): Promise<Transfer[]> {
    const base = this.config.SEPAY_SANDBOX ? 'https://userapi-sandbox.sepay.vn/v2' : 'https://userapi.sepay.vn/v2';
    const from = new Date(since.getTime() + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
    const found: Transfer[] = [];
    for (let page = 1; page <= pages; page += 1) {
      const query = new URLSearchParams({ transaction_date_from: from, transfer_type: 'in', per_page: '100', page: String(page) });
      const response = await call(`${base}/transactions?${query}`, { headers: { Authorization: `Bearer ${this.config.SEPAY_API_TOKEN}` } });
      const { data, meta } = sepayListSchema.parse(await response.json());
      found.push(...data.filter((row) => row.transfer_type !== 'out' && row.amount_in > 0).map((row): Transfer => ({
        ref: row.id, source: 'api', bankRef: row.reference_number, accounts: words(row.account_number, row.va), amount: row.amount_in,
        occurredAt: row.transaction_date, content: row.transaction_content, texts: words(row.code, row.transaction_content),
      })));
      if (!meta.pagination.has_more) break;
    }
    return found;
  }

  /** The VietQR picture, fetched here so the page loads nothing from another site. */
  async qr(input: { bank: string; account: string; amount: number; content: string }) {
    const query = new URLSearchParams({ bank: input.bank, acc: input.account, amount: String(input.amount), des: input.content });
    const response = await call(`https://vietqr.app/img?${query}`, {});
    const type = response.headers.get('content-type')?.split(';')[0] ?? '';
    if (type !== 'image/png' && type !== 'image/jpeg') throw new Error('Không phải ảnh');
    return { type, data: Buffer.from(await response.arrayBuffer()) };
  }
}

const when = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const metadata = z.record(z.string(), z.unknown()).nullish().transform((value) => z.uuid().safeParse(value?.order_id).data ?? null);
export const dodoPaymentSchema = z.object({
  payment_id: z.string().min(1), status: z.string().nullish(), total_amount: z.int(), tax: z.int().nullish(), currency: z.string(), created_at: when, metadata,
  checkout_session_id: z.string().nullish(), subscription_id: z.string().nullish(), charge_type: z.string().nullish(),
  service_periods: z.array(z.object({ subscription_id: z.string() })).nullish(), product_cart: z.array(z.object({ product_id: z.string() })).nullish(),
});
export type DodoPayment = z.infer<typeof dodoPaymentSchema>;
export const dodoSubscriptionSchema = z.object({
  subscription_id: z.string().min(1), status: billingSubscriptionStatusSchema, next_billing_date: when.nullish(),
  cancel_at_next_billing_date: z.boolean().default(false), metadata,
});
export type DodoSubscription = z.infer<typeof dodoSubscriptionSchema>;
export const dodoRefundSchema = z.object({
  refund_id: z.string().min(1), payment_id: z.string().min(1), amount: z.int().nullish(), currency: z.string().nullish(), status: z.string(), created_at: when,
});
export const dodoDisputeSchema = z.object({
  dispute_id: z.string().min(1), payment_id: z.string().min(1), amount: z.coerce.number().int().catch(0), currency: z.string(), created_at: when,
});
export const dodoEventSchema = z.object({ type: z.string(), timestamp: when, data: z.record(z.string(), z.unknown()) });

const itemsOf = z.object({ items: z.array(z.unknown()) });

/** The parts of Dodo's API this product uses. Prices and results always come from here or a signed webhook, never the browser. */
@Injectable()
export class DodoClient {
  private readonly logger = new Logger('DodoPayments');

  constructor(@Inject(CONFIG) private readonly config: Config) {}

  async createCheckout(input: { productId: string; orderId: string; customer?: { email: string; name: string }; returnUrl: string; cancelUrl: string; expiresInMinutes: number }) {
    return z.object({ session_id: z.string().min(1), checkout_url: z.url({ protocol: /^https$/ }) }).parse(await this.request('POST', '/checkouts', {
      product_cart: [{ product_id: input.productId, quantity: 1 }], ...(input.customer ? { customer: input.customer } : {}), billing_currency: 'USD',
      feature_flags: { allow_currency_selection: false, allow_discount_code: false, redirect_immediately: true }, metadata: { order_id: input.orderId },
      return_url: input.returnUrl, cancel_url: input.cancelUrl, session_expires_in_minutes: input.expiresInMinutes,
    }));
  }

  async checkoutPayment(sessionId: string) {
    const session = z.object({ payment_id: z.string().nullish(), payment_status: z.string().nullish() }).parse(await this.request('GET', `/checkouts/${encodeURIComponent(sessionId)}`));
    return session.payment_status === 'succeeded' && session.payment_id ? this.payment(session.payment_id) : null;
  }

  async payment(id: string) {
    return dodoPaymentSchema.parse(await this.request('GET', `/payments/${encodeURIComponent(id)}`));
  }

  /** The newest successful charges of one plan, read one by one because the list leaves out the service periods. */
  async subscriptionPayments(id: string) {
    const { items } = itemsOf.parse(await this.request('GET', `/payments?${new URLSearchParams({ subscription_id: id, status: 'succeeded', page_size: '10' })}`));
    const ids = items.map((item) => z.object({ payment_id: z.string() }).parse(item).payment_id);
    return Promise.all(ids.map((payment) => this.payment(payment)));
  }

  async subscription(id: string) {
    return dodoSubscriptionSchema.parse(await this.request('GET', `/subscriptions/${encodeURIComponent(id)}`));
  }

  async setRenewal(id: string, renew: boolean) {
    await this.request('PATCH', `/subscriptions/${encodeURIComponent(id)}`, { cancel_at_next_billing_date: !renew, ...(renew ? {} : { cancel_reason: 'cancelled_by_customer' }) });
    return this.subscription(id);
  }

  async paymentMethodUrl(id: string, returnUrl: string) {
    const answer = z.object({ payment_link: z.url({ protocol: /^https$/ }).nullish() })
      .parse(await this.request('POST', `/subscriptions/${encodeURIComponent(id)}/update-payment-method`, { type: 'new', return_url: returnUrl }));
    if (!answer.payment_link) throw new Error('Không có link đổi thẻ');
    return answer.payment_link;
  }

  private async request(method: string, path: string, body?: object): Promise<unknown> {
    const base = this.config.DODO_PAYMENTS_ENVIRONMENT === 'live_mode' ? 'https://live.dodopayments.com' : 'https://test.dodopayments.com';
    try {
      const response = await call(`${base}${path}`, {
        method, headers: { Authorization: `Bearer ${this.config.DODO_PAYMENTS_API_KEY}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
      const answer = await response.text();
      return answer ? JSON.parse(answer) : {};
    } catch (error) {
      this.logger.warn(`${method} ${path.split('?')[0].replace(/\/[a-z]+_[^/]+/g, '/:id')}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`);
      throw new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'Trang thanh toán đang bận. Bạn thử lại sau ít phút hoặc chọn cách trả khác.');
    }
  }
}
