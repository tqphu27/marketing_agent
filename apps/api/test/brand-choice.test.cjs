require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');

jest.setTimeout(40_000);

let app;
let config;
let database;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});

afterAll(async () => { await app?.close(); });

async function owner(...names) {
  const email = `${randomUUID()}@brand-choice.test`;
  const user = await database.user.create({ data: { name: 'Chủ quán', email, role: 'brand_owner' } });
  const brands = [];
  for (const name of names) {
    brands.push(await database.brand.create({ data: { name, industry: 'fnb', members: { create: { userId: user.id, role: 'brand_owner' } } } }));
  }
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, brands, agent };
}

const profile = (agent, brandId) => {
  const call = agent.get('/api/v1/brand/profile');
  return brandId ? call.set('X-Brand-Id', brandId) : call;
};

test('a member of two brands reads and writes the brand they chose', async () => {
  const { agent, brands: [first, second] } = await owner('Bếp Mộc', 'Kênh của Mai');
  expect((await profile(agent, first.id).expect(200)).body).toMatchObject({ id: first.id, name: 'Bếp Mộc' });
  expect((await profile(agent, second.id).expect(200)).body).toMatchObject({ id: second.id, name: 'Kênh của Mai' });

  await agent.post('/api/v1/brand/branches').set('Origin', config.WEB_ORIGIN).set('X-Brand-Id', second.id)
    .send({ name: 'Chi nhánh 2', address: '5 Lê Lợi', areaCode: 'hcm' }).expect(201);
  expect(await database.branch.count({ where: { brandId: second.id } })).toBe(1);
  expect(await database.branch.count({ where: { brandId: first.id } })).toBe(0);
  const listed = (await agent.get('/api/v1/brand/branches').set('X-Brand-Id', first.id).expect(200)).body;
  expect(Array.isArray(listed) ? listed : listed.data).toHaveLength(0);
});

test('a member of two brands who sends no choice is told to choose', async () => {
  const { agent } = await owner('Quán A', 'Quán B');
  expect((await profile(agent).expect(400)).body.error.code).toBe('BRAND_REQUIRED');
});

test('choosing a brand that is not yours is refused, and a malformed id is rejected', async () => {
  const { agent } = await owner('Quán của tôi');
  const other = await owner('Quán người khác');
  await profile(agent, other.brands[0].id).expect(404);
  await agent.get('/api/v1/brand/branches').set('X-Brand-Id', other.brands[0].id).expect(404);
  expect((await profile(agent, 'not-a-brand').expect(400)).body.error.code).toBe('INVALID_BRAND');
});

test('a member of one brand works without sending a choice', async () => {
  const { agent, brands: [only] } = await owner('Một quán');
  expect((await profile(agent).expect(200)).body.id).toBe(only.id);
  expect((await profile(agent, only.id).expect(200)).body.id).toBe(only.id);
});
