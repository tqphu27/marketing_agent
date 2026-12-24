import { z } from 'zod';

/** How a customer pays: a Vietnamese bank transfer seen by SePay, or Dodo Payments' own checkout page. */
export const billingMethodSchema = z.enum(['sepay', 'dodo']);
export type BillingMethod = z.infer<typeof billingMethodSchema>;
export const billingMethodLabels: Record<BillingMethod, string> = { sepay: 'Chuyển khoản ngân hàng', dodo: 'Thẻ quốc tế' };
export const billingCurrencySchema = z.enum(['VND', 'USD']);
export const billingMethodCurrency = { sepay: 'VND', dodo: 'USD' } as const satisfies Record<BillingMethod, z.infer<typeof billingCurrencySchema>>;

export const billingIntervalSchema = z.enum(['once', 'month']);
export type BillingInterval = z.infer<typeof billingIntervalSchema>;
export const billingIntervalLabels: Record<BillingInterval, string> = { once: 'Mua một lần', month: 'Theo tháng' };

const amountMax = 2_000_000_000;
const price = (max: number) => z.int('Nhập số nguyên.').min(1, 'Giá phải lớn hơn 0.').max(max, 'Giá quá lớn.').nullable();

/**
 * What staff put on sale. Prices are never seeded: an unpriced or hidden package is simply not offered. Dollar prices are
 * in cents, and need the matching Dodo product because Dodo charges what that product says.
 */
const packageFields = z.object({
  name: z.string().trim().min(2, 'Ghi tên gói.').max(80, 'Tối đa 80 ký tự.'),
  description: z.string().trim().max(300, 'Tối đa 300 ký tự.'),
  /** What the customer gets, one short line each, as shown on the plan card. */
  highlights: z.array(z.string().trim().min(1).max(120, 'Mỗi dòng tối đa 120 ký tự.')).max(8, 'Tối đa 8 dòng.').default([]),
  /** The one plan to point people to. Saving it here takes the mark off every other package. */
  recommended: z.boolean().default(false),
  interval: billingIntervalSchema,
  credits: z.int('Nhập số nguyên.').min(1, 'Ít nhất 1 credit.').max(1_000_000, 'Tối đa 1.000.000 credit.'),
  /** Model spending that comes with it, in micro-dollars. Staff only: customers never see it. */
  modelMicroUsd: z.int('Nhập số nguyên.').min(0, 'Không được âm.').max(amountMax, 'Hạn mức quá lớn.'),
  priceVnd: price(amountMax),
  priceUsdCents: price(10_000_000),
  dodoProductId: z.string().trim().regex(/^[A-Za-z0-9_-]{3,100}$/, 'Mã sản phẩm Dodo có dạng pdt_...').nullable(),
  active: z.boolean(),
  sortOrder: z.int().min(0).max(10_000),
}).strict();
export const billingPackageInputSchema = packageFields.superRefine((value, ctx) => {
  if (value.dodoProductId && !value.priceUsdCents) ctx.addIssue({ code: 'custom', path: ['priceUsdCents'], message: 'Nhập giá USD đúng bằng giá của sản phẩm bên Dodo.' });
  if (value.active && !value.priceVnd && !(value.priceUsdCents && value.dodoProductId)) {
    ctx.addIssue({ code: 'custom', path: ['active'], message: 'Gói đang bán cần giá VND, hoặc giá USD kèm mã sản phẩm Dodo.' });
  }
  // Credit alone does not open a chat whose model allowance ran out.
  if (value.active && value.modelMicroUsd === 0) ctx.addIssue({ code: 'custom', path: ['modelMicroUsd'], message: 'Gói đang bán cần hạn mức lớn hơn 0, nếu không khách trả tiền xong vẫn không trò chuyện được.' });
});
export type BillingPackageInput = z.infer<typeof billingPackageInputSchema>;
export const adminBillingPackageSchema = z.object({ ...packageFields.shape, id: z.uuid(), updatedAt: z.iso.datetime() });
export type AdminBillingPackage = z.infer<typeof adminBillingPackageSchema>;
export const adminBillingPackagesSchema = z.object({ data: z.array(adminBillingPackageSchema) });

/** A package as anyone may see it, the landing page included. */
export const publicBillingPackageSchema = z.object({
  id: z.uuid(), name: z.string(), description: z.string(), highlights: z.array(z.string()), recommended: z.boolean(), interval: billingIntervalSchema, credits: z.int(),
  priceVnd: z.int().nullable(), priceUsdCents: z.int().nullable(),
});
export type PublicBillingPackage = z.infer<typeof publicBillingPackageSchema>;
const planFacts = {
  /** Credit a new account's first brand starts with; 0 when there is no trial. */
  trialCredits: z.int(),
  /** What one new post costs today, to say roughly how many posts a plan is worth. */
  creditsPerPost: z.int(),
};
export const publicBillingPackagesSchema = z.object({ data: z.array(publicBillingPackageSchema), ...planFacts });
export type PublicBillingPackages = z.infer<typeof publicBillingPackagesSchema>;

export const billingOptionsSchema = z.object({
  /** Only packages at least one open method can sell. */
  packages: z.array(publicBillingPackageSchema.extend({ methods: z.array(billingMethodSchema) })),
  methods: z.array(billingMethodSchema),
  ...planFacts,
  /** The monthly plan running now. `renews` false: it stops by itself at `until`. */
  current: z.object({ packageId: z.uuid(), packageName: z.string(), method: billingMethodSchema, until: z.iso.datetime().nullable(), renews: z.boolean() }).nullable(),
  /** Started with the trial and has not paid for anything yet. */
  onTrial: z.boolean(),
  /** The pretend top-up in the chat card: never in production, and only behind its flag. */
  simulated: z.boolean(),
});
export type BillingOptions = z.infer<typeof billingOptionsSchema>;

/** review: money arrived but does not match, so nothing was credited and staff look at it. */
export const billingOrderStatusSchema = z.enum(['pending', 'paid', 'review', 'expired', 'cancelled', 'refunded']);
export type BillingOrderStatus = z.infer<typeof billingOrderStatusSchema>;
export const billingOrderStatusLabels: Record<BillingOrderStatus, string> = {
  pending: 'Chờ thanh toán', paid: 'Đã thanh toán', review: 'Đang kiểm tra', expired: 'Đã hết hạn', cancelled: 'Đã huỷ', refunded: 'Đã hoàn tiền',
};
export const billingOrderInputSchema = z.object({ packageId: z.uuid(), method: billingMethodSchema }).strict();
export type BillingOrderInput = z.infer<typeof billingOrderInputSchema>;
export const billingOrderSchema = z.object({
  id: z.uuid(), code: z.string(), packageName: z.string(), interval: billingIntervalSchema, method: billingMethodSchema,
  currency: billingCurrencySchema, amount: z.int(), credits: z.int(), status: billingOrderStatusSchema,
  createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), paidAt: z.iso.datetime().nullable(),
  /** Money already received for it but not enough yet; sending the rest with the same content completes it. */
  received: z.int(), note: z.string().nullable(),
});
export type BillingOrder = z.infer<typeof billingOrderSchema>;
export const billingOrderDetailSchema = billingOrderSchema.extend({
  transfer: z.object({ bank: z.string(), accountNumber: z.string(), accountName: z.string().nullable(), content: z.string(), amount: z.int() }).nullable(),
  checkoutUrl: z.url().nullable(),
});
export type BillingOrderDetail = z.infer<typeof billingOrderDetailSchema>;

export const billingSubscriptionStatusSchema = z.enum(['pending', 'active', 'on_hold', 'paused', 'cancelled', 'failed', 'expired', 'past_due']);
export type BillingSubscriptionStatus = z.infer<typeof billingSubscriptionStatusSchema>;
export const billingSubscriptionStatusLabels: Record<BillingSubscriptionStatus, string> = {
  pending: 'Đang xử lý', active: 'Đang hoạt động', on_hold: 'Tạm ngưng vì chưa thu được tiền', paused: 'Tạm dừng', cancelled: 'Đã huỷ',
  failed: 'Không tạo được', expired: 'Đã kết thúc', past_due: 'Gia hạn chưa thành công',
};
/** Still renewing, or able to: a brand has at most one of these. */
export const liveSubscriptionStatuses: readonly BillingSubscriptionStatus[] = ['pending', 'active', 'on_hold', 'paused', 'past_due'];
export const billingSubscriptionSchema = z.object({
  id: z.uuid(), packageName: z.string(), amount: z.int(), currency: billingCurrencySchema, credits: z.int(),
  status: billingSubscriptionStatusSchema, cancelAtPeriodEnd: z.boolean(), currentPeriodEnd: z.iso.datetime().nullable(),
});
export type BillingSubscription = z.infer<typeof billingSubscriptionSchema>;
export const billingHistorySchema = z.object({ orders: z.array(billingOrderSchema), subscriptions: z.array(billingSubscriptionSchema) });
export const billingRenewalInputSchema = z.object({ renew: z.boolean() }).strict();
export const billingRedirectSchema = z.object({ url: z.url({ protocol: /^https$/ }) });

export const billingProblemSchema = z.enum([
  'no_code', 'unknown_order', 'many_codes', 'underpaid', 'overpaid', 'late', 'cancelled_order', 'duplicate', 'wrong_account', 'wrong_amount',
  'wrong_currency', 'wrong_product', 'no_period', 'payment_unknown', 'credits_spent', 'disputed',
]);
export type BillingProblem = z.infer<typeof billingProblemSchema>;
export const billingProblemLabels: Record<BillingProblem, string> = {
  no_code: 'Nội dung chuyển khoản không có mã đơn', unknown_order: 'Không tìm thấy đơn này', many_codes: 'Nội dung có nhiều mã đơn',
  underpaid: 'Chuyển thiếu tiền', overpaid: 'Chuyển thừa tiền', late: 'Chuyển sau khi đơn hết hạn', cancelled_order: 'Đơn đã huỷ',
  duplicate: 'Đơn đã được thanh toán trước đó', wrong_account: 'Tiền vào tài khoản khác', wrong_amount: 'Số tiền khác giá của đơn',
  wrong_currency: 'Trả bằng tiền tệ khác', wrong_product: 'Sản phẩm bên Dodo khác gói đã mua', no_period: 'Khoản thu không kèm kỳ dùng mới',
  payment_unknown: 'Chưa thấy khoản thanh toán gốc', credits_spent: 'Khách đã dùng một phần credit trước khi hoàn tiền', disputed: 'Khách đang khiếu nại với ngân hàng',
};

export const billingTransactionStatusSchema = z.enum(['applied', 'review', 'dismissed']);
export const adminBillingTransactionSchema = z.object({
  id: z.uuid(), method: billingMethodSchema, kind: z.enum(['payment', 'refund', 'dispute']), reference: z.string(), bankReference: z.string().nullable(),
  amount: z.number().int(), currency: z.string(), content: z.string().nullable(), occurredAt: z.iso.datetime(),
  status: billingTransactionStatusSchema, problem: billingProblemSchema.nullable(), credits: z.int(),
  orderCode: z.string().nullable(), brandName: z.string().nullable(), resolution: z.string().nullable(), resolvedAt: z.iso.datetime().nullable(),
});
export type AdminBillingTransaction = z.infer<typeof adminBillingTransactionSchema>;
export const adminBillingOrderSchema = billingOrderSchema.extend({ brandId: z.uuid(), brandName: z.string(), createdBy: z.string() });
export type AdminBillingOrder = z.infer<typeof adminBillingOrderSchema>;
const pageMeta = z.object({ page: z.int(), pageSize: z.int(), total: z.int() });
export const adminBillingOrdersSchema = z.object({ data: z.array(adminBillingOrderSchema), meta: pageMeta });
export const adminBillingTransactionsSchema = z.object({ data: z.array(adminBillingTransactionSchema), meta: pageMeta });
export const billingPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  search: z.string().trim().max(80).optional(),
});
export const billingTransactionQuerySchema = billingPageQuerySchema.extend({ status: billingTransactionStatusSchema.default('review') });

const reason = z.string().trim().min(5, 'Ghi lý do, ít nhất 5 ký tự.').max(500, 'Tối đa 500 ký tự.');
/** apply: give the order's package for this money. dismiss: nothing to give, for example it was sent back to the customer. */
export const billingResolveInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('apply'), orderCode: z.string().trim().toUpperCase().min(1, 'Nhập mã đơn.').max(20), reason }).strict(),
  z.object({ action: z.literal('dismiss'), reason }).strict(),
]);
export type BillingResolveInput = z.infer<typeof billingResolveInputSchema>;
/** `requestId` is made once per form, so sending it twice adds the credit once. */
export const billingManualCreditInputSchema = z.object({
  requestId: z.uuid(), brandId: z.uuid('Chọn thương hiệu.'), credits: z.int('Nhập số nguyên.').min(1, 'Ít nhất 1 credit.').max(100_000, 'Tối đa 100.000 credit mỗi lần.'), reason,
}).strict();
export type BillingManualCreditInput = z.infer<typeof billingManualCreditInputSchema>;
export const billingManualCreditSchema = z.object({ balance: z.int() });

/** What is switched on, and which variables are missing: names only, never values. */
export const billingSetupSchema = z.object({
  methods: z.array(z.object({ id: billingMethodSchema, ready: z.boolean(), testMode: z.boolean(), missing: z.array(z.string()), webhookUrl: z.url() })),
});
