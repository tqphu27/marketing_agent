require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const { MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');

jest.setTimeout(40_000);

let app;
let config;
let database;

const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh. Hôm ấy, một khách ngồi gần bếp khen chiếc bánh còn nghi ngút khói.';
const idea = { topic: 'Tráng bánh theo mẻ nhỏ', keyMessage: 'Tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.' };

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

afterAll(async () => {
  // Posts these tests start without waiting for them would hold up the next file: the worker takes one job every two seconds.
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state = 'created'`;
  await app?.close();
});

async function until(read, label) {
  const deadline = Date.now() + 18_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(75);
  }
  throw new Error(`Không quan sát được ${label} từ worker pg-boss.`);
}

async function signIn(role, name = 'Người dùng') {
  const email = `${randomUUID()}@own-brand.test`;
  const user = await database.user.create({ data: { name, email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, agent };
}

const post = (agent, url, body, key) => {
  const call = agent.post(`/api/v1${url}`).set('Origin', config.WEB_ORIGIN);
  return (key ? call.set('Idempotency-Key', key) : call).send(body);
};
const act = (agent, card, action, data) => post(agent, `/cards/${card.id}/act`, { action, data }, randomUUID());
const pending = (brandId, kind) => until(() => database.actionCard.findFirst({ where: { brandId, kind, state: 'pending' } }), `thẻ ${kind}`);
const charges = (brandId) => database.creditLedger.findMany({ where: { accountId: brandId, type: 'charge' } });

/** A brand owner signed up the usual way, with a dish and an address already on file. */
async function ownerBrand() {
  const owner = await signIn('brand_owner', 'Chị Mai');
  const brand = await database.brand.create({ data: { name: 'Bếp Mộc', industry: 'fnb', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  const branch = await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' } });
  const menu = await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn nóng', priceVnd: 39000 } });
  return { ...owner, brand, branch, menu };
}

test.each(['admin', 'ops'])('%s opens a brand of their own and runs a post from plan to approved bundle like an owner, charged once', async (role) => {
  const staff = await signIn(role, 'Anh Phú');
  expect((await staff.agent.get('/api/v1/me/brands').expect(200)).body.data).toEqual([]);
  await post(staff.agent, '/me/brands', { name: '' }).expect(400);
  const created = (await post(staff.agent, '/me/brands', { name: 'Quán thử của Phú' }).expect(201)).body;
  expect(created).toMatchObject({ name: 'Quán thử của Phú', role: 'brand_owner' });
  expect((await staff.agent.get('/api/v1/me/brands').expect(200)).body.data).toEqual([created]);
  const url = `/brands/${created.id}`;

  const thread = (await staff.agent.get(`/api/v1${url}/chat`).expect(200)).body;
  expect(thread.canWrite).toBe(true);
  expect(thread.messages.some((message) => message.card?.kind === 'link_input')).toBe(true);
  expect((await staff.agent.get(`/api/v1${url}/idea-options`).expect(200)).body).toEqual({ menuItems: [], branches: [] });

  // A new brand has no dish or address yet: both are typed in once with the first post.
  await post(staff.agent, `${url}/ideas`, { ...idea, newDish: { name: 'Bánh cuốn nóng', priceVnd: 39000 }, newBranch: { address: '24 Nguyễn Thiện Thuật', areaCode: 'nowhere' } }).expect(422);
  await post(staff.agent, `${url}/ideas`, { ...idea, newDish: { name: 'Bánh cuốn nóng', priceVnd: 39000 }, newBranch: { address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' }, story: `${story} Giá chỉ 39.000 đồng.` }).expect(400);
  expect(await database.contentIdea.count({ where: { brandId: created.id } })).toBe(0);
  const made = (await post(staff.agent, `${url}/ideas`, {
    ...idea, newDish: { name: 'Bánh cuốn nóng', priceVnd: 39000 }, newBranch: { address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' }, story,
  }).expect(201)).body;
  const saved = await database.contentIdea.findUniqueOrThrow({ where: { id: made.ideaId } });
  expect(saved).toMatchObject({ brandId: created.id, topic: idea.topic, keyMessage: idea.keyMessage, credits: 10, personaName: 'Anh Phú, chủ Quán thử của Phú' });
  expect(await database.brandMaterial.findUniqueOrThrow({ where: { brandId_key: { brandId: created.id, key: saved.materialKey } } })).toMatchObject({ text: story, confirmedById: staff.user.id });
  const options = (await staff.agent.get(`/api/v1${url}/idea-options`).expect(200)).body;
  expect(options.menuItems).toMatchObject([{ name: 'Bánh cuốn nóng', priceVnd: 39000 }]);
  expect(options.branches).toMatchObject([{ address: '24 Nguyễn Thiện Thuật' }]);

  await Promise.all([act(staff.agent, await pending(created.id, 'plan_review'), 'primary').expect(200), act(staff.agent, await pending(created.id, 'plan_review'), 'primary').expect(200)]);
  // The brand starts with no credit: the bundle waits, the staff member tops up in the card, and it is charged once.
  const budget = await pending(created.id, 'budget_raise');
  expect(await charges(created.id)).toHaveLength(0);
  await Promise.all([act(staff.agent, budget, 'primary', { credits: 50 }).expect(200), act(staff.agent, budget, 'primary', { credits: 50 }).expect(200)]);
  const review = await pending(created.id, 'asset_review');
  expect(await database.creditLedger.count({ where: { accountId: created.id, type: 'topup' } })).toBe(1);
  expect(await charges(created.id)).toMatchObject([{ credits: -10, balanceAfter: 40 }]);
  await act(staff.agent, review, 'primary').expect(200);
  expect((await staff.agent.get(`/api/v1${url}/contents`).expect(200)).body.data[0].status).toBe('approved');
  expect((await staff.agent.get(`/api/v1${url}/billing`).expect(200)).body.balance).toBe(40);

  const chat = await post(staff.agent, `${url}/chat`, { text: 'Chào đội' }).expect(200);
  expect(chat.text).toContain('"type":"done"');
});

test('staff only read a brand they do not belong to; the owner keeps full use and cannot open staff brands', async () => {
  const owner = await ownerBrand();
  const admin = await signIn('admin');
  const ownBrand = (await post(admin.agent, '/me/brands', { name: 'Quán của admin' }).expect(201)).body;
  const url = `/brands/${owner.brand.id}`;
  const body = { ...idea, menuItemId: owner.menu.id, branchId: owner.branch.id };

  // Owner: unchanged, plus the new post button.
  expect((await owner.agent.get(`/api/v1${url}/chat`).expect(200)).body.canWrite).toBe(true);
  await post(owner.agent, `${url}/ideas`, body).expect(201);
  const plan = await pending(owner.brand.id, 'plan_review');

  // Admin on someone else's brand: reads everything, changes nothing.
  const watched = (await admin.agent.get(`/api/v1${url}/chat`).expect(200)).body;
  expect(watched.canWrite).toBe(false);
  expect(watched.messages.map((message) => message.card?.id)).toContain(plan.id);
  await admin.agent.get(`/api/v1${url}/idea-options`).expect(200);
  expect((await post(admin.agent, `${url}/chat`, { text: 'Xin chào' }).expect(403)).body.error.code).toBe('NOT_BRAND_MEMBER');
  await act(admin.agent, plan, 'primary').expect(403);
  await post(admin.agent, `${url}/ideas`, body).expect(403);
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: plan.id } })).state).toBe('pending');
  expect(await database.contentIdea.count({ where: { brandId: owner.brand.id } })).toBe(1);

  // A dish of another brand is not accepted on the admin's own brand.
  await post(admin.agent, `/brands/${ownBrand.id}/ideas`, { ...body }).expect(404);

  // The owner cannot open the admin's brand or open new ones through the staff path.
  await owner.agent.get(`/api/v1/brands/${ownBrand.id}/chat`).expect(404);
  await post(owner.agent, `/brands/${ownBrand.id}/chat`, { text: 'Xin chào' }).expect(404);
  await post(owner.agent, '/me/brands', { name: 'Quán thứ hai' }).expect(403);
  expect((await owner.agent.get('/api/v1/me/brands').expect(200)).body.data).toMatchObject([{ id: owner.brand.id, role: 'brand_owner' }]);

  await act(owner.agent, plan, 'primary').expect(200);
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: plan.id } })).actedById).toBe(owner.user.id);
});

test('a video costs what Settings say when it is made, and a later plan card names its topic instead of the first video', async () => {
  const owner = await ownerBrand();
  const admin = await signIn('admin');
  const url = `/brands/${owner.brand.id}`;
  const body = { ...idea, menuItemId: owner.menu.id, branchId: owner.branch.id };
  const settings = (await admin.agent.get('/api/v1/admin/settings').expect(200)).body;
  expect(settings.business.VIDEO_IDEA_CREDITS).toBe(10);
  const put = (business) => admin.agent.put('/api/v1/admin/settings').set('Origin', config.WEB_ORIGIN).send({ ...settings, business });
  await put({ ...settings.business, VIDEO_IDEA_CREDITS: 0 }).expect(400);
  try {
    await post(owner.agent, `${url}/ideas`, body).expect(201);
    const first = await pending(owner.brand.id, 'plan_review');
    expect((await database.chatMessage.findFirstOrThrow({ where: { cardId: first.id } })).text).toContain('video đầu tiên');

    await put({ ...settings.business, VIDEO_IDEA_CREDITS: 15 }).expect(200);
    const second = { topic: 'Nước chấm pha mỗi sáng', keyMessage: 'Nước chấm pha mới mỗi sáng nên vừa vị.' };
    await post(owner.agent, `${url}/ideas`, { ...body, ...second }).expect(201);
    const card = await until(() => database.actionCard.findFirst({ where: { brandId: owner.brand.id, kind: 'plan_review', state: 'pending', id: { not: first.id } } }), 'thẻ kế hoạch thứ hai');
    const text = (await database.chatMessage.findFirstOrThrow({ where: { cardId: card.id } })).text;
    expect(text).not.toContain('video đầu tiên');
    expect(text).toContain(`«${second.topic}»`);
    expect(card.payload.body.estimateCredits).toBe(15);
    // The first idea keeps the price it was made with.
    const ideas = await database.contentIdea.findMany({ where: { brandId: owner.brand.id } });
    expect(Object.fromEntries(ideas.map((row) => [row.topic, row.credits]))).toEqual({ [idea.topic]: 10, [second.topic]: 15 });
  } finally {
    await put(settings.business).expect(200);
  }
});

test('"Lên bài giúp mình" needs no input: the team takes a dish not posted yet, a new topic and its own day each time', async () => {
  const owner = await ownerBrand();
  const url = `/brands/${owner.brand.id}/ideas/auto`;
  const combo = await database.menuItem.create({ data: { brandId: owner.brand.id, name: 'Combo 99k', priceVnd: 99_000 } });
  const first = (await post(owner.agent, url, {}).expect(201)).body;
  const second = (await post(owner.agent, url, {}).expect(201)).body;
  const third = (await post(owner.agent, url, {}).expect(201)).body;
  expect(new Set([first.dish, second.dish])).toEqual(new Set([owner.menu.name, combo.name]));
  // Both dishes have a post now, so the one posted longest ago comes back with another topic.
  expect(third.dish).toBe(first.dish);
  expect(new Set([first.topic, second.topic, third.topic]).size).toBe(3);
  // A topic may not hold a price, even when the dish's name does.
  expect([first.topic, second.topic, third.topic].join()).not.toContain('99k');
  expect(new Set([first, second, third].map((row) => row.scheduledAt)).size).toBe(3);
  const rows = await database.chatMessage.findMany({ where: { brandId: owner.brand.id, OR: [{ text: 'Lên bài giúp mình' }, { text: { startsWith: 'Mình chọn món' } }] }, orderBy: { createdAt: 'asc' }, take: 2 });
  expect(rows.map((row) => row.role)).toEqual(['user', 'assistant']);
  expect(rows[1].text).toContain(first.topic);
  expect(await pending(owner.brand.id, 'plan_review')).toBeTruthy();

  const admin = await signIn('admin');
  await post(admin.agent, url, {}).expect(403);
});

test('a brand without a dish or address is asked for them once, then never again', async () => {
  const owner = await signIn('brand_owner');
  const brand = await database.brand.create({ data: { name: 'Kênh Mới', industry: 'fnb', channelType: 'personal', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  const url = `/brands/${brand.id}/ideas/auto`;
  expect((await post(owner.agent, url, {})).body.error.code).toBe('DISH_NEEDED');
  const newDish = { name: 'Chè bưởi', priceVnd: 25_000 };
  expect((await post(owner.agent, url, { newDish })).body.error.code).toBe('BRANCH_NEEDED');
  const meta = (await owner.agent.get('/api/v1/meta').expect(200)).body;
  const made = (await post(owner.agent, url, { newDish, newBranch: { address: '12 Hàng Bông', areaCode: meta.areas[0].id } }).expect(201)).body;
  expect(made.dish).toBe('Chè bưởi');
  await post(owner.agent, url, {}).expect(201);
});

test('with a model routed it picks from the history and may reuse a told story; bad picks fall back and calls are capped', async () => {
  const owner = await ownerBrand();
  const { id: brandId } = owner.brand;
  const url = `/brands/${brandId}/ideas/auto`;
  await post(owner.agent, `/brands/${brandId}/ideas`, { menuItemId: owner.menu.id, branchId: owner.branch.id, ...idea, story }).expect(201);
  const told = await database.brandMaterial.findFirstOrThrow({ where: { brandId, text: story } });
  const at = (await database.brandMaterial.findMany({ where: { brandId }, orderBy: { key: 'asc' } })).findIndex((row) => row.key === told.key) + 1;
  const client = app.get(MODEL_CLIENT);
  const good = { topic: 'Buổi sáng ở bếp bánh cuốn', keyMessage: 'Bếp bánh cuốn bắt đầu ngày mới cùng khách quen.' };
  await database.aiRoute.create({ data: { task: 'idea_suggest', scopeKey: brandId, brandId, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: owner.user.id } });
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  const complete = jest.spyOn(client, 'complete').mockResolvedValue({ data: { ideas: [
    { dish: 1, topic: 'Bánh cuốn ngon nhất phố', keyMessage: 'Không đâu ngon bằng quán mình.', story: 0 }, { dish: 99, ...good, story: 0 }, { dish: 1, ...good, story: at },
  ] }, usage: {} });
  const auto = async () => (await post(owner.agent, url, {}).expect(201)).body;
  try {
    const made = await auto();
    expect(made.topic).toBe(good.topic);
    expect((await database.contentIdea.findUniqueOrThrow({ where: { id: made.ideaId } })).materialKey).toBe(told.key);
    const [call] = complete.mock.calls.map(([input]) => input).filter((input) => input.task === 'idea_suggest');
    expect(call.prompt).toContain(idea.topic);
    expect(call.prompt).toContain(story);

    complete.mockRejectedValueOnce(new Error('Lỗi hãng'));
    expect((await auto()).topic).not.toBe(good.topic);

    await database.aiCall.createMany({ data: Array.from({ length: 20 }, () => ({ task: 'idea_suggest', brandId, provider: 'anthropic', model: 'claude-sonnet-5-5', status: 'ok' })) });
    complete.mockClear();
    await auto();
    expect(complete.mock.calls.filter(([input]) => input.task === 'idea_suggest')).toHaveLength(0);
  } finally {
    jest.restoreAllMocks();
  }
});
