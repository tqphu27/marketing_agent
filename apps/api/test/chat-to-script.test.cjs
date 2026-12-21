require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { setup } = require('../dist/setup');

jest.setTimeout(60_000);

let app;
let config;
let database;
const usage = { model: 'gpt-6.1-terra', inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 0, latencyMs: 1 };
const fakeChat = { readyFor: () => true, converse: async () => { throw new Error('Test này chưa đặt câu trả lời.'); } };

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false })
    .overrideProvider(CHAT_MODEL).useValue(fakeChat)
    // No model for the writing steps: they are written from the team's templates, which is what a brand without a model gets.
    .overrideProvider(MODEL_CLIENT).useValue({ readyFor: () => false, complete: async () => { throw new Error('Không gọi mô hình.'); } })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  await database.jobRun.updateMany({ where: { state: { in: ['queued', 'waiting_user'] } }, data: { state: 'cancelled_no_charge' } });
  await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state IN ('created', 'retry')`;
});
afterAll(async () => { await app?.close(); });

async function until(read, label) {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await delay(75);
  }
  throw new Error(`Không thấy ${label}.`);
}

async function shop(credits) {
  const email = `${randomUUID()}@chat-to-script.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  if (credits) await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits, balanceAfter: credits } });
  await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: brand.id, microUsd: 3_000_000 } });
  await database.aiRoute.create({ data: { task: 'chat_reply', scopeKey: brand.id, brandId: brand.id, provider: 'openai', model: 'gpt-6.1-terra', effort: 'low', updatedById: owner.id } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}
const post = (sample, path, body) => sample.agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send(body);
const card = (sample, kind) => until(() => database.actionCard.findFirst({ where: { brandId: sample.brand.id, kind, state: 'pending' } }), `thẻ ${kind}`);
const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh. Hôm ấy một khách ngồi gần bếp khen chiếc bánh còn nghi ngút khói.';

/** One message in the chat becomes a plan card, a question for a true story, then the script, caption and filming brief. */
async function throughToStory(sample) {
  const day = new Date(Date.now() + 2 * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const result = await req.tools.find((item) => item.name === 'tao_bai_moi').run({
      mon: 'bánh cuốn trứng', chu_de: 'Bánh cuốn tráng tại chỗ', y_chinh: 'Bánh cuốn tráng tại chỗ, khách gọi mới tráng', ngay: day, chi_nhanh: null, chuyen: null,
    });
    expect(result).toMatchObject({ da_nhan: true, mon: 'Bánh cuốn trứng' });
    return { text: 'Đội nhận rồi, sẽ gửi kế hoạch để bạn duyệt nhé.', usage, toolCalls: [] };
  });
  await post(sample, `/brands/${sample.brand.id}/chat`, { text: 'Làm cho chị 1 video bánh cuốn trứng, nhấn mạnh là tráng tại chỗ nhé.' }).expect(200);
  const plan = await card(sample, 'plan_review');
  expect(plan.payload.body).toMatchObject({ estimateCredits: 10 });
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id, type: 'charge' } })).toBe(0);
  await post(sample, `/cards/${plan.id}/act`, { action: 'primary' }).expect(200);
  const question = await card(sample, 'question');
  await post(sample, `/cards/${question.id}/act`, { action: 'primary', data: { answer: story } }).expect(200);
}

test('chat to plan to script: the owner approves the plan, tells a true story, and gets the script, caption and brief for one charge', async () => {
  const sample = await shop(100);
  await throughToStory(sample);
  const review = await card(sample, 'asset_review');
  const [content] = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`).expect(200)).body.data;
  expect(content).toMatchObject({ status: 'review', cardId: review.id, topic: 'Bánh cuốn tráng tại chỗ' });
  expect(content.script.beats.map((beat) => beat.section)).toEqual(['hook', 'story', 'visit']);
  expect(content.script.beats[1].line).toContain('Mẹ chỉ mình đợi khách gọi mới tráng bánh');
  expect(content.caption).toContain('35.000 đồng');
  expect(content.caption).toContain('12 Hàng Gà');
  expect(content.editSpec.shots).toHaveLength(3);
  expect(content.editSpec.shots.map((shot) => shot.voice)).toEqual(content.script.beats.map((beat) => beat.line));
  expect(content.editSpec).toMatchObject({ format: { ratio: '9:16', seconds: 30 }, music: expect.any(String), needs: expect.any(Array) });
  const charges = await database.creditLedger.findMany({ where: { accountId: sample.brand.id, type: 'charge' } });
  expect(charges.map((row) => [row.credits, row.balanceAfter])).toEqual([[-10, 90]]);
  await post(sample, `/cards/${review.id}/act`, { action: 'primary' }).expect(200);
  expect((await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`)).body.data[0].status).toBe('approved');
});

test('with no credit the finished post is held behind a top-up card, and nothing is shown or charged until then', async () => {
  const sample = await shop(0);
  await throughToStory(sample);
  const topUp = await card(sample, 'budget_raise');
  expect(topUp.payload.body).toEqual({ have: 0, need: 10 });
  expect(await database.content.count({ where: { brandId: sample.brand.id } })).toBe(0);
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id, type: 'charge' } })).toBe(0);
});
