require('reflect-metadata');

const { createHmac, randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { orderCodes } = require('../dist/modules/billing/money');
const { BillingOrders, monthAfter } = require('../dist/modules/billing/orders');
const { billingMethods, DodoClient, dodoPaymentSchema, dodoSigned, SepayClient, sepaySigned, simulatedTopUp } = require('../dist/modules/billing/providers');
const { ChatBudget } = require('../dist/modules/owner-chat/chat-budget');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

const sepaySecret = 'sepay-test-secret';
const dodoKey = Buffer.from('dodo-test-secret-0123456789').toString('base64');
const account = '0071000888888';
let app;
let config;
let database;
let settings;
/** Stand in for the providers: nothing here leaves the machine. */
const dodo = {};
const sepay = { canList: () => true, incoming: async () => [], qr: async () => ({ type: 'image/png', data: Buffer.from('png') }) };
const resetDodo = () => Object.assign(dodo, {
  createCheckout: jest.fn(async () => ({ session_id: `cks_${randomUUID()}`, checkout_url: 'https://test.checkout.dodopayments.com/session' })),
  checkoutPayment: jest.fn(async () => null), subscriptionPayments: jest.fn(async () => []),
  subscription: jest.fn(), setRenewal: jest.fn(), paymentMethodUrl: jest.fn(async () => 'https://test.checkout.dodopayments.com/card'),
});

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  settings = {
    ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_SIMULATED_TOPUP: false,
    SEPAY_WEBHOOK_SECRET: sepaySecret, SEPAY_BANK: 'Vietcombank', SEPAY_ACCOUNT_NUMBER: account, SEPAY_ACCOUNT_NAME: 'CONG TY THU', SEPAY_API_TOKEN: undefined,
    DODO_PAYMENTS_API_KEY: 'dodo_test_x', DODO_PAYMENTS_WEBHOOK_KEY: `whsec_${dodoKey}`, DODO_PAYMENTS_ENVIRONMENT: 'test_mode', BILLING_ORDER_TTL_HOURS: 24,
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue(settings).overrideProvider(DodoClient).useValue(dodo).overrideProvider(SepayClient).useValue(sepay).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  setup(app);
  await app.init();
  database = app.get(Database);
});
beforeEach(async () => {
  resetDodo();
  await database.billingPackage.updateMany({ data: { active: false } });
});
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state = 'created'`;
  await app?.close();
});

const http = () => app.getHttpAdapter().getInstance();
async function signIn(role = 'brand_owner') {
  const email = `${randomUUID()}@billing.test`;
  const user = await database.user.create({ data: { name: 'Chị Lan', email, role } });
  const agent = request.agent(http());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, agent };
}
async function shop() {
  const { user, agent } = await signIn();
  const brand = await database.brand.create({ data: { name: `Quán ${randomUUID().slice(0, 8)}`, industry: 'fnb', members: { create: { userId: user.id, role: 'brand_owner' } } } });
  return { user, agent, brand };
}
const pack = (extra = {}) => database.billingPackage.create({ data: {
  name: 'Gói thử', interval: 'once', credits: 100, modelMicroUsd: 2_000_000, priceVnd: 100_000, priceUsdCents: 500, dodoProductId: 'pdt_test', active: true, ...extra,
} });
const post = (agent, path, body = {}) => agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
async function order(sample, packageId, method = 'sepay') {
  const { body } = await post(sample.agent, `/brands/${sample.brand.id}/billing/orders`, { packageId, method }).expect(201);
  return body;
}
const stored = (id) => database.billingOrder.findUniqueOrThrow({ where: { id } });
const balance = async (brandId) => (await database.creditLedger.findFirst({ where: { accountId: brandId }, orderBy: { createdAt: 'desc' } }))?.balanceAfter ?? 0;
const allowance = async (brandId) => (await database.brandModelGrant.aggregate({ where: { brandId }, _sum: { microUsd: true } }))._sum.microUsd ?? 0;
const transaction = (ref, kind = 'payment') => database.billingTransaction.findFirst({ where: { providerRef: ref, kind } });

let nextId = Date.now();
const vietnam = (date) => new Date(date.getTime() + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
const transfer = (content, amount, extra = {}) => ({
  id: nextId += 1, gateway: 'Vietcombank', transactionDate: vietnam(new Date()), accountNumber: account, subAccount: null, code: null, content, transferType: 'in',
  description: '', transferAmount: amount, accumulated: 0, referenceCode: `FT${randomUUID().slice(0, 12)}`, ...extra,
});
function sendSepay(body, { secret = sepaySecret, at = Math.floor(Date.now() / 1000) } = {}) {
  const raw = JSON.stringify(body);
  return request(http()).post('/api/v1/webhooks/billing/sepay').set('Content-Type', 'application/json').set('X-SePay-Timestamp', String(at))
    .set('X-SePay-Signature', `sha256=${createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex')}`).send(raw);
}
function sendDodo(type, data, { key = dodoKey, at = Math.floor(Date.now() / 1000), time = new Date() } = {}) {
  const raw = JSON.stringify({ business_id: 'bus_1', type, timestamp: time.toISOString(), data });
  const id = `msg_${randomUUID()}`;
  return request(http()).post('/api/v1/webhooks/billing/dodo').set('Content-Type', 'application/json').set('webhook-id', id).set('webhook-timestamp', String(at))
    .set('webhook-signature', `v1,${createHmac('sha256', Buffer.from(key, 'base64')).update(`${id}.${at}.${raw}`).digest('base64')}`).send(raw);
}
const payment = (orderId, extra = {}) => ({
  payment_id: `pay_${randomUUID()}`, status: 'succeeded', total_amount: 500, tax: 0, currency: 'USD', created_at: new Date().toISOString(), metadata: { order_id: orderId },
  checkout_session_id: null, subscription_id: null, charge_type: null, service_periods: [], product_cart: [{ product_id: 'pdt_test', quantity: 1 }], ...extra,
});
const refund = (paymentId, amount, extra = {}) => ({ refund_id: `ref_${randomUUID()}`, payment_id: paymentId, amount, currency: 'USD', status: 'succeeded', created_at: new Date().toISOString(), ...extra });

describe('signatures, settings and codes', () => {
  test('a signature covers the exact body and only lasts five minutes', () => {
    const raw = Buffer.from('{"a": 1}');
    const at = 1_800_000_000;
    const signature = `sha256=${createHmac('sha256', 's').update(`${at}.{"a": 1}`).digest('hex')}`;
    expect(sepaySigned('s', { signature, timestamp: String(at) }, raw, at * 1000)).toBe(true);
    expect(sepaySigned('s', { signature, timestamp: String(at) }, Buffer.from('{"a":1}'), at * 1000)).toBe(false);
    expect(sepaySigned('s', { signature, timestamp: String(at) }, raw, (at + 301) * 1000)).toBe(false);
    expect(sepaySigned('s', { timestamp: String(at) }, raw, at * 1000)).toBe(false);
    const good = createHmac('sha256', Buffer.from(dodoKey, 'base64')).update(`m.${at}.{"a": 1}`).digest('base64');
    expect(dodoSigned(`whsec_${dodoKey}`, { id: 'm', signature: `v1,AAAA v1,${good}`, timestamp: String(at) }, raw, at * 1000)).toBe(true);
    expect(dodoSigned(`whsec_${dodoKey}`, { id: 'other', signature: `v1,${good}`, timestamp: String(at) }, raw, at * 1000)).toBe(false);
    expect(dodoSigned(`whsec_${dodoKey}`, { id: 'm', signature: `v1,${good}`, timestamp: String(at) }, raw, (at - 301) * 1000)).toBe(false);
  });

  test('a method with a missing key, or a test account in production, is closed', () => {
    const ready = (extra) => billingMethods({ ...settings, ...extra }).filter((row) => row.ready).map((row) => row.id);
    expect(ready({})).toEqual(['sepay', 'dodo']);
    expect(ready({ SEPAY_WEBHOOK_SECRET: undefined })).toEqual(['dodo']);
    expect(ready({ NODE_ENV: 'production' })).toEqual(['sepay']);
    expect(ready({ NODE_ENV: 'production', DODO_PAYMENTS_ENVIRONMENT: 'live_mode', SEPAY_SANDBOX: true })).toEqual(['dodo']);
    expect(simulatedTopUp({ ...settings, FEATURE_SIMULATED_TOPUP: true, NODE_ENV: 'production' })).toBe(false);
  });

  test('order codes survive what banks do to the content', () => {
    expect(orderCodes(['MBVCB.123.bflabcd2345.CT tu 0123'])).toEqual(['BFLABCD2345']);
    expect(orderCodes(['chuyen tien BFLAB CD2345 GD 99'])).toEqual(['BFLABCD2345']);
    expect(orderCodes(['BFLABCD2345', 'BFLABCD2345 FT01'])).toEqual(['BFLABCD2345']);
    expect(orderCodes(['tien nha'])).toEqual([]);
  });
});

describe('packages and orders', () => {
  test('the public list shows only what is on sale and nothing internal', async () => {
    const shown = await pack();
    await pack({ name: 'Ẩn', active: false });
    const { body } = await request(http()).get('/api/v1/billing/packages').expect(200);
    expect(body.trialCredits).toBe(settings.TRIAL_CREDITS);
    expect(body.creditsPerPost).toBeGreaterThan(0);
    expect(body.data).toEqual([{ id: shown.id, name: 'Gói thử', description: '', highlights: [], recommended: false, interval: 'once', credits: 100, priceVnd: 100_000, priceUsdCents: 500 }]);
  });

  test('admin edits packages, others cannot, and an unpriced package cannot go on sale', async () => {
    const admin = await signIn('admin');
    const finance = await signIn('finance');
    const input = { name: 'Gói mới', description: '', interval: 'once', credits: 10, modelMicroUsd: 1_000_000, priceVnd: null, priceUsdCents: null, dodoProductId: null, active: true, sortOrder: 0 };
    await post(admin.agent, '/admin/billing/packages', input).expect(400);
    await post(admin.agent, '/admin/billing/packages', { ...input, priceUsdCents: 500 }).expect(400);
    await post(admin.agent, '/admin/billing/packages', { ...input, priceVnd: 5000, modelMicroUsd: 0 }).expect(400);
    const { body } = await post(admin.agent, '/admin/billing/packages', { ...input, priceVnd: 5000 }).expect(201);
    await post(finance.agent, '/admin/billing/packages', { ...input, priceVnd: 5000 }).expect(403);
    await finance.agent.get('/api/v1/admin/billing/packages').expect(200);
    await (await shop()).agent.get('/api/v1/admin/billing/packages').expect(403);
    await admin.agent.put(`/api/v1/admin/billing/packages/${body.id}`).set('Origin', config.WEB_ORIGIN).send({ ...input, priceVnd: 9000, active: false }).expect(200);
    expect(await database.auditEvent.count({ where: { entity: 'billing_package', entityId: body.id } })).toBe(2);
    const setupView = await finance.agent.get('/api/v1/admin/billing/setup').expect(200);
    expect(setupView.body.methods[0].webhookUrl).toBe(`${config.WEB_ORIGIN}/api/v1/webhooks/billing/sepay`);
    expect(JSON.stringify(setupView.body)).not.toContain(sepaySecret);
  });

  test('only one package is recommended, and its lines are kept', async () => {
    const admin = await signIn('admin');
    const input = { name: 'Plus', description: '', highlights: ['Dòng một', 'Dòng hai'], recommended: true, interval: 'month', credits: 10, modelMicroUsd: 1_000_000, priceVnd: 5000, priceUsdCents: null, dodoProductId: null, active: true, sortOrder: 0 };
    const first = (await post(admin.agent, '/admin/billing/packages', input).expect(201)).body;
    const second = (await post(admin.agent, '/admin/billing/packages', { ...input, name: 'Pro' }).expect(201)).body;
    const { data } = (await admin.agent.get('/api/v1/admin/billing/packages').expect(200)).body;
    expect(data.filter((row) => row.recommended).map((row) => row.id)).toEqual([second.id]);
    expect(data.find((row) => row.id === first.id).highlights).toEqual(input.highlights);
    await post(admin.agent, '/admin/billing/packages', { ...input, highlights: Array(9).fill('Dài') }).expect(400);
  });

  test('the plan running now: none, then a month paid by transfer, then none once it ends; a card plan until it stops', async () => {
    const sample = await shop();
    const row = await pack({ interval: 'month', name: 'Plus' });
    const seen = async () => (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/billing/options`).expect(200)).body;
    expect(await seen()).toMatchObject({ current: null, onTrial: false });
    await database.auditEvent.create({ data: { entity: 'brand', entityId: sample.brand.id, to: 'trial_granted', actorId: sample.user.id } });
    expect(await seen()).toMatchObject({ onTrial: true });
    const made = await order(sample, row.id);
    expect((await seen()).current).toBeNull();
    await sendSepay(transfer(made.code, 100_000)).expect(200);
    expect(await seen()).toMatchObject({ onTrial: false, current: { packageId: row.id, packageName: 'Plus', method: 'sepay', renews: false } });
    await database.billingOrder.update({ where: { id: made.id }, data: { paidAt: new Date(Date.now() - 32 * 86_400_000) } });
    expect((await seen()).current).toBeNull();

    const card = await order(sample, row.id, 'dodo');
    const plan = await database.billingSubscription.create({ data: { brandId: sample.brand.id, orderId: card.id, provider: 'dodo', providerRef: `sub_${randomUUID()}`, status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000), syncedAt: new Date() } });
    expect((await seen()).current).toMatchObject({ packageId: row.id, method: 'dodo', renews: true });
    await database.billingSubscription.update({ where: { id: plan.id }, data: { status: 'cancelled' } });
    expect((await seen()).current).toBeNull();
    expect(monthAfter(new Date('2027-01-31T05:00:00Z')).toISOString()).toBe('2027-02-28T05:00:00.000Z');
  });

  test('the price is the server\'s, fixed when the order is made, and a second press gives the same order', async () => {
    const sample = await shop();
    const row = await pack();
    await post(sample.agent, `/brands/${sample.brand.id}/billing/orders`, { packageId: row.id, method: 'sepay', amount: 1 }).expect(400);
    const [first, second] = await Promise.all([order(sample, row.id), order(sample, row.id)]);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({ status: 'pending', amount: 100_000, currency: 'VND', transfer: { accountNumber: account, content: first.code, amount: 100_000 } });
    await database.billingPackage.update({ where: { id: row.id }, data: { priceVnd: 200_000, credits: 5 } });
    await sendSepay(transfer(first.code, 100_000)).expect(200, { success: true });
    expect(await balance(sample.brand.id)).toBe(100);
    expect((await order(sample, row.id)).amount).toBe(200_000);
  });

  test('another brand can neither see, pay attention to, nor cancel an order', async () => {
    const mine = await shop();
    const other = await shop();
    const made = await order(mine, (await pack()).id);
    for (const path of ['', '/qr']) await other.agent.get(`/api/v1/brands/${other.brand.id}/billing/orders/${made.id}${path}`).expect(404);
    await other.agent.get(`/api/v1/brands/${mine.brand.id}/billing/orders/${made.id}`).expect(404);
    await post(other.agent, `/brands/${other.brand.id}/billing/orders/${made.id}/cancel`).expect(404);
    await post(other.agent, `/brands/${other.brand.id}/billing/orders/${made.id}/check`).expect(404);
    await post(other.agent, `/brands/${mine.brand.id}/billing/orders`, { packageId: made.id, method: 'sepay' }).expect(404);
    // Whoever sends the money, it goes to the brand the order belongs to.
    await sendSepay(transfer(`${other.brand.name} ${made.code}`, 100_000)).expect(200);
    expect([await balance(mine.brand.id), await balance(other.brand.id)]).toEqual([100, 0]);
  });
});

describe('SePay', () => {
  test('a wrong or old signature credits nothing', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    const body = transfer(made.code, 100_000);
    await sendSepay(body, { secret: 'khac' }).expect(401);
    await sendSepay(body, { at: Math.floor(Date.now() / 1000) - 600 }).expect(401);
    await request(http()).post('/api/v1/webhooks/billing/sepay').send(body).expect(401);
    expect(await balance(sample.brand.id)).toBe(0);
    expect(await transaction(String(body.id))).toBeNull();
  });

  test('the same notice many times, some at once, credits once', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    const body = transfer(made.code, 100_000);
    const answers = await Promise.all(Array.from({ length: 6 }, () => sendSepay(body)));
    expect(answers.map((answer) => answer.status)).toEqual(Array(6).fill(200));
    await sendSepay(body).expect(200);
    expect([await balance(sample.brand.id), await allowance(sample.brand.id)]).toEqual([100, 2_000_000]);
    expect(await database.creditLedger.count({ where: { accountId: sample.brand.id } })).toBe(1);
    expect((await stored(made.id)).status).toBe('paid');
  });

  test('two different transfers for one order at once: one is credited, the other waits for staff', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    await Promise.all([sendSepay(transfer(made.code, 100_000)).expect(200), sendSepay(transfer(made.code, 100_000)).expect(200)]);
    expect(await balance(sample.brand.id)).toBe(100);
    expect(await database.billingTransaction.findMany({ where: { orderId: made.id }, orderBy: { status: 'asc' }, select: { status: true, problem: true } }))
      .toEqual([{ status: 'applied', problem: null }, { status: 'review', problem: 'duplicate' }]);
  });

  test('the webhook and the API reporting one transfer count once, in either order', async () => {
    for (const apiFirst of [true, false]) {
      const sample = await shop();
      const made = await order(sample, (await pack()).id);
      const body = transfer(made.code, 100_000);
      const viaApi = async () => {
        settings.SEPAY_API_TOKEN = 'x';
        sepay.incoming = async () => [{ ref: randomUUID(), source: 'api', bankRef: body.referenceCode, accounts: [account], amount: 100_000, occurredAt: new Date(`${body.transactionDate.replace(' ', 'T')}+07:00`), content: body.content, texts: [body.content] }];
        await app.get(BillingOrders).sweep();
        sepay.incoming = async () => [];
      };
      if (apiFirst) await viaApi();
      await sendSepay(body).expect(200);
      if (!apiFirst) await viaApi();
      expect(await balance(sample.brand.id)).toBe(100);
      expect(await database.billingTransaction.count({ where: { orderId: made.id } })).toBe(1);
    }
  });

  test.each([
    ['overpaid', 150_000, {}], ['late', 100_000, { transactionDate: () => vietnam(new Date(Date.now() + 25 * 3_600_000)) }], ['wrong_account', 100_000, { accountNumber: '999' }],
  ])('%s money waits for staff', async (problem, amount, extra) => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    const body = transfer(made.code, amount, Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, typeof value === 'function' ? value() : value])));
    await sendSepay(body).expect(200);
    expect(await transaction(String(body.id))).toMatchObject({ status: 'review', problem, credits: 0 });
    expect((await stored(made.id)).status).toBe('review');
    expect(await balance(sample.brand.id)).toBe(0);
  });

  test('a notice that comes late about money sent in time is credited', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    const sent = new Date();
    await database.billingOrder.update({ where: { id: made.id }, data: { expiresAt: new Date(Date.now() - 60_000), status: 'expired' } });
    await sendSepay(transfer(made.code, 100_000, { transactionDate: vietnam(new Date(sent.getTime() - 120_000)) })).expect(200);
    expect(await balance(sample.brand.id)).toBe(100);
  });

  test('too little money waits, and the rest completes the order', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id);
    await sendSepay(transfer(made.code, 40_000)).expect(200);
    expect(await balance(sample.brand.id)).toBe(0);
    const { body } = await sample.agent.get(`/api/v1/brands/${sample.brand.id}/billing/orders/${made.id}`).expect(200);
    expect(body).toMatchObject({ status: 'review', received: 40_000, transfer: { amount: 60_000 } });
    await sendSepay(transfer(made.code, 60_000)).expect(200);
    expect(await balance(sample.brand.id)).toBe(100);
    expect(await database.billingTransaction.count({ where: { orderId: made.id, status: 'review' } })).toBe(0);
  });

  test('no code or an unknown one waits; outgoing money and other accounts are none of our business', async () => {
    const none = transfer('tien com trua', 50_000);
    const unknown = transfer('BFLZZZZZZZZ', 50_000);
    const out = transfer('BFLZZZZZZZZ', 50_000, { transferType: 'out' });
    const elsewhere = transfer('luong', 50_000, { accountNumber: '999' });
    for (const body of [none, unknown, out, elsewhere]) await sendSepay(body).expect(200);
    expect((await transaction(String(none.id))).problem).toBe('no_code');
    expect((await transaction(String(unknown.id))).problem).toBe('unknown_order');
    expect([await transaction(String(out.id)), await transaction(String(elsewhere.id))]).toEqual([null, null]);
  });

  test('paying opens a chat whose model allowance ran out', async () => {
    const sample = await shop();
    const locked = async () => (await app.get(ChatBudget).access(sample.brand.id)).spentOut;
    await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: sample.brand.id, microUsd: 1000 } });
    await database.aiCall.create({ data: { brandId: sample.brand.id, task: 'chat_reply', provider: 'anthropic', model: 'fake', status: 'ok', costMicroUsd: 1500, paidBy: 'system' } });
    expect(await locked()).toBe(true);
    const made = await order(sample, (await pack()).id);
    expect(await locked()).toBe(true);
    await sendSepay(transfer(made.code, 100_000)).expect(200);
    expect(await locked()).toBe(false);
  });

  test('paying lets a post waiting for credit go on and settles its card', async () => {
    const sample = await shop();
    const dish = await database.menuItem.create({ data: { brandId: sample.brand.id, name: 'Phở', priceVnd: 40_000 } });
    const item = await database.contentIdea.create({ data: { brandId: sample.brand.id, menuItemId: dish.id, personaName: 'Lan', materialKey: 'x', topic: 'Bài một', keyMessage: 'Nước dùng ninh kỹ.', scheduledAt: new Date(), credits: 10 } });
    const run = await database.jobRun.create({ data: { brandId: sample.brand.id, ideaId: item.id, kind: 'script_write', state: 'waiting_credit', promptVersion: 'test', playbookVersion: 'test' } });
    const card = await database.actionCard.create({ data: { brandId: sample.brand.id, kind: 'budget_raise', payload: { title: 'Cần thêm credit', body: { need: 10, have: 0 } }, expiresAt: new Date(Date.now() + 3_600_000) } });
    const refused = await sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'primary', data: { credits: 100 } });
    expect([refused.status, refused.body.error?.code]).toEqual([402, 'PAYMENT_REQUIRED']);
    const made = await order(sample, (await pack()).id);
    await sendSepay(transfer(made.code, 100_000)).expect(200);
    expect((await database.jobRun.findUnique({ where: { id: run.id } })).state).toBe('queued');
    expect(await database.actionCard.findUnique({ where: { id: card.id } })).toMatchObject({ state: 'confirmed', result: { action: 'primary', data: { credits: 100, orderCode: made.code } } });
    await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200);
  });
});

describe('staff', () => {
  test('applying a transfer credits it once and is audited; dismissing reopens the order', async () => {
    const sample = await shop();
    const finance = await signIn('finance');
    const row = await pack();
    const made = await order(sample, row.id);
    const body = transfer('khach quen ghi ma', 100_000);
    await sendSepay(body).expect(200);
    const { id } = await transaction(String(body.id));
    const path = `/admin/billing/transactions/${id}/resolve`;
    await post(sample.agent, path, { action: 'dismiss', reason: 'thử xem sao' }).expect(403);
    await post(finance.agent, path, { action: 'apply', orderCode: 'BFLZZZZZZZZ', reason: 'Khách gửi ảnh' }).expect(404);
    const apply = () => post(finance.agent, path, { action: 'apply', orderCode: made.code.toLowerCase(), reason: 'Khách gửi ảnh chuyển khoản' });
    expect((await Promise.all([apply(), apply()])).map((answer) => answer.status).sort()).toEqual([204, 409]);
    expect(await balance(sample.brand.id)).toBe(100);
    expect(await database.auditEvent.count({ where: { entity: 'billing_transaction', entityId: id, to: 'applied', actorId: finance.user.id } })).toBe(1);

    const second = await order(sample, row.id);
    const over = transfer(second.code, 120_000);
    await sendSepay(over).expect(200);
    await post(finance.agent, `/admin/billing/transactions/${(await transaction(String(over.id))).id}/resolve`, { action: 'dismiss', reason: 'Đã chuyển trả khách' }).expect(204);
    expect((await stored(second.id)).status).toBe('pending');
    expect(await balance(sample.brand.id)).toBe(100);
    for (const list of ['orders', 'transactions?status=applied', 'transactions?status=dismissed']) await finance.agent.get(`/api/v1/admin/billing/${list}`).expect(200);
  });

  test('credit by hand: admin only, with a reason, once per form', async () => {
    const sample = await shop();
    const admin = await signIn('admin');
    const finance = await signIn('finance');
    const input = { requestId: randomUUID(), brandId: sample.brand.id, credits: 30, reason: 'Bù sự cố hôm qua' };
    await post(finance.agent, '/admin/billing/credits', input).expect(403);
    await post(admin.agent, '/admin/billing/credits', { ...input, reason: '' }).expect(400);
    const answers = await Promise.all([post(admin.agent, '/admin/billing/credits', input), post(admin.agent, '/admin/billing/credits', input)]);
    expect(answers.map((answer) => [answer.status, answer.body.balance])).toEqual([[200, 30], [200, 30]]);
    expect(await balance(sample.brand.id)).toBe(30);
    expect(await database.auditEvent.findFirst({ where: { entity: 'credit', entityId: input.requestId } })).toMatchObject({ reason: input.reason, actorId: admin.user.id });
  });
});

describe('Dodo', () => {
  test('returning from their page credits nothing; the signed notice does, once', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    expect(made).toMatchObject({ status: 'pending', amount: 500, currency: 'USD', checkoutUrl: 'https://test.checkout.dodopayments.com/session', transfer: null });
    const { body } = await post(sample.agent, `/brands/${sample.brand.id}/billing/orders/${made.id}/check`).expect(200);
    expect([body.status, await balance(sample.brand.id)]).toEqual(['pending', 0]);
    const paid = payment(made.id, { total_amount: 550, tax: 50 });
    await sendDodo('payment.succeeded', paid, { key: Buffer.from('khac').toString('base64') }).expect(401);
    await sendDodo('payment.succeeded', paid, { at: Math.floor(Date.now() / 1000) - 600 }).expect(401);
    await Promise.all(Array.from({ length: 4 }, () => sendDodo('payment.succeeded', paid).expect(200)));
    expect([await balance(sample.brand.id), await allowance(sample.brand.id)]).toEqual([100, 2_000_000]);
  });

  test('asking Dodo finds a payment whose notice was lost', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    const paid = payment(made.id);
    dodo.checkoutPayment = jest.fn(async () => dodoPaymentSchema.parse(paid));
    const { body } = await post(sample.agent, `/brands/${sample.brand.id}/billing/orders/${made.id}/check`).expect(200);
    expect(body.status).toBe('paid');
    await sendDodo('payment.succeeded', paid).expect(200);
    expect(await balance(sample.brand.id)).toBe(100);
  });

  test.each([['wrong_amount', { total_amount: 400 }], ['wrong_currency', { currency: 'EUR' }], ['wrong_product', { product_cart: [{ product_id: 'pdt_other' }] }]])('%s waits for staff', async (problem, extra) => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    const paid = payment(made.id, extra);
    await sendDodo('payment.succeeded', paid).expect(200);
    expect(await transaction(paid.payment_id)).toMatchObject({ status: 'review', problem });
    expect(await balance(sample.brand.id)).toBe(0);
  });

  test('refunds take credit back in proportion, never below zero, and each counts once', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    const paid = payment(made.id);
    await sendDodo('payment.succeeded', paid).expect(200);
    const part = refund(paid.payment_id, 100);
    await Promise.all([sendDodo('refund.succeeded', part).expect(200), sendDodo('refund.succeeded', part).expect(200)]);
    expect([await balance(sample.brand.id), await allowance(sample.brand.id), (await stored(made.id)).status]).toEqual([80, 1_600_000, 'paid']);
    await database.creditLedger.create({ data: { accountId: sample.brand.id, type: 'charge', credits: -70, balanceAfter: 10, createdAt: new Date(Date.now() + 50) } });
    const rest = refund(paid.payment_id, null);
    await sendDodo('refund.succeeded', rest).expect(200);
    expect([await balance(sample.brand.id), await allowance(sample.brand.id), (await stored(made.id)).status]).toEqual([0, 1, 'refunded']);
    expect(await transaction(rest.refund_id, 'refund')).toMatchObject({ status: 'review', problem: 'credits_spent', credits: -10 });
    // The chargeback of money already returned takes nothing more.
    await sendDodo('dispute.lost', { dispute_id: `dp_${randomUUID()}`, payment_id: paid.payment_id, amount: '500', currency: 'USD', created_at: new Date().toISOString() }).expect(200);
    expect(await balance(sample.brand.id)).toBe(0);
  });

  test('a refund that arrives before its payment is applied when the payment comes', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    const paid = payment(made.id);
    await sendDodo('refund.succeeded', refund(paid.payment_id, 500)).expect(200);
    await sendDodo('payment.succeeded', paid).expect(200);
    expect([await balance(sample.brand.id), await allowance(sample.brand.id), (await stored(made.id)).status]).toEqual([0, 1, 'refunded']);
  });

  test('a dispute waits, and losing it takes the credit back', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack()).id, 'dodo');
    const paid = payment(made.id);
    await sendDodo('payment.succeeded', paid).expect(200);
    const dispute = { dispute_id: `dp_${randomUUID()}`, payment_id: paid.payment_id, amount: '500', currency: 'USD', created_at: new Date().toISOString() };
    await sendDodo('dispute.opened', dispute).expect(200);
    expect(await balance(sample.brand.id)).toBe(100);
    await sendDodo('dispute.lost', dispute).expect(200);
    await sendDodo('dispute.opened', dispute).expect(200);
    expect(await balance(sample.brand.id)).toBe(0);
    expect(await transaction(dispute.dispute_id, 'dispute')).toMatchObject({ status: 'applied', credits: -100 });
  });

  test('a monthly plan: renewals out of order, a failed charge, and stopping it', async () => {
    const sample = await shop();
    const row = await pack({ interval: 'month' });
    const made = await order(sample, row.id, 'dodo');
    const ref = `sub_${randomUUID()}`;
    const periods = [{ subscription_id: ref, starts_at: new Date().toISOString(), ends_at: new Date().toISOString() }];
    const renewal = payment(made.id, { subscription_id: ref, charge_type: 'renewal', service_periods: periods });
    const first = payment(made.id, { subscription_id: ref, charge_type: 'new', service_periods: periods });
    await sendDodo('payment.succeeded', renewal).expect(200);
    await sendDodo('payment.succeeded', first).expect(200);
    await sendDodo('payment.succeeded', renewal).expect(200);
    expect([await balance(sample.brand.id), (await stored(made.id)).status]).toEqual([200, 'paid']);

    const plan = (status, extra = {}) => ({ subscription_id: ref, status, next_billing_date: '2027-01-24T00:00:00Z', cancel_at_next_billing_date: false, metadata: { order_id: made.id }, ...extra });
    const time = (offset) => ({ time: new Date(Date.now() + offset) });
    await sendDodo('subscription.on_hold', plan('on_hold'), time(2000)).expect(200);
    await sendDodo('subscription.active', plan('active'), time(1000)).expect(200);
    await sendDodo('subscription.on_hold', plan('on_hold'), time(3000)).expect(200);
    const seen = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/billing/orders`).expect(200)).body.subscriptions;
    expect(seen).toMatchObject([{ status: 'on_hold', credits: 100 }]);
    expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, text: { contains: 'chưa thu được tiền' } } })).toBe(1);
    expect((await post(sample.agent, `/brands/${sample.brand.id}/billing/subscriptions/${seen[0].id}/card`).expect(200)).body.url).toMatch(/^https:/);
    await post(sample.agent, `/brands/${sample.brand.id}/billing/orders`, { packageId: row.id, method: 'dodo' }).expect(409);

    settings.DODO_PAYMENTS_ENVIRONMENT = 'test_mode';
    dodo.setRenewal = jest.fn(async (_id, renew) => ({ subscription_id: ref, status: 'active', next_billing_date: new Date('2027-01-24'), cancel_at_next_billing_date: !renew, metadata: made.id }));
    await database.billingSubscription.updateMany({ where: { providerRef: ref }, data: { syncedAt: new Date(0) } });
    const other = await shop();
    await post(other.agent, `/brands/${other.brand.id}/billing/subscriptions/${seen[0].id}/renewal`, { renew: false }).expect(404);
    expect((await post(sample.agent, `/brands/${sample.brand.id}/billing/subscriptions/${seen[0].id}/renewal`, { renew: false }).expect(200)).body).toMatchObject({ cancelAtPeriodEnd: true });
    // Only the returned renewal goes: the plan's own order stays paid.
    await sendDodo('refund.succeeded', refund(renewal.payment_id, 500)).expect(200);
    expect([await balance(sample.brand.id), (await stored(made.id)).status]).toEqual([100, 'paid']);
  });

  test('a renewal whose notice was lost is found by asking Dodo', async () => {
    const sample = await shop();
    const made = await order(sample, (await pack({ interval: 'month' })).id, 'dodo');
    const ref = `sub_${randomUUID()}`;
    await sendDodo('payment.succeeded', payment(made.id, { subscription_id: ref, charge_type: 'new' })).expect(200);
    const old = new Date(Date.now() - 3 * 3_600_000);
    await database.billingSubscription.updateMany({ where: { providerRef: ref }, data: { status: 'active', currentPeriodEnd: old } });
    await database.$executeRaw`UPDATE billing_subscriptions SET updated_at = ${old} WHERE provider_ref = ${ref}`;
    const missed = { ...payment(made.id, { subscription_id: ref, charge_type: 'renewal', service_periods: [{ subscription_id: ref }] }), created_at: new Date(), metadata: made.id };
    dodo.subscriptionPayments = jest.fn(async (id) => (id === ref ? [missed] : []));
    dodo.subscription = jest.fn(async (id) => ({ subscription_id: id, status: 'active', next_billing_date: new Date(Date.now() + 86_400_000), cancel_at_next_billing_date: false, metadata: null }));
    await app.get(BillingOrders).sweep();
    await app.get(BillingOrders).sweep();
    expect(await balance(sample.brand.id)).toBe(200);
  });

  test('when their page cannot be opened, the order is closed and the customer told', async () => {
    const sample = await shop();
    const row = await pack();
    dodo.createCheckout = jest.fn(async () => { throw new Error('down'); });
    await post(sample.agent, `/brands/${sample.brand.id}/billing/orders`, { packageId: row.id, method: 'dodo' }).expect(500);
    expect(await database.billingOrder.findMany({ where: { brandId: sample.brand.id }, select: { status: true } })).toEqual([{ status: 'cancelled' }]);
  });

  test('a signed notice in an unknown shape is refused so Dodo sends it again; an unknown kind is let go', async () => {
    await sendDodo('payment.succeeded', { payment_id: 'pay_x' }).expect(422);
    await sendDodo('license_key.created', {}).expect(200);
  });
});
