require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const { seedOccasions, vietnamOccasions, occasionSeedId } = require('../dist/modules/occasions/vietnam-occasions');

jest.setTimeout(40_000);

let app;
let config;
let database;
let admin;
let saved;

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
  // Settings are shared by every test file: put back what was there.
  saved = await database.setting.findMany();
  admin = await signIn('admin');
});

afterAll(async () => {
  if (database) {
    await database.setting.deleteMany();
    for (const row of saved) await database.setting.create({ data: row });
    await database.occasion.deleteMany();
  }
  await app?.close();
});

async function signIn(role) {
  const email = `${randomUUID()}@admin-cleanup.test`;
  await database.user.create({ data: { name: 'Chị Mai', email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return agent;
}

const url = '/api/v1/admin/settings';
const send = (method, path, body) => admin[method](path).set('Origin', config.WEB_ORIGIN).send(body);
const read = async () => (await admin.get(url).expect(200)).body;

test('saving what the screen shows keeps every hidden setting and catalogue', async () => {
  const start = await read();
  await send('put', url, {
    business: { ...start.business, INVITE_TTL_HOURS: 36, PLATFORM_FEE_RATE: 0.07, NEW_CREATOR_MAX_ACTIVE: 4 },
    meta: { ...start.meta, adLabels: ['#hopTac'], researchBlockedDomains: ['vidu.vn'] },
  }).expect(200);

  await send('patch', `${url}/business`, { MAX_REVISIONS: 4, VIDEO_IDEA_CREDITS: 12, VIDEO_REVISION_CREDITS: 0 }).expect(200);
  await send('put', `${url}/catalogs/areas`, { items: [...start.meta.areas, { id: 'hue', label: 'Huế' }] }).expect(200);

  const after = await read();
  expect(after.business).toMatchObject({ INVITE_TTL_HOURS: 36, PLATFORM_FEE_RATE: 0.07, NEW_CREATOR_MAX_ACTIVE: 4, MAX_REVISIONS: 4, VIDEO_IDEA_CREDITS: 12, VIDEO_REVISION_CREDITS: 0 });
  expect(after.meta.adLabels).toEqual(['#hopTac']);
  expect(after.meta.researchBlockedDomains).toEqual(['vidu.vn']);
  expect(after.meta.channels).toEqual(start.meta.channels);
  expect(after.meta.areas.at(-1)).toEqual({ id: 'hue', label: 'Huế' });
});

test('a partial save is checked like the whole one', async () => {
  await send('patch', `${url}/business`, { MAX_REVISIONS: -1 }).expect(400);
  await send('patch', `${url}/business`, { UNKNOWN: 1 }).expect(400);
  await send('patch', `${url}/business`, { TAX_WITHHOLDING_ENABLED: true }).expect(422);
  await send('put', `${url}/catalogs/industries`, { items: [] }).expect(400);
  await send('put', `${url}/catalogs/channels`, { items: [{ id: 'tiktok', label: 'TikTok', domains: [] }] }).expect(400);
  await send('put', `${url}/catalogs/researchBlockedDomains`, { items: ['a.vn'] }).expect(400);
  const twice = await send('put', `${url}/catalogs/areas`, { items: [{ id: 'hcm', label: 'A' }, { id: 'hcm', label: 'B' }] }).expect(422);
  expect(twice.body.error.code).toBe('DUPLICATE_CODE');
  const owner = await signIn('brand_owner');
  await owner.get(`${url}/usage`).expect(403);
});

test('a code something still uses can be renamed but not removed', async () => {
  const { meta } = await read();
  const industry = `nghe_${randomUUID().slice(0, 8)}`;
  const industries = [...meta.industries, { id: industry, label: 'Nghề thử' }];
  await send('put', `${url}/catalogs/industries`, { items: industries }).expect(200);
  const brand = await database.brand.create({ data: { name: 'Quán thử', industry } });
  try {
    expect((await admin.get(`${url}/usage`).expect(200)).body.industries[industry]).toContain('1 thương hiệu');
    const refused = await send('put', `${url}/catalogs/industries`, { items: meta.industries }).expect(422);
    expect(refused.body.error).toMatchObject({ code: 'CATALOG_IN_USE', message: expect.stringContaining('«Nghề thử»') });
    // The older whole save refuses too.
    const all = await read();
    await send('put', url, { ...all, meta: { ...all.meta, industries: meta.industries } }).expect(422);
    await send('put', `${url}/catalogs/industries`, { items: industries.map((row) => (row.id === industry ? { ...row, label: 'Tên mới' } : row)) }).expect(200);
  } finally {
    await database.brand.delete({ where: { id: brand.id } });
  }
  await send('put', `${url}/catalogs/industries`, { items: meta.industries }).expect(200);
});

test('loading the occasions twice adds nothing, and leaves what staff edited or removed', async () => {
  await database.occasion.deleteMany();
  // Removals stay in the append-only audit log, so each run of this test loads the list under keys of its own.
  const run = randomUUID();
  const list2027 = vietnamOccasions.map((row) => ({ ...row, key: `${row.key}:${run}` }));
  const load = () => seedOccasions(database, list2027);
  expect(await load()).toEqual({ created: list2027.length, skipped: 0 });
  expect(await load()).toEqual({ created: 0, skipped: list2027.length });

  const tet = occasionSeedId(`2027:tet:${run}`);
  const christmas = occasionSeedId(`2027:christmas:${run}`);
  const list = (await admin.get('/api/v1/admin/occasions').expect(200)).body.data;
  const { id, year, ...fields } = list.find((row) => row.id === tet);
  await send('put', `/api/v1/admin/occasions/${tet}`, { ...fields, name: 'Tết của quán', leadDays: 45 }).expect(200);
  await send('delete', `/api/v1/admin/occasions/${christmas}`).expect(204);

  expect(await load()).toEqual({ created: 0, skipped: list2027.length });
  expect(await database.occasion.findUnique({ where: { id: tet } })).toMatchObject({ name: 'Tết của quán', leadDays: 45 });
  expect(await database.occasion.findUnique({ where: { id: christmas } })).toBeNull();
  expect(await database.occasion.count()).toBe(list2027.length - 1);
});
