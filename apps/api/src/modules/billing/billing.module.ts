import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, type OnApplicationBootstrap, Param, Post, Put, Query, type RawBodyRequest, Req, Res } from '@nestjs/common';
import {
  billingManualCreditInputSchema, billingManualCreditSchema, billingOrderInputSchema, billingPackageInputSchema, billingPageQuerySchema, billingRenewalInputSchema, billingResolveInputSchema,
  billingTransactionQuerySchema, type BillingManualCreditInput, type BillingOrderInput, type BillingPackageInput, type BillingResolveInput,
} from '@campaign/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { ApiError, ZodBody, type ApiRequest, type AuthenticatedRequest } from '../../core/http';
import { AssistantModule } from '../assistant/assistant.module';
import { AuditModule } from '../audit/audit.module';
import { BearerAuth, Public, Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsModule } from '../settings/settings.module';
import { BillingMoney } from './money';
import { BillingOrders } from './orders';
import {
  DodoClient, dodoDisputeSchema, dodoEventSchema, dodoPaymentSchema, dodoRefundSchema, dodoSigned, dodoSubscriptionSchema, methodReady, SepayClient, sepaySigned, sepayWebhookSchema, webhookTransfer,
} from './providers';

const uuid = new ZodBody(z.uuid());
const pageQuery = new ZodBody(billingPageQuerySchema);
const packageInput = new ZodBody(billingPackageInputSchema);

@Controller()
class BillingController {
  constructor(private readonly orders: BillingOrders) {}

  /** For the landing page and anyone not signed in. */
  @Public()
  @Get('billing/packages')
  onSale() {
    return this.orders.onSale();
  }

  @Get('brands/:id/billing/options')
  options(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.orders.options(id, request.session.user);
  }

  @Get('brands/:id/billing/orders')
  history(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.orders.history(id, request.session.user);
  }

  @Post('brands/:id/billing/orders')
  create(@Param('id', uuid) id: string, @Body(new ZodBody(billingOrderInputSchema)) body: BillingOrderInput, @Req() request: AuthenticatedRequest) {
    return this.orders.create(id, body, request.session.user);
  }

  @Get('brands/:id/billing/orders/:orderId')
  order(@Param('id', uuid) id: string, @Param('orderId', uuid) orderId: string, @Req() request: AuthenticatedRequest) {
    return this.orders.get(id, orderId, request.session.user);
  }

  @Get('brands/:id/billing/orders/:orderId/qr')
  async qr(@Param('id', uuid) id: string, @Param('orderId', uuid) orderId: string, @Req() request: AuthenticatedRequest, @Res() response: Response) {
    const { type, data } = await this.orders.qr(id, orderId, request.session.user);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.type(type).send(data);
  }

  @Post('brands/:id/billing/orders/:orderId/check')
  @HttpCode(200)
  check(@Param('id', uuid) id: string, @Param('orderId', uuid) orderId: string, @Req() request: AuthenticatedRequest) {
    return this.orders.check(id, orderId, request.session.user);
  }

  @Post('brands/:id/billing/orders/:orderId/cancel')
  @HttpCode(200)
  cancel(@Param('id', uuid) id: string, @Param('orderId', uuid) orderId: string, @Req() request: AuthenticatedRequest) {
    return this.orders.cancel(id, orderId, request.session.user);
  }

  @Post('brands/:id/billing/subscriptions/:subscriptionId/renewal')
  @HttpCode(200)
  renewal(@Param('id', uuid) id: string, @Param('subscriptionId', uuid) subscriptionId: string, @Body(new ZodBody(billingRenewalInputSchema)) body: { renew: boolean }, @Req() request: AuthenticatedRequest) {
    return this.orders.setRenewal(id, subscriptionId, body.renew, request.session.user);
  }

  @Post('brands/:id/billing/subscriptions/:subscriptionId/card')
  @HttpCode(200)
  card(@Param('id', uuid) id: string, @Param('subscriptionId', uuid) subscriptionId: string, @Req() request: AuthenticatedRequest) {
    return this.orders.changeCard(id, subscriptionId, request.session.user);
  }
}

/** Finance follows the money; only an admin changes prices or adds credit by hand. */
@Roles('finance', 'admin')
@Controller('admin/billing')
class AdminBillingController {
  constructor(private readonly orders: BillingOrders, private readonly money: BillingMoney) {}

  @Get('setup')
  setup() {
    return this.orders.setup();
  }

  @Get('packages')
  packages() {
    return this.orders.packages();
  }

  @Roles('admin')
  @Post('packages')
  createPackage(@Body(packageInput) body: BillingPackageInput, @Req() request: AuthenticatedRequest) {
    return this.orders.savePackage(null, body, request.session.user.id);
  }

  @Roles('admin')
  @Put('packages/:id')
  updatePackage(@Param('id', uuid) id: string, @Body(packageInput) body: BillingPackageInput, @Req() request: AuthenticatedRequest) {
    return this.orders.savePackage(id, body, request.session.user.id);
  }

  @Get('orders')
  list(@Query(pageQuery) query: { page: number; search?: string }) {
    return this.orders.orders(query);
  }

  @Get('transactions')
  transactions(@Query(new ZodBody(billingTransactionQuerySchema)) query: { page: number; search?: string; status: string }) {
    return this.orders.transactions(query);
  }

  @Post('transactions/:id/resolve')
  @HttpCode(204)
  resolve(@Param('id', uuid) id: string, @Body(new ZodBody(billingResolveInputSchema)) body: BillingResolveInput, @Req() request: AuthenticatedRequest) {
    return this.money.resolve(id, body, request.session.user.id);
  }

  @Roles('admin')
  @Post('credits')
  @HttpCode(200)
  async credits(@Body(new ZodBody(billingManualCreditInputSchema)) body: BillingManualCreditInput, @Req() request: AuthenticatedRequest) {
    return billingManualCreditSchema.parse(await this.money.addByHand(body, request.session.user.id));
  }
}

/** The providers call these. There is no session: the signature over the untouched body is the only proof of who is calling. */
@BearerAuth()
@Controller('webhooks/billing')
class BillingWebhooks {
  constructor(private readonly money: BillingMoney, @Inject(CONFIG) private readonly config: Config) {}

  @Post('sepay')
  @HttpCode(200)
  async sepay(@Req() request: RawBodyRequest<ApiRequest>) {
    const raw = this.raw(request, 'sepay');
    if (!sepaySigned(this.config.SEPAY_WEBHOOK_SECRET!, { signature: request.get('x-sepay-signature'), timestamp: request.get('x-sepay-timestamp') }, raw)) throw unsigned();
    const body = this.read(sepayWebhookSchema, request.body);
    if (body.transferType === 'in') await this.money.receiveTransfer(webhookTransfer(body));
    // SePay counts the notice as delivered only on exactly this answer.
    return { success: true };
  }

  @Post('dodo')
  @HttpCode(200)
  async dodo(@Req() request: RawBodyRequest<ApiRequest>) {
    const raw = this.raw(request, 'dodo');
    const headers = { id: request.get('webhook-id'), signature: request.get('webhook-signature'), timestamp: request.get('webhook-timestamp') };
    if (!dodoSigned(this.config.DODO_PAYMENTS_WEBHOOK_KEY!, headers, raw)) throw unsigned();
    const { type, timestamp, data } = this.read(dodoEventSchema, request.body);
    if (type === 'payment.succeeded') await this.money.receiveDodoPayment(this.read(dodoPaymentSchema, data), 'webhook');
    else if (type === 'payment.failed') await this.money.dodoPaymentFailed(this.read(dodoPaymentSchema, data));
    else if (type === 'refund.succeeded') {
      const refund = this.read(dodoRefundSchema, data);
      await this.money.receiveRefund({ ref: refund.refund_id, paymentRef: refund.payment_id, amount: refund.amount ?? null, currency: refund.currency ?? null, occurredAt: refund.created_at });
    } else if (type.startsWith('dispute.')) {
      const dispute = this.read(dodoDisputeSchema, data);
      const outcome = ['dispute.won', 'dispute.cancelled'].includes(type) ? 'kept' as const : ['dispute.lost', 'dispute.accepted'].includes(type) ? 'lost' as const : 'open' as const;
      await this.money.receiveDispute({ ref: dispute.dispute_id, paymentRef: dispute.payment_id, amount: dispute.amount, currency: dispute.currency, occurredAt: dispute.created_at, outcome });
    } else if (type.startsWith('subscription.')) await this.money.syncSubscription(this.read(dodoSubscriptionSchema, data), timestamp);
    return { received: true };
  }

  private raw(request: RawBodyRequest<ApiRequest>, method: 'sepay' | 'dodo') {
    if (!methodReady(this.config, method)) throw new ApiError(404, 'NOT_FOUND', 'Cách trả này chưa bật.');
    if (!request.rawBody) throw unsigned();
    return request.rawBody;
  }

  /** A signed notice in an unknown shape is refused, so the provider keeps it and sends it again. */
  private read<T>(schema: z.ZodType<T>, value: unknown) {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new ApiError(422, 'UNREADABLE_WEBHOOK', 'Không đọc được nội dung webhook.', parsed.error.issues.map(({ path, code }) => ({ path: path.join('.'), code })));
    return parsed.data;
  }
}
const unsigned = () => new ApiError(401, 'INVALID_SIGNATURE', 'Chữ ký không hợp lệ.');

@Injectable()
class BillingWorker implements OnApplicationBootstrap {
  constructor(private readonly jobs: JobsService, private readonly orders: BillingOrders) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.billingSweep, () => this.orders.sweep());
    await this.jobs.schedule(queues.billingSweep, '*/10 * * * *');
  }
}

@Module({
  imports: [AssistantModule, AuditModule, BrandsModule, SettingsModule], controllers: [BillingController, AdminBillingController, BillingWebhooks],
  providers: [BillingMoney, BillingOrders, DodoClient, SepayClient, BillingWorker],
})
export class BillingModule {}
