require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { modelAllowance, remainingModelAllowance } = require('../dist/modules/knowledge/model-allowance');
const { LinkReader } = require('../dist/modules/knowledge/link-reader');
const { ProfileExtractor } = require('../dist/modules/knowledge/profile-extractor');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { LinkProfileService } = require('../dist/modules/assistant/link-profile');
const { capReply } = require('../dist/modules/owner-chat/chat-agent');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let live;
let database;
const converse = jest.fn();

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  live = { ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, TRIAL_MODEL_MICRO_USD: 3_000_000, TRIAL_CREDITS: 100 };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue(live)
    .overrideProvider(CHAT_MODEL).useValue({ readyFor: () => true, converse })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});
afterEach(() => {
  jest.restoreAllMocks();
  converse.mockReset();
  Object.assign(live, { TRIAL_MODEL_MICRO_USD: 3_000_000, TRIAL_CREDITS: 100 });
});
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.brand_extract', 'assistant.video_workflow') AND state = 'created'`;
  await app?.close();
});

const newAgent = () => request.agent(app.getHttpAdapter().getInstance());
const post = (agent, path, body, key) => {
  const call = agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN);
  return (key ? call.set('Idempotency-Key', key) : call).send(body);
};
async function signUp() {
  const agent = newAgent();
  const identifier = `${randomUUID()}@trial.test`;
  await post(agent, '/auth/otp/request', { identifier }).expect(200);
  const { signupToken } = (await post(agent, '/auth/otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(200)).body;
  const { user } = (await post(agent, '/auth/signup', { signupToken, name: 'Chị Hoa', role: 'brand_owner', brandName: 'Tiệm Hoa', channelType: 'business', industry: 'beauty' }).expect(201)).body;
  const { brandId } = await database.brandMember.findFirstOrThrow({ where: { userId: user.id } });
  return { agent, user, brandId };
}
async function signIn(role) {
  const agent = newAgent();
  const email = `${randomUUID()}@trial.test`;
  const user = await database.user.create({ data: { name: 'Nhân viên', email, role } });
  await post(agent, '/auth/otp/request', { identifier: email }).expect(200);
  await post(agent, '/auth/otp/verify', { identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { agent, user };
}
const route = (brandId, userId, task) => database.aiRoute.create({ data: { task, scopeKey: brandId, brandId, provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low', updatedById: userId } });
const spend = (brandId, costMicroUsd, task = 'chat_reply') => database.aiCall.create({ data: { brandId, task, model: 'test', provider: 'anthropic', status: 'ok', costMicroUsd } });
const thread = async (sample) => (await sample.agent.get(`/api/v1/brands/${sample.brandId}/chat`).expect(200)).body;
const given = async (brandId) => ({
  grants: (await database.brandModelGrant.findMany({ where: { brandId } })).map((row) => row.microUsd),
  credits: (await database.creditLedger.findMany({ where: { accountId: brandId } })).map((row) => [row.type, row.credits, row.balanceAfter]),
  audits: await database.auditEvent.count({ where: { entity: 'brand', entityId: brandId, to: 'trial_granted' } }),
});
const trial = { grants: [3_000_000], credits: [['topup', 100, 100]], audits: 1 };
const nothing = { grants: [], credits: [], audits: 0 };

test('a new account can chat right after signing up, and its next brand gets no second trial', async () => {
  const sample = await signUp();
  expect(await given(sample.brandId)).toEqual(trial);
  await route(sample.brandId, sample.user.id, 'chat_reply');
  expect(await thread(sample)).toMatchObject({ planExhausted: false, planLow: false, balance: 100, creditFree: 100 });
  const { id } = (await post(sample.agent, '/me/brands', { name: 'Tiệm thứ hai' }).expect(201)).body;
  expect(await given(id)).toEqual(nothing);
});

test('two first brands asked for at once share one trial', async () => {
  const staff = await signIn('ops');
  const made = await Promise.all(['Một', 'Hai', 'Ba'].map((name) => post(staff.agent, '/me/brands', { name }).expect(201)));
  const all = await Promise.all(made.map((row) => given(row.body.id)));
  expect(all.filter((row) => row.audits)).toEqual([trial]);
  expect(all.filter((row) => !row.audits)).toEqual([nothing, nothing]);
});

test('someone who only helps on another brand still gets the trial for their own; an owner from before does not', async () => {
  const owner = await signUp();
  const helper = await signIn('ops');
  await database.brandMember.create({ data: { brandId: owner.brandId, userId: helper.user.id, role: 'brand_member' } });
  const own = (await post(helper.agent, '/me/brands', { name: 'Của riêng' }).expect(201)).body;
  expect(await given(own.id)).toEqual(trial);

  const old = await signIn('brand_owner');
  const before = await database.brand.create({ data: { name: 'Quán cũ', industry: 'fnb', members: { create: { userId: old.user.id, role: 'brand_owner' } } } });
  const { id } = (await post(old.agent, '/me/brands', { name: 'Quán mới' }).expect(201)).body;
  expect([await given(before.id), await given(id)]).toEqual([nothing, nothing]);
});

test('0 in the configuration turns off either part, or both', async () => {
  live.TRIAL_CREDITS = 0;
  expect(await given((await signUp()).brandId)).toEqual({ ...trial, credits: [] });
  live.TRIAL_MODEL_MICRO_USD = 0;
  expect(await given((await signUp()).brandId)).toEqual(nothing);
});

test('reading links and answers is paid from the plan; near the end the chat says so, at the end it points to the credit page', async () => {
  const sample = await signUp();
  await route(sample.brandId, sample.user.id, 'chat_reply');
  await spend(sample.brandId, 1_400_000, 'brand_extract');
  await spend(sample.brandId, 1_000_000, 'profile_extract');
  expect(await modelAllowance(database, sample.brandId)).toEqual({ granted: 3_000_000, left: 600_000, low: false });
  await spend(sample.brandId, 1);
  expect(await thread(sample)).toMatchObject({ planExhausted: false, planLow: true });
  await spend(sample.brandId, 599_999);
  expect(await thread(sample)).toMatchObject({ planExhausted: true, planLow: false });

  const reply = await post(sample.agent, `/brands/${sample.brandId}/chat`, { text: 'Chào đội' }).expect(200);
  expect(reply.text).toContain(capReply);
  expect(converse).not.toHaveBeenCalled();
  expect((await thread(sample)).messages.at(-1)).toMatchObject({ text: capReply, action: { type: 'open_billing' } });
  expect(capReply).not.toMatch(/mô hình|token|\bAI\b/i);
});

test('links sent when the plan is spent: what the page publishes is still read, the owner is told, and the card is not left reading', async () => {
  const sample = await signUp();
  await spend(sample.brandId, 3_000_000);
  for (const task of ['brand_extract', 'profile_extract']) await route(sample.brandId, sample.user.id, task);
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  const complete = jest.spyOn(client, 'complete');
  const reader = app.get(LinkReader);
  const { allow } = reader;
  const pages = {
    '/bare': `<title>Tiệm Hoa</title><p>${'Hoa tươi mỗi ngày. '.repeat(10)}</p>`,
    '/shop': `<title>Tiệm Hoa</title><meta name="description" content="Tiệm hoa tươi nhập mỗi sáng."><p>${'Hoa tươi mỗi ngày. '.repeat(10)}</p>`,
  };
  const server = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pages[req.url]));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  reader.allow = () => true;
  const read = async (path) => {
    await post(sample.agent, `/brands/${sample.brandId}/profile/links`, { links: [`http://127.0.0.1:${server.address().port}${path}`] }).expect(201);
    const card = await database.actionCard.findFirstOrThrow({ where: { brandId: sample.brandId, kind: 'link_input' }, orderBy: { createdAt: 'desc' } });
    expect(card.payload.body.reading).toBe(true);
    await app.get(LinkProfileService).run(card.id);
    expect((await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).payload.body.reading).toBe(false);
    return (await thread(sample)).messages.at(-1);
  };
  try {
    const bare = await read('/bare');
    expect(bare.text).toMatch(/^Phần dùng của gói đã hết nên đội chưa đọc kỹ được link này\..*Chi phí/);
    expect(bare.text).not.toContain('không thấy điều gì mới');
    const shop = await read('/shop');
    expect(shop.card.kind).toBe('link_review');
    expect(shop.text).toContain('mới đọc được vài thông tin cơ bản');
  } finally {
    reader.allow = allow;
    server.close();
  }
  expect(await app.get(ProfileExtractor).find(sample.brandId, { question: 'Khách là ai?', answer: 'Khách của tiệm là dân văn phòng quanh quận 1, hay mua thứ Sáu.' }, ['usp.usp'], async () => ({ prompts: {} }))).toEqual([]);
  // Refused before the provider is reached: nothing is logged as a call.
  expect(complete.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(await database.aiCall.count({ where: { brandId: sample.brandId, task: { in: ['brand_extract', 'profile_extract'] } } })).toBe(0);
});

test('only an admin gives more, with a reason, once per key, on the record', async () => {
  const sample = await signUp();
  const [admin, ops] = [await signIn('admin'), await signIn('ops')];
  const path = `/admin/brands/${sample.brandId}`;
  const body = { microUsd: 2_000_000, credits: 50, reason: 'Khách dùng thử thêm' };
  const key = randomUUID();
  await post(sample.agent, `${path}/grants`, body, key).expect(403);
  await post(ops.agent, `${path}/grants`, body, key).expect(403);
  await sample.agent.get(`/api/v1${path}/allowance`).expect(403);
  for (const wrong of [{ ...body, reason: ' ' }, { ...body, microUsd: 0, credits: 0 }, { ...body, credits: -5 }]) await post(admin.agent, `${path}/grants`, wrong, key).expect(400);
  await post(admin.agent, `${path}/grants`, body).expect(400);
  await post(admin.agent, `/admin/brands/${randomUUID()}/grants`, body, key).expect(404);

  const done = await Promise.all([1, 2, 3].map(() => post(admin.agent, `${path}/grants`, body, key).expect(200)));
  expect(done.map((row) => row.body)).toEqual(Array(3).fill({ grantedMicroUsd: 5_000_000, leftMicroUsd: 5_000_000, credits: 150 }));
  await post(admin.agent, `${path}/grants`, { ...body, credits: 60 }, key).expect(409);
  expect((await ops.agent.get(`/api/v1${path}/allowance`).expect(200)).body.credits).toBe(150);
  const audits = await database.auditEvent.findMany({ where: { entityId: sample.brandId, actorId: admin.user.id }, orderBy: { at: 'asc' } });
  expect(audits.map((row) => [row.to, row.reason])).toEqual([['model_allowance_granted', '2000000 micro-USD · Khách dùng thử thêm'], ['credit_granted', '50 credit · Khách dùng thử thêm']]);
  // Low is measured against the latest grant: 10% of 5 USD left is still over a fifth of the last 2.
  await spend(sample.brandId, 4_500_000);
  expect(await modelAllowance(database, sample.brandId)).toMatchObject({ left: 500_000, low: false });
  expect(await remainingModelAllowance(database, sample.brandId)).toBe(500_000);
});

test('credit an admin gives restarts a post that waited for it and closes its top-up card', async () => {
  live.TRIAL_CREDITS = 0;
  const sample = await signUp();
  const admin = await signIn('admin');
  const item = await database.menuItem.create({ data: { brandId: sample.brandId, name: 'Bó hồng' } });
  const ideaRow = await database.contentIdea.create({ data: {
    brandId: sample.brandId, menuItemId: item.id, personaName: 'Chị Hoa', materialKey: 'hoa', topic: 'Bó hồng', keyMessage: 'Bó hồng gói trong ngày.', scheduledAt: new Date(), credits: 10,
  } });
  const run = await database.jobRun.create({ data: { brandId: sample.brandId, ideaId: ideaRow.id, kind: 'script_write', state: 'waiting_credit', promptVersion: 'test', playbookVersion: 'test' } });
  const card = await database.actionCard.create({ data: { brandId: sample.brandId, kind: 'budget_raise', payload: { title: 'Nạp credit', workflowRunId: run.id, body: { need: 10, have: 0 } }, expiresAt: new Date(Date.now() + 3_600_000) } });
  await post(admin.agent, `/admin/brands/${sample.brandId}/grants`, { microUsd: 0, credits: 20, reason: 'Bù credit' }, randomUUID()).expect(200);
  expect((await database.jobRun.findUniqueOrThrow({ where: { id: run.id } })).state).toBe('queued');
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).state).toBe('expired');
});
