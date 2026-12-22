require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const { IdeaBank, placeWeek } = require('../dist/modules/assistant/idea-bank');
const { addDays, vnDate, weekStartOf } = require('../dist/modules/assistant/week');
const { MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { openOccasions, occasionsBlock } = require('../dist/modules/occasions/open-occasions');

jest.setTimeout(40_000);

let app;
let config;
let database;
const today = vnDate(new Date());

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});

// The calendar is shared by every brand, so nothing may stay for the next test or file.
beforeEach(() => database.occasion.deleteMany());
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  if (database) {
    await database.occasion.deleteMany();
    await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.video_workflow', 'assistant.week_draft') AND state = 'created'`;
  }
  await app?.close();
});

async function signIn(role) {
  const email = `${randomUUID()}@occasions.test`;
  const user = await database.user.create({ data: { name: 'Chị Mai', email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, agent };
}
const send = (agent, method, url, body) => agent[method](`/api/v1${url}`).set('Origin', config.WEB_ORIGIN).send(body);
const dateOf = (day) => new Date(`${day}T00:00:00Z`);
const occasion = (name, startsOn, rest = {}) => database.occasion.create({ data: { name, leadDays: 10, industries: [], ...rest, year: Number(startsOn.slice(0, 4)), startsOn: dateOf(startsOn), endsOn: dateOf(rest.endsOn ?? startsOn) } });

async function ownerBrand() {
  const owner = await signIn('brand_owner');
  const brand = await database.brand.create({ data: { name: 'Bếp Mộc', industry: 'fnb', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' } });
  const dish = await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn nóng', priceVnd: 39000 } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  await database.aiRoute.create({ data: { task: 'idea_suggest', scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: owner.user.id } });
  return { ...owner, brand, dish };
}
function fakeModel(ideas) {
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  return jest.spyOn(client, 'complete').mockImplementation(async (input) => {
    if (input.task !== 'idea_suggest') throw new Error('Không dùng trong test này.');
    return { data: { ideas }, usage: {} };
  });
}
const idea = (topic, rest = {}) => ({ dish: 1, topic, keyMessage: 'Bánh tráng xong là dọn ngay cho khách.', story: 0, angle: 'people', ...rest });
const picks = (complete) => complete.mock.calls.map(([input]) => input).filter((input) => input.task === 'idea_suggest');

test('staff keep the calendar; owners cannot; bad days, unknown industries and doubles are refused', async () => {
  const [{ agent }, owner] = [await signIn('ops'), await signIn('brand_owner')];
  const input = { name: 'Tết Nguyên đán', startsOn: '2027-02-06', endsOn: '2027-02-10', leadDays: 30, industries: ['fnb', 'fnb'], note: 'Bữa cơm đoàn viên', source: 'Lịch nhà nước' };
  await send(owner.agent, 'get', '/admin/occasions').expect(403);
  await send(owner.agent, 'post', '/admin/occasions', input).expect(403);
  const made = (await send(agent, 'post', '/admin/occasions', input).expect(201)).body;
  expect(made).toMatchObject({ ...input, industries: ['fnb'], year: 2027 });
  await send(agent, 'post', '/admin/occasions', input).expect(409);
  await send(agent, 'post', '/admin/occasions', { ...input, startsOn: '2028-01-26', endsOn: '2028-01-30' }).expect(201);
  await send(agent, 'post', '/admin/occasions', { ...input, name: 'Ngược ngày', endsOn: '2027-02-01' }).expect(400);
  await send(agent, 'post', '/admin/occasions', { ...input, name: 'Sai ngày', startsOn: '2027-02-30' }).expect(400);
  await send(agent, 'post', '/admin/occasions', { ...input, name: 'Sai ngành', industries: ['khong-co'] }).expect(422);

  expect((await send(agent, 'put', `/admin/occasions/${made.id}`, { ...input, leadDays: 21, industries: [] }).expect(200)).body).toMatchObject({ leadDays: 21, industries: [] });
  expect((await send(agent, 'get', '/admin/occasions').expect(200)).body.data.map((row) => row.startsOn)).toEqual(['2027-02-06', '2028-01-26']);
  await send(agent, 'delete', `/admin/occasions/${made.id}`).expect(204);
  await send(agent, 'delete', `/admin/occasions/${made.id}`).expect(404);
  expect((await database.auditEvent.findMany({ where: { entity: 'occasion', entityId: made.id }, orderBy: { at: 'asc' } })).map((row) => row.to)).toEqual(['created', 'updated', 'deleted']);
});

test('only occasions starting within their lead days, of the right industry, are open', async () => {
  await occasion('Đúng hạn', '2027-03-20', { endsOn: '2027-03-22', note: 'Quà nhỏ' });
  await occasion('Chưa tới', '2027-03-21');
  await occasion('Đã bắt đầu', '2027-03-09', { endsOn: '2027-03-30' });
  await occasion('Hôm nay', '2027-03-10', { leadDays: 0 });
  await occasion('Ngành khác', '2027-03-12', { industries: ['beauty'] });
  await occasion('Đúng ngành', '2027-03-12', { industries: ['beauty', 'fnb'], source: 'NGUON_TRA' });
  const names = async (...days) => (await openOccasions(database, 'fnb', ...days)).map((row) => row.name);
  expect(await names('2027-03-10')).toEqual(['Hôm nay', 'Đúng ngành', 'Đúng hạn']);
  // A week reads what opens by its last day.
  expect(await names('2027-03-10', '2027-03-16')).toEqual(['Hôm nay', 'Đúng ngành', 'Đúng hạn', 'Chưa tới']);
  const text = occasionsBlock(await openOccasions(database, 'fnb', '2027-03-12'));
  expect(text).toBe('Dịp sắp tới:\n1. Đúng ngành, ngày 12/03/2027\n2. Đúng hạn, từ 20/03/2027 đến 22/03/2027. Gợi ý góc kể: Quà nhỏ\n3. Chưa tới, ngày 21/03/2027');
  expect(occasionsBlock([])).toBeNull();
});

test('a post about an occasion is never placed after it', () => {
  const free = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-05', '2027-03-07'];
  const row = (id, useUntil = null) => ({ id, useUntil });
  const placed = (week, days = free) => placeWeek(week, days).map(({ idea: item, day }) => [item.id, day.slice(-2)]);
  expect(placed([row('a'), row('b'), row('c', '2027-03-09')])).toEqual([['a', '01'], ['b', '03'], ['c', '07']]);
  expect(placed([row('a'), row('b'), row('c', '2027-03-02')])).toEqual([['c', '01'], ['a', '03'], ['b', '07']]);
  expect(placed([row('c', '2027-03-02')])).toEqual([['c', '02']]);
  expect(placed([row('c', '2027-03-01'), row('d', '2027-03-01'), row('a')])).toEqual([['c', '01'], ['a', '07']]);
});

test('one post: the model is shown what is open on its day, and nothing changes with no occasion', async () => {
  const { agent, brand } = await ownerBrand();
  const complete = fakeModel([idea('Mẻ bánh sáng sớm')]);
  await send(agent, 'post', `/brands/${brand.id}/ideas/auto`, {}).expect((response) => expect(response.status).toBeLessThan(300));
  // The post goes out tomorrow or later, so an occasion that is only today no longer helps it.
  await occasion('Chỉ hôm nay', today);
  await occasion('Ngày hội phố', addDays(today, 5), { note: 'Rủ bạn cùng đi' });
  await send(agent, 'post', `/brands/${brand.id}/ideas/auto`, {}).expect((response) => expect(response.status).toBeLessThan(300));
  const [plain, dated] = picks(complete);
  expect(plain.contextReads).not.toContain('occasions');
  expect(plain.prompt).not.toMatch(/occasion/);
  expect(JSON.stringify(plain.schema)).not.toMatch(/occasion/);
  expect(dated.contextReads).toContain('occasions');
  expect(dated.prompt).toMatch(/1\. Ngày hội phố.*Rủ bạn cùng đi/);
  expect(dated.prompt).not.toContain('Chỉ hôm nay');
  expect(dated.schema.properties.ideas.items.required).toContain('occasion');
});

test('a week asks about an occasion ahead even with a full bank, places its post in time, and drops it once over', async () => {
  const { agent, brand, dish } = await ownerBrand();
  const weekStart = addDays(weekStartOf(new Date()), 7);
  await database.ideaBankItem.createMany({ data: Array.from({ length: 12 }, (_, at) => ({ brandId: brand.id, menuItemId: dish.id, topic: `Ý cũ thứ ${'abcdefghijkl'[at]}`, keyMessage: 'Bánh nóng.', angle: 'why' })) });
  await database.ideaBankItem.create({ data: { brandId: brand.id, menuItemId: dish.id, topic: 'Dịp đã qua', keyMessage: 'Bánh nóng.', status: 'kept', useUntil: dateOf(addDays(today, -1)) } });
  const tuesday = addDays(weekStart, 1);
  await occasion('Ngày hội phố', tuesday);
  const complete = fakeModel([idea('Đĩa bánh cho ngày hội phố', { occasion: 1 }), idea('Ý thường ngày', { occasion: 0 }), idea('Số dịp lạ', { occasion: 9 })]);
  await send(agent, 'post', `/brands/${brand.id}/week-drafts`, { weekStart, count: 3 }).expect(200);
  let card;
  for (let at = 0; at < 240 && !card; at += 1) { card = await database.actionCard.findFirst({ where: { brandId: brand.id, kind: 'week_review', state: 'pending' } }); if (!card) await delay(75); }
  expect(picks(complete)).toHaveLength(1);
  expect(picks(complete)[0].prompt).toContain('Ngày hội phố');
  const { posts } = card.payload.body;
  expect(posts).toHaveLength(3);
  const dated = posts.find((row) => row.topic === 'Đĩa bánh cho ngày hội phố');
  expect(vnDate(new Date(dated.at)) <= tuesday).toBe(true);
  expect(posts.map((row) => [row.topic, row.occasion ?? null]).filter(([, name]) => name)).toEqual([['Đĩa bánh cho ngày hội phố', 'Ngày hội phố']]);
  expect(posts.map((row) => row.topic)).not.toContain('Dịp đã qua');
  const saved = await database.ideaBankItem.findMany({ where: { brandId: brand.id, topic: { in: ['Đĩa bánh cho ngày hội phố', 'Ý thường ngày', 'Số dịp lạ'] } } });
  expect(Object.fromEntries(saved.map((row) => [row.topic, row.useUntil?.toISOString().slice(0, 10) ?? null]))).toEqual({ 'Đĩa bánh cho ngày hội phố': tuesday, 'Ý thường ngày': null, 'Số dịp lạ': null });
  expect((await app.get(IdeaBank).list(brand.id)).map((row) => row.topic)).not.toContain('Dịp đã qua');
});
