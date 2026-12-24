import { Inject, Injectable, Logger } from '@nestjs/common';
import { liveSubscriptionStatuses, type BillingProblem, type BillingResolveInput } from '@campaign/shared';
import { Prisma, type BillingOrder, type BillingTransaction } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { lockBrand, nextCreditEntry } from '../assistant/credit-balance';
import { VideoWorkflow } from '../assistant/video-workflow';
import type { Actor } from '../assistant/pipeline-events';
import { AuditService } from '../audit/audit.service';
import { remainingModelAllowance } from '../knowledge/model-allowance';
import type { DodoPayment, DodoSubscription, Transfer } from './providers';

type Tx = Prisma.TransactionClient;
const number = new Intl.NumberFormat('vi-VN');
/** Banks post a transfer a little after it is made. */
const lateGraceMs = 15 * 60_000;
const system: Actor = { actor: 'system' };

/** No 0, O, 1 or I, so a code read off a screen is typed right. */
export const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const codePrefix = 'BFL';
const codePattern = new RegExp(`${codePrefix}[${codeAlphabet}]{8}`, 'g');
/** Order codes in what the bank passed on. Some banks break a long content with spaces, so that is tried last. */
export function orderCodes(texts: string[]) {
  const find = (values: string[]) => [...new Set(values.flatMap((value) => value.toUpperCase().match(codePattern) ?? []))];
  const plain = find(texts);
  return plain.length ? plain : find(texts.map((value) => value.replace(/\s+/g, '')));
}

const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:${key}`}))`;
const underReview = (order: Pick<BillingOrder, 'status'>) => order.status !== 'paid' && order.status !== 'refunded';

/**
 * Everything that turns a provider's word into credit. Each provider reference is one row, written in the same database
 * transaction as the credit it gives, under a lock on that reference and on the brand: a repeated, late or simultaneous
 * notice finds the row and does nothing. Money that does not match its order gives nothing and waits for staff.
 */
@Injectable()
export class BillingMoney {
  private readonly logger = new Logger('BillingMoney');

  constructor(
    private readonly database: Database, private readonly workflow: VideoWorkflow, private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async receiveTransfer(transfer: Transfer) {
    const ours = transfer.accounts.some((account) => account === this.config.SEPAY_ACCOUNT_NUMBER);
    const codes = orderCodes(transfer.texts);
    // SePay reports every account the owner linked; another account's money with no order code is not about this product.
    if ((!ours && !codes.length) || transfer.amount <= 0) return;
    const accountNumber = transfer.accounts[0];
    await this.database.$transaction(async (tx) => {
      // The webhook and the API give one transfer different ids, so the lock is on what both of them share.
      await lock(tx, `sepay:${accountNumber}:${transfer.amount}`);
      const seen = await tx.billingTransaction.findFirst({
        where: {
          provider: 'sepay', kind: 'payment',
          OR: [
            { providerRef: transfer.ref },
            {
              accountNumber, amount: transfer.amount, source: { not: transfer.source },
              ...(transfer.bankRef ? { bankRef: transfer.bankRef } : { occurredAt: transfer.occurredAt, content: transfer.content }),
            },
          ],
        },
        select: { id: true },
      });
      if (seen) return;
      const named = codes.length ? await tx.billingOrder.findMany({ where: { code: { in: codes }, provider: 'sepay' } }) : [];
      const row = {
        provider: 'sepay', kind: 'payment', providerRef: transfer.ref, source: transfer.source, bankRef: transfer.bankRef, accountNumber,
        content: transfer.content?.slice(0, 500) ?? null, amount: transfer.amount, currency: 'VND', occurredAt: transfer.occurredAt,
      };
      if (named.length !== 1) {
        await tx.billingTransaction.create({ data: { ...row, status: 'review', problem: (named.length ? 'many_codes' : codes.length ? 'unknown_order' : 'no_code') satisfies BillingProblem } });
        return;
      }
      await lockBrand(tx, named[0].brandId);
      const order = await tx.billingOrder.findUniqueOrThrow({ where: { id: named[0].id } });
      const partial = await tx.billingTransaction.findMany({ where: { orderId: order.id, status: 'review', problem: 'underpaid' } });
      const before = partial.reduce((sum, part) => sum + Number(part.amount), 0);
      const completes = before > 0 && before + transfer.amount === order.amount;
      const problem: BillingProblem | null = !ours ? 'wrong_account'
        : !underReview(order) ? 'duplicate'
          : order.status === 'cancelled' ? 'cancelled_order'
            : transfer.occurredAt.getTime() > order.expiresAt.getTime() + lateGraceMs ? 'late'
              : transfer.amount === order.amount || completes ? null
                : before + transfer.amount > order.amount ? 'overpaid' : 'underpaid';
      const saved = await tx.billingTransaction.create({ data: { ...row, brandId: order.brandId, orderId: order.id, status: 'review', problem } });
      if (problem) {
        await this.hold(tx, order, problem === 'underpaid'
          ? `Đã nhận ${number.format(before + transfer.amount)}đ, còn thiếu ${number.format(order.amount - before - transfer.amount)}đ. Bạn chuyển tiếp phần còn thiếu với đúng nội dung cũ.`
          : 'Đội đã nhận tiền nhưng chưa khớp với đơn nên đang kiểm tra. Bạn không cần chuyển lại.');
        return;
      }
      if (completes) {
        const settled = await tx.billingTransaction.updateMany({
          where: { id: { in: partial.map((part) => part.id) }, status: 'review' },
          data: { status: 'applied', problem: null, resolution: 'Cộng dồn với lần chuyển sau cho đủ đơn', resolvedAt: new Date() },
        });
        if (settled.count !== partial.length) throw conflict();
      }
      await this.give(tx, order, saved, system);
    });
  }

  async receiveDodoPayment(payment: DodoPayment, source: 'webhook' | 'api') {
    // Changing a card or starting a free period reports a payment of nothing.
    if (payment.total_amount <= 0) return;
    await this.database.$transaction(async (tx) => {
      await lock(tx, `dodo:payment:${payment.payment_id}`);
      if (await tx.billingTransaction.findUnique({ where: { provider_kind_providerRef: { provider: 'dodo', kind: 'payment', providerRef: payment.payment_id } }, select: { id: true } })) return;
      const found = await this.dodoOrder(tx, payment);
      const row = {
        provider: 'dodo', kind: 'payment', providerRef: payment.payment_id, source, amount: payment.total_amount, currency: payment.currency, occurredAt: payment.created_at,
        renewal: payment.charge_type === 'renewal',
      };
      if (!found) {
        await tx.billingTransaction.create({ data: { ...row, status: 'review', problem: 'unknown_order' } });
        await this.reverseEarly(tx, payment.payment_id);
        return;
      }
      await lockBrand(tx, found.brandId);
      const subscription = payment.subscription_id ? await this.linkSubscription(tx, found, payment.subscription_id) : null;
      const order = await tx.billingOrder.findUniqueOrThrow({ where: { id: found.id } });
      const { renewal } = row;
      const problem: BillingProblem | null = payment.currency !== order.currency ? 'wrong_currency'
        // The total carries the tax Dodo adds on top in some countries.
        : payment.total_amount !== order.amount && payment.total_amount - (payment.tax ?? 0) !== order.amount ? 'wrong_amount'
          : payment.product_cart?.length && !payment.product_cart.some((item) => item.product_id === order.productId) ? 'wrong_product'
            : renewal ? !subscription || !payment.service_periods?.some((period) => period.subscription_id === payment.subscription_id) ? 'no_period' : null
              // Paid through their page is paid, even after the order lapsed here.
              : underReview(order) ? null : 'duplicate';
      const saved = await tx.billingTransaction.create({
        data: { ...row, brandId: order.brandId, orderId: order.id, subscriptionId: subscription?.id, status: 'review', problem },
      });
      if (problem) {
        if (!renewal) await this.hold(tx, order, 'Đội đã nhận tiền nhưng chưa khớp với đơn nên đang kiểm tra. Bạn không cần trả lại lần nữa.');
      } else await this.give(tx, order, saved, system);
      await this.reverseEarly(tx, payment.payment_id);
    });
  }

  /** The first charge did not go through. The order stays open: the customer can try again. */
  async dodoPaymentFailed(payment: DodoPayment) {
    await this.database.$transaction(async (tx) => {
      const order = await this.dodoOrder(tx, payment);
      if (order) await tx.billingOrder.updateMany({ where: { id: order.id, status: 'pending' }, data: { note: 'Lần trả vừa rồi không thành công. Bạn thử lại hoặc chọn cách trả khác.' } });
    });
  }

  /** `amount` null: all that is left of the payment. */
  async receiveRefund(refund: { ref: string; paymentRef: string; amount: number | null; currency: string | null; occurredAt: Date }) {
    await this.database.$transaction(async (tx) => {
      await lock(tx, `dodo:payment:${refund.paymentRef}`);
      if (await tx.billingTransaction.findUnique({ where: { provider_kind_providerRef: { provider: 'dodo', kind: 'refund', providerRef: refund.ref } }, select: { id: true } })) return;
      const payment = await this.payment(tx, refund.paymentRef);
      const left = payment ? Number(payment.amount) - await this.refunded(tx, refund.paymentRef) : 0;
      const saved = await tx.billingTransaction.create({ data: {
        provider: 'dodo', kind: 'refund', providerRef: refund.ref, paymentRef: refund.paymentRef, source: 'webhook', amount: refund.amount ?? Math.max(0, left),
        currency: refund.currency ?? payment?.currency ?? 'USD', occurredAt: refund.occurredAt, status: 'review', problem: 'payment_unknown',
      } });
      if (payment) await this.reverse(tx, payment, saved);
    });
  }

  async receiveDispute(dispute: { ref: string; paymentRef: string; amount: number; currency: string; occurredAt: Date; outcome: 'open' | 'kept' | 'lost' }) {
    await this.database.$transaction(async (tx) => {
      await lock(tx, `dodo:payment:${dispute.paymentRef}`);
      const known = await tx.billingTransaction.findUnique({ where: { provider_kind_providerRef: { provider: 'dodo', kind: 'dispute', providerRef: dispute.ref } } });
      const payment = await this.payment(tx, dispute.paymentRef);
      // A closed dispute stays closed when its opening notice comes late.
      if (known && (known.status === 'applied' || known.problem === 'credits_spent' || dispute.outcome === 'open')) return;
      const row = known ?? await tx.billingTransaction.create({ data: {
        provider: 'dodo', kind: 'dispute', providerRef: dispute.ref, paymentRef: dispute.paymentRef, source: 'webhook', amount: dispute.amount, currency: dispute.currency,
        occurredAt: dispute.occurredAt, status: 'review', problem: 'disputed', brandId: payment?.brandId, orderId: payment?.orderId, subscriptionId: payment?.subscriptionId,
      } });
      if (dispute.outcome === 'kept') {
        await tx.billingTransaction.update({ where: { id: row.id }, data: { status: 'dismissed', resolution: 'Ngân hàng giữ nguyên khoản thanh toán', resolvedAt: new Date() } });
      } else if (dispute.outcome === 'lost') {
        if (payment) await this.reverse(tx, payment, row);
        else await tx.billingTransaction.update({ where: { id: row.id }, data: { problem: 'payment_unknown' } });
      }
    });
  }

  /** `at`: when this was true. Notices come out of order, so an older one never overwrites a newer one. */
  async syncSubscription(data: DodoSubscription, at: Date) {
    await this.database.$transaction(async (tx) => {
      const found = await tx.billingSubscription.findUnique({ where: { provider_providerRef: { provider: 'dodo', providerRef: data.subscription_id } }, include: { order: true } });
      const order = found?.order ?? (data.metadata ? await tx.billingOrder.findFirst({ where: { id: data.metadata, provider: 'dodo' } }) : null);
      if (!order) return;
      await lockBrand(tx, order.brandId);
      const row = await this.linkSubscription(tx, order, data.subscription_id);
      if (!row || row.syncedAt > at) return;
      await tx.billingSubscription.update({ where: { id: row.id }, data: {
        status: data.status, cancelAtPeriodEnd: data.cancel_at_next_billing_date, currentPeriodEnd: data.next_billing_date ?? row.currentPeriodEnd, syncedAt: at,
      } });
      const unpaid = ['on_hold', 'past_due'];
      if (unpaid.includes(data.status) && !unpaid.includes(row.status)) {
        await this.say(tx, order.brandId, `Lần gia hạn gói «${order.packageName}» chưa thu được tiền. Bạn mở màn Chi phí và bấm Đổi thẻ để gói chạy tiếp. Credit đang có vẫn dùng bình thường.`);
      }
      if (['cancelled', 'expired'].includes(data.status) && ['active', ...unpaid].includes(row.status)) {
        await this.say(tx, order.brandId, `Gói «${order.packageName}» đã dừng gia hạn. Credit còn lại vẫn dùng được.`);
      }
    });
  }

  async resolve(id: string, input: BillingResolveInput, actorId: string) {
    const known = await this.database.billingTransaction.findUnique({ where: { id } });
    if (!known) throw notFound('Không tìm thấy giao dịch này.');
    await this.database.$transaction(async (tx) => {
      if (known.provider === 'dodo') await lock(tx, `dodo:payment:${known.paymentRef ?? known.providerRef}`);
      const target = input.action === 'apply' ? await tx.billingOrder.findUnique({ where: { code: input.orderCode } })
        : known.orderId ? await tx.billingOrder.findUnique({ where: { id: known.orderId } }) : null;
      if (input.action === 'apply' && !target) throw notFound('Không tìm thấy đơn có mã này.');
      for (const brandId of [...new Set([known.brandId, target?.brandId])].filter((value) => value !== null && value !== undefined).sort()) await lockBrand(tx, brandId);
      const done = await tx.billingTransaction.updateMany({
        where: { id, status: 'review' }, data: { status: 'dismissed', resolution: input.reason, resolvedById: actorId, resolvedAt: new Date() },
      });
      if (!done.count) throw conflict('Giao dịch này đã được xử lý.');
      if (input.action === 'apply') {
        const order = await tx.billingOrder.findUniqueOrThrow({ where: { id: target!.id } });
        const row = await tx.billingTransaction.findUniqueOrThrow({ where: { id } });
        if (row.kind !== 'payment') throw ruleViolation('NOT_A_PAYMENT', 'Chỉ cộng credit cho một khoản khách đã trả.');
        if (row.currency !== order.currency) throw ruleViolation('WRONG_CURRENCY', 'Đơn này dùng tiền tệ khác với giao dịch.');
        const nextCharge = row.renewal && order.interval === 'month';
        if (!nextCharge && !underReview(order)) throw conflict('Đơn này đã được thanh toán rồi.');
        await this.give(tx, order, { ...row, renewal: nextCharge }, { actor: 'staff', actorId });
      }
      if (known.orderId) await this.release(tx, known.orderId);
      await this.audit.record(tx, {
        entity: 'billing_transaction', entityId: id, brandIds: target ? [target.brandId] : known.brandId ? [known.brandId] : [], from: 'review',
        to: input.action === 'apply' ? 'applied' : 'dismissed', actorId, reason: target && input.action === 'apply' ? `${target.code}: ${input.reason}` : input.reason,
      });
    });
  }

  /** Credit staff add by hand. The request id is the ledger row's id, so the same form sent twice adds it once. */
  async addByHand(input: { requestId: string; brandId: string; credits: number; reason: string }, actorId: string) {
    return this.database.$transaction(async (tx) => {
      if (!await tx.brand.findUnique({ where: { id: input.brandId }, select: { id: true } })) throw notFound('Không tìm thấy thương hiệu này.');
      await lockBrand(tx, input.brandId);
      const sent = await tx.creditLedger.findUnique({ where: { id: input.requestId } });
      if (sent) {
        if (sent.accountId !== input.brandId || sent.credits !== input.credits) throw conflict('Lần cộng này đã được ghi với nội dung khác. Mở lại biểu mẫu rồi thử lại.');
        return { balance: sent.balanceAfter };
      }
      const balance = await this.addCredit(tx, input.brandId, input.credits, 'Đội cộng thêm', input.requestId);
      await this.audit.record(tx, { entity: 'credit', entityId: input.requestId, brandIds: [input.brandId], to: `+${input.credits}`, actorId, reason: input.reason });
      await this.wake(tx, input.brandId, input.credits, null, { actor: 'staff', actorId });
      await this.say(tx, input.brandId, `Đội vừa cộng thêm ${number.format(input.credits)} credit cho bạn. Số dư mới: ${number.format(balance)} credit.`);
      return { balance };
    });
  }

  private payment(tx: Tx, ref: string) {
    return tx.billingTransaction.findUnique({ where: { provider_kind_providerRef: { provider: 'dodo', kind: 'payment', providerRef: ref } } });
  }

  private async dodoOrder(tx: Tx, payment: DodoPayment) {
    if (payment.subscription_id) {
      const subscription = await tx.billingSubscription.findUnique({ where: { provider_providerRef: { provider: 'dodo', providerRef: payment.subscription_id } }, include: { order: true } });
      if (subscription) return subscription.order;
    }
    const known = [...(payment.metadata ? [{ id: payment.metadata }] : []), ...(payment.checkout_session_id ? [{ checkoutRef: payment.checkout_session_id }] : [])];
    return known.length ? tx.billingOrder.findFirst({ where: { provider: 'dodo', OR: known } }) : null;
  }

  /** Under the brand's lock. Null when the order already has another plan: its charges are then looked at by staff. */
  private async linkSubscription(tx: Tx, order: Pick<BillingOrder, 'id' | 'brandId'>, ref: string) {
    const known = await tx.billingSubscription.findFirst({ where: { provider: 'dodo', OR: [{ providerRef: ref }, { orderId: order.id }] }, orderBy: { createdAt: 'asc' } });
    if (known) return known.providerRef === ref ? known : null;
    return tx.billingSubscription.create({ data: { brandId: order.brandId, orderId: order.id, provider: 'dodo', providerRef: ref, status: 'pending', syncedAt: new Date(0) } });
  }

  private async hold(tx: Tx, order: BillingOrder, note: string) {
    if (underReview(order)) await tx.billingOrder.update({ where: { id: order.id }, data: { status: 'review', note } });
  }

  /** Staff settled the last open transfer of an order that never got paid: it goes back to waiting, or has run out by now. */
  private async release(tx: Tx, orderId: string) {
    if (await tx.billingTransaction.count({ where: { orderId, status: 'review' } })) return;
    const order = await tx.billingOrder.findUniqueOrThrow({ where: { id: orderId } });
    if (order.status === 'review') await tx.billingOrder.update({ where: { id: orderId }, data: { status: order.expiresAt > new Date() ? 'pending' : 'expired', note: null } });
  }

  private async addCredit(tx: Tx, brandId: string, credits: number, note: string, id?: string) {
    const { balance, createdAt } = await nextCreditEntry(tx, brandId);
    await tx.creditLedger.create({ data: { id, accountId: brandId, type: 'topup', credits, balanceAfter: balance + credits, createdAt, note } });
    return balance + credits;
  }

  /** The one place a payment becomes credit and model allowance. */
  private async give(tx: Tx, order: BillingOrder, row: Pick<BillingTransaction, 'id' | 'renewal' | 'occurredAt'>, by: Actor) {
    const ledger = await tx.creditLedger.findUnique({ where: { id: row.id }, select: { id: true } });
    if (ledger) throw conflict('Giao dịch này đã được cộng credit.');
    const balance = await this.addCredit(tx, order.brandId, order.credits, `${row.renewal ? 'Gia hạn gói' : 'Mua gói'} ${order.packageName} · ${order.code}`, row.id);
    if (order.modelMicroUsd) await tx.brandModelGrant.create({ data: { id: row.id, brandId: order.brandId, microUsd: order.modelMicroUsd } });
    await tx.billingTransaction.update({ where: { id: row.id }, data: {
      status: 'applied', problem: null, brandId: order.brandId, orderId: order.id, renewal: row.renewal, credits: order.credits, modelMicroUsd: order.modelMicroUsd, ledgerId: row.id,
    } });
    if (!row.renewal) await tx.billingOrder.update({ where: { id: order.id }, data: { status: 'paid', paidAt: row.occurredAt, note: null } });
    const resumed = await this.wake(tx, order.brandId, order.credits, order.code, by);
    await this.say(tx, order.brandId, `${row.renewal ? `Gói «${order.packageName}» đã gia hạn` : `Đã nhận thanh toán gói «${order.packageName}»`}. Bạn có thêm ${number.format(order.credits)} credit, số dư mới: ${number.format(balance)} credit.${resumed ? ' Đội làm tiếp bài đang chờ.' : ''}`);
    this.logger.log(`Đã cộng ${order.credits} credit cho đơn ${order.code}`);
  }

  /** Settle the "not enough credit" cards and let the posts waiting for it go on. A post still short asks again by itself. */
  private async wake(tx: Tx, brandId: string, credits: number, orderCode: string | null, by: Actor) {
    const waiting = await tx.jobRun.count({ where: { brandId, state: 'waiting_credit' } });
    const now = new Date();
    await tx.actionCard.updateMany({
      where: { brandId, kind: 'budget_raise', state: 'pending', expiresAt: { gt: now } },
      data: { state: 'confirmed', confirmedAt: now, result: { action: 'primary', note: null, data: { credits, ...(orderCode ? { orderCode } : {}) } } },
    });
    await this.workflow.resumeCredit(tx, brandId, by);
    return waiting > 0;
  }

  /** Refund notices that came before their payment. */
  private async reverseEarly(tx: Tx, paymentRef: string) {
    const early = await tx.billingTransaction.findMany({ where: { provider: 'dodo', paymentRef, status: 'review', problem: 'payment_unknown' }, orderBy: { occurredAt: 'asc' } });
    const payment = early.length ? await this.payment(tx, paymentRef) : null;
    if (payment) for (const row of early) await this.reverse(tx, payment, row);
  }

  /** What was already sent back of one payment. */
  private async refunded(tx: Tx, paymentRef: string, except?: string) {
    const rows = await tx.billingTransaction.findMany({ where: { provider: 'dodo', paymentRef, id: { not: except }, kind: { in: ['refund', 'dispute'] } } });
    const counted = rows.filter((row) => row.problem === 'credits_spent' || row.status === 'applied');
    const payment = await this.payment(tx, paymentRef);
    return counted.some((row) => row.kind === 'dispute') ? Number(payment?.amount ?? 0) : counted.reduce((sum, row) => sum + Number(row.amount), 0);
  }

  /**
   * Take back credit and allowance in proportion to the money returned, never more than is left: what was already used
   * cannot be taken, so the balance stays at zero and staff see the shortfall.
   */
  private async reverse(tx: Tx, payment: BillingTransaction, row: BillingTransaction) {
    const link = { brandId: payment.brandId, orderId: payment.orderId, subscriptionId: payment.subscriptionId };
    const total = Number(payment.amount);
    const before = Math.min(total, await this.refunded(tx, payment.providerRef, row.id));
    if (row.kind === 'refund' && row.currency !== payment.currency) {
      await tx.billingTransaction.update({ where: { id: row.id }, data: { ...link, problem: 'wrong_currency' } });
      return;
    }
    const after = row.kind === 'dispute' ? total : Math.min(total, before + Number(row.amount));
    if (payment.brandId) await lockBrand(tx, payment.brandId);
    if (payment.status !== 'applied' || !payment.credits || !payment.brandId) {
      // This money never became credit, so there is only the paperwork to close.
      await tx.billingTransaction.update({ where: { id: row.id }, data: { ...link, status: 'applied', problem: null } });
      if (after === total && payment.status === 'review') {
        await tx.billingTransaction.update({ where: { id: payment.id }, data: { status: 'dismissed', resolution: 'Đã hoàn tiền cho khách', resolvedAt: new Date() } });
        if (payment.orderId) await this.release(tx, payment.orderId);
      }
      return;
    }
    const share = (value: number) => Math.round((value * after) / total) - Math.round((value * before) / total);
    const owed = share(payment.credits);
    const owedModel = share(payment.modelMicroUsd);
    const { balance, createdAt } = await nextCreditEntry(tx, payment.brandId);
    const credits = Math.max(0, Math.min(owed, balance));
    // Grants must stay positive and the first one starts the meter, so the payment's own grant shrinks to one micro-dollar at least.
    const grant = await tx.brandModelGrant.findUnique({ where: { id: payment.id } });
    const model = grant ? Math.max(0, Math.min(owedModel, grant.microUsd - 1, await remainingModelAllowance(tx as unknown as Database, payment.brandId))) : 0;
    const order = payment.orderId ? await tx.billingOrder.findUniqueOrThrow({ where: { id: payment.orderId } }) : null;
    if (credits) await tx.creditLedger.create({ data: { id: row.id, accountId: payment.brandId, type: 'charge', credits: -credits, balanceAfter: balance - credits, createdAt, note: `Thu lại credit vì đã hoàn tiền${order ? ` · ${order.code}` : ''}` } });
    if (model) await tx.brandModelGrant.update({ where: { id: payment.id }, data: { microUsd: { decrement: model } } });
    const short = credits < owed;
    await tx.billingTransaction.update({ where: { id: row.id }, data: {
      ...link, credits: -credits, modelMicroUsd: -model, ledgerId: credits ? row.id : null, status: short ? 'review' : 'applied', problem: short ? 'credits_spent' : null,
    } });
    if (order && after === total && !payment.renewal) await tx.billingOrder.update({ where: { id: order.id }, data: { status: 'refunded', note: null } });
    await this.say(tx, payment.brandId, `Khoản thanh toán${order ? ` của đơn ${order.code}` : ''} đã được hoàn${after < total ? ' một phần' : ''}. ${credits ? `Đội thu lại ${number.format(credits)} credit, số dư còn ${number.format(balance - credits)} credit.` : 'Số dư credit không đổi.'}`);
  }

  private say(tx: Tx, brandId: string, text: string) {
    return tx.chatMessage.create({ data: { brandId, role: 'assistant', text } });
  }
}

export const isLive = (status: string) => (liveSubscriptionStatuses as readonly string[]).includes(status);
