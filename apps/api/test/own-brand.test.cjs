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
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false, TRIAL_MODEL_MICRO_USD: 0, TRIAL_CREDITS: 0 })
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
  expect((await staff.agent.get(`/api/v1${url}/idea-options`).expect(200)).body).toMatchObject({ usualKind: 'dish', menuItems: [], branches: [], ask: [{ field: 'usp.usp' }, { field: 'audience.target' }] });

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

  // The owner cannot open the admin's brand.
  await owner.agent.get(`/api/v1/brands/${ownBrand.id}/chat`).expect(404);
  await post(owner.agent, `/brands/${ownBrand.id}/chat`, { text: 'Xin chào' }).expect(404);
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
    // With no day asked for, the second post takes another morning.
    expect(new Set(ideas.map((row) => row.scheduledAt.toISOString())).size).toBe(2);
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

test('a brand with nothing on file is asked what to post about once, and never for an address', async () => {
  const owner = await signIn('brand_owner');
  const brand = await database.brand.create({ data: { name: 'Kênh Mới', industry: 'fnb', channelType: 'personal', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  const url = `/brands/${brand.id}/ideas/auto`;
  expect((await post(owner.agent, url, {})).body.error.code).toBe('DISH_NEEDED');
  expect((await owner.agent.get(`/api/v1/brands/${brand.id}/idea-options`).expect(200)).body.usualKind).toBe('topic');
  const made = (await post(owner.agent, url, { newDish: { name: 'Chè bưởi', priceVnd: 25_000 } }).expect(201)).body;
  expect(made.dish).toBe('Chè bưởi');
  expect(await database.contentIdea.findUnique({ where: { id: made.ideaId } })).toMatchObject({ branchId: null });
  await post(owner.agent, url, {}).expect(201);
});

test.each([
  { channelType: 'personal', item: { kind: 'topic', name: 'Học nấu ăn một mình', priceVnd: 50_000 }, saved: { kind: 'topic', priceVnd: null }, persona: 'Mai' },
  { channelType: 'business', item: { kind: 'service', name: 'Sửa máy lạnh tại nhà', note: 'Nhận trong nội thành' }, saved: { kind: 'service', priceVnd: null, note: 'Nhận trong nội thành' }, persona: 'Mai, chủ Thương hiệu thử' },
])('a $channelType brand posts about a $item.kind with no price or address, from idea to bundle', async ({ channelType, item, saved, persona }) => {
  const { user, agent } = await signIn('brand_owner', 'Mai');
  // No template or question is published for this trade: the open ones stand in.
  const brand = await database.brand.create({ data: { name: 'Thương hiệu thử', industry: 'khac', channelType, members: { create: { userId: user.id, role: 'brand_owner' } } } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  const made = (await post(agent, `/brands/${brand.id}/ideas/auto`, { newDish: item }).expect(201)).body;
  expect(made.topic).not.toContain('món');
  expect(await database.menuItem.findFirst({ where: { brandId: brand.id } })).toMatchObject(saved);
  await act(agent, await pending(brand.id, 'plan_review'), 'primary').expect(200);
  const question = await pending(brand.id, 'question');
  expect(question.payload.body.question).not.toContain('món');
  const told = 'Lần đầu làm mình cháy cả buổi chiều, gọi về hỏi mẹ thì mẹ chỉ cười.';
  await act(agent, question, 'primary', { answer: told }).expect(200);
  await pending(brand.id, 'asset_review');
  const content = await database.content.findFirstOrThrow({ where: { brandId: brand.id } });
  expect(content.script).toMatchObject({ personaName: persona, facts: { kind: item.kind, priceVnd: null, branchId: null, address: null } });
  const said = [...content.script.beats.map((beat) => beat.line), content.caption, ...content.editSpec.shots.map((shot) => shot.onScreen)].join('\n');
  expect(said).toContain(told);
  expect(said).toContain(item.name);
  expect(said).not.toMatch(/đồng|Giá|Ghé|Địa chỉ|null|[[\]{}]/);
  expect(await charges(brand.id)).toHaveLength(1);
  const { knowledgeRefs } = await database.jobRun.findFirstOrThrow({ where: { brandId: brand.id, kind: 'script_write' } });
  expect(knowledgeRefs.map((ref) => ref.key)).not.toContain('story_video.script');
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

const send = (agent, method, url, body) => agent[method](`/api/v1${url}`).set('Origin', config.WEB_ORIGIN).send(body);

test('members edit the profile: basics by version, dishes and addresses with posts are hidden and come back, others are deleted', async () => {
  const { agent, user, brand, branch, menu } = await ownerBrand();
  const base = `/brands/${brand.id}/profile`;
  const first = (await agent.get(`/api/v1${base}`).expect(200)).body;
  expect(first).toMatchObject({ canEdit: true, name: 'Bếp Mộc', channelType: 'business', subIndustry: null, dishes: [{ id: menu.id, posts: 0, archived: false }], addresses: [{ id: branch.id }], stories: [] });

  const basics = { name: 'Mai kể chuyện bếp', channelType: 'personal', industry: 'fnb', subIndustry: 'quan-an', version: first.version };
  expect((await send(agent, 'put', base, basics).expect(200)).body).toMatchObject({ name: basics.name, channelType: 'personal', subIndustry: 'quan-an', version: first.version + 1 });
  await send(agent, 'put', base, basics).expect(409);
  await send(agent, 'put', base, { ...basics, version: first.version + 1, subIndustry: 'khong-co' }).expect(422);
  expect((await agent.get('/api/v1/me/brands').expect(200)).body.data[0]).toMatchObject({ name: basics.name, channelType: 'personal' });

  // A post uses the dish and the address.
  await post(agent, `/brands/${brand.id}/ideas`, { ...idea, menuItemId: menu.id, branchId: branch.id, story }).expect(201);
  const added = (await post(agent, `${base}/dishes`, { name: 'Bánh ướt', priceVnd: 30000 }).expect(201)).body;
  const spare = added.dishes.find((row) => row.name === 'Bánh ướt');
  await post(agent, `${base}/dishes`, { name: 'bánh ƯỚT', priceVnd: 30000 }).expect(422);
  await send(agent, 'put', `${base}/dishes/${spare.id}`, { name: 'Bánh cuốn nóng', priceVnd: 30000 }).expect(422);
  expect((await send(agent, 'put', `${base}/dishes/${spare.id}`, { name: 'Bánh ướt chả', priceVnd: 35000 }).expect(200)).body.dishes)
    .toEqual(expect.arrayContaining([expect.objectContaining({ id: spare.id, name: 'Bánh ướt chả', priceVnd: 35000 })]));

  const hidden = (await send(agent, 'delete', `${base}/dishes/${menu.id}`).expect(200)).body;
  expect(hidden.dishes.find((row) => row.id === menu.id)).toMatchObject({ archived: true, posts: 1 });
  const second = (await post(agent, `${base}/addresses`, { name: 'Cơ sở 2', address: '5 Võ Văn Tần', areaCode: 'hcm' }).expect(201)).body.addresses.find((row) => row.name === 'Cơ sở 2');
  await send(agent, 'delete', `${base}/addresses/${branch.id}`).expect(200);
  // New posts never use what was dropped, by choice or by id.
  const options = (await agent.get(`/api/v1/brands/${brand.id}/idea-options`).expect(200)).body;
  expect([options.menuItems.map((row) => row.id), options.branches.map((row) => row.id)]).toEqual([[spare.id], [second.id]]);
  await post(agent, `/brands/${brand.id}/ideas`, { ...idea, menuItemId: menu.id, branchId: second.id }).expect(404);
  await post(agent, `/brands/${brand.id}/ideas`, { ...idea, menuItemId: spare.id, branchId: branch.id }).expect(404);
  const auto = (await post(agent, `/brands/${brand.id}/ideas/auto`, {}).expect(201)).body;
  expect(await database.contentIdea.findUnique({ where: { id: auto.ideaId } })).toMatchObject({ menuItemId: spare.id, branchId: second.id });

  // Adding the dropped dish again brings back the same one; restoring does too.
  expect((await post(agent, `${base}/dishes`, { name: 'Bánh cuốn nóng', priceVnd: 42000 }).expect(201)).body.dishes.find((row) => row.id === menu.id)).toMatchObject({ archived: false, priceVnd: 42000, posts: 1 });
  expect((await post(agent, `${base}/addresses/${branch.id}/restore`).expect(200)).body.addresses.find((row) => row.id === branch.id)).toMatchObject({ archived: false });
  const unused = (await post(agent, `${base}/dishes`, { name: 'Trà đá', priceVnd: 5000 }).expect(201)).body.dishes.find((row) => row.name === 'Trà đá');
  expect((await send(agent, 'delete', `${base}/dishes/${unused.id}`).expect(200)).body.dishes.some((row) => row.id === unused.id)).toBe(false);

  // Stories: same rules as the story card.
  const told = (await agent.get(`/api/v1${base}`).expect(200)).body.stories;
  expect(told).toEqual([{ id: expect.any(String), text: story, usedFor: idea.topic }]);
  await post(agent, `${base}/stories`, { text: 'Hôm khai trương quán bán 99k một phần cho khách quen.' }).expect(400);
  await post(agent, `${base}/stories`, { text: 'Ngắn quá' }).expect(400);
  const next = (await post(agent, `${base}/stories`, { text: 'Ba mình dậy từ bốn giờ sáng để xay bột cho kịp mẻ đầu.' }).expect(201)).body.stories.find((row) => row.usedFor === null);
  const fixed = 'Ba mình dậy từ ba giờ sáng để xay bột cho kịp mẻ đầu.';
  expect((await send(agent, 'put', `${base}/stories/${next.id}`, { text: fixed }).expect(200)).body.stories).toContainEqual({ id: next.id, text: fixed, usedFor: null });
  expect((await database.brandMaterial.findUnique({ where: { id: next.id } })).confirmedById).toBe(user.id);
  expect((await send(agent, 'delete', `${base}/stories/${next.id}`).expect(200)).body.stories).toHaveLength(1);
});

test('the profile of another brand: staff only read it, other owners do not see it, and ids of one brand do not work in another', async () => {
  const mine = await ownerBrand();
  const other = await ownerBrand();
  const { agent: staff } = await signIn('admin');
  const base = `/brands/${mine.brand.id}/profile`;
  expect((await staff.get(`/api/v1${base}`).expect(200)).body.canEdit).toBe(false);
  await post(staff, `${base}/dishes`, { name: 'Món lạ', priceVnd: 10000 }).expect(403);
  await send(staff, 'delete', `${base}/dishes/${mine.menu.id}`).expect(403);
  await other.agent.get(`/api/v1${base}`).expect(404);
  await post(other.agent, `${base}/dishes`, { name: 'Món lạ', priceVnd: 10000 }).expect(404);
  const own = `/brands/${other.brand.id}/profile`;
  await send(other.agent, 'put', `${own}/dishes/${mine.menu.id}`, { name: 'Đổi tên', priceVnd: 10000 }).expect(404);
  await send(other.agent, 'delete', `${own}/dishes/${mine.menu.id}`).expect(404);
  await send(other.agent, 'delete', `${own}/addresses/${mine.branch.id}`).expect(404);
  await post(other.agent, `${own}/dishes/${mine.menu.id}/restore`).expect(404);
  expect(await database.menuItem.findUnique({ where: { id: mine.menu.id } })).toMatchObject({ name: 'Bánh cuốn nóng', archivedAt: null });
});

test('profile answers: a member edits by what they saw, history is kept, and other people cannot', async () => {
  const mine = await ownerBrand();
  const other = await ownerBrand();
  const { agent: staff } = await signIn('admin');
  const base = `/brands/${mine.brand.id}/profile`;
  const at = (body, field) => body.fields.find((row) => row.field === field);
  const first = (await mine.agent.get(`/api/v1${base}`).expect(200)).body;
  expect(at(first, 'audience.target')).toMatchObject({ required: true, optional: false, answer: null, proposal: null });
  expect(at(first, 'goals.hobbies')).toMatchObject({ required: false, optional: true });

  const save = (agent, field, text, seenId, code = 200) => send(agent, 'put', `${base}/answers/${field}`, { text, seenId }).expect(code);
  const one = at((await save(mine.agent, 'audience.target', 'Người đi làm quanh quận 3', null)).body, 'audience.target').answer;
  expect(one).toMatchObject({ text: 'Người đi làm quanh quận 3', source: 'owner' });
  await save(mine.agent, 'audience.target', 'Ghi đè mà chưa thấy', null, 409);
  const two = at((await save(mine.agent, 'audience.target', 'Gia đình trẻ', one.id)).body, 'audience.target').answer;
  expect(at((await save(mine.agent, 'audience.target', '  ', two.id)).body, 'audience.target').answer).toBeNull();
  const kept = await database.brandAnswer.findMany({ where: { brandId: mine.brand.id }, orderBy: { createdAt: 'asc' } });
  expect(kept.map((row) => row.status)).toEqual(['replaced', 'replaced']);
  await save(mine.agent, 'audience.unknown', 'Không có mục này', null, 400);
  await save(mine.agent, 'usp.usp', 'a'.repeat(601), null, 400);
  await save(staff, 'usp.usp', 'Nhân viên sửa hộ', null, 403);
  await save(other.agent, 'usp.usp', 'Người khác sửa', null, 404);
  // A proposal of one brand does not settle through another.
  const proposal = await database.brandAnswer.create({ data: { brandId: mine.brand.id, field: 'usp.usp', text: 'Tráng tay', source: 'chat' } });
  await post(other.agent, `/brands/${other.brand.id}/profile/proposals/${proposal.id}/confirm`).expect(404);
  expect(await database.brandAnswer.findUnique({ where: { id: proposal.id } })).toMatchObject({ status: 'proposed' });
});

test('a member sets the voice in the profile: in use at once, checked, versioned, and a staff draft is left alone', async () => {
  const { agent, brand } = await ownerBrand();
  const base = `/brands/${brand.id}/profile`;
  const payload = { selfPronoun: 'tụi mình', audiencePronoun: 'cả nhà', greeting: 'Chào cả nhà!' };
  const save = (body, version, code = 200) => send(agent, 'put', `${base}/voice`, { payload: body, version }).expect(code);
  expect((await agent.get(`/api/v1${base}`).expect(200)).body.voice).toBeNull();
  await save({ ...payload, greeting: 'Gọi 0912345678 nhé!' }, 0, 400);
  expect((await save(payload, 0)).body.voice).toEqual({ version: 1, payload });
  await save(payload, 0, 409);
  const draft = await database.knowledgeItem.create({ data: {
    scope: `brand:${brand.id}`, level: 'brand', brandId: brand.id, kind: 'voice', key: 'brand.voice', version: 2, title: 'Nháp của đội', payload, mergePolicy: 'override', channelTypes: [], streams: [],
  } });
  expect((await save({ ...payload, closing: 'Hẹn cả nhà nhé' }, 1)).body.voice).toEqual({ version: 3, payload: { ...payload, closing: 'Hẹn cả nhà nhé' } });
  const rows = await database.knowledgeItem.findMany({ where: { brandId: brand.id, key: 'brand.voice' }, orderBy: { version: 'asc' } });
  expect(rows.map((row) => row.status)).toEqual(['archived', 'draft', 'published']);
  expect(rows[1].id).toBe(draft.id);
});

test('an owner adds a brand with the survey; what it answered is not asked again by the post form', async () => {
  const { agent, brand } = await ownerBrand();
  await post(agent, '/me/brands', { name: 'Kênh của Mai', channelType: 'personal', industry: 'khong-co' }).expect(422);
  await post(agent, '/me/brands', { name: 'Kênh của Mai', channelType: 'shop', industry: 'education' }).expect(400);
  const created = (await post(agent, '/me/brands', { name: 'Kênh của Mai', channelType: 'personal', industry: 'education' }).expect(201)).body;
  expect(created).toMatchObject({ name: 'Kênh của Mai', role: 'brand_owner', channelType: 'personal' });
  expect((await agent.get('/api/v1/me/brands').expect(200)).body.data.map((row) => row.id).sort()).toEqual([brand.id, created.id].sort());

  const base = `/brands/${created.id}/profile`;
  const answerOf = (profile, field) => profile.fields.find((row) => row.field === field).answer;
  // The main thing to talk about becomes something to post about and the answer to the profile's own question.
  const item = (await post(agent, `${base}/main-item`, { name: 'Dạy con học ở nhà', kind: 'topic' }).expect(201)).body;
  expect(item).toMatchObject({ industry: 'education', dishes: [{ name: 'Dạy con học ở nhà', kind: 'topic', priceVnd: null }] });
  expect(answerOf(item, 'goals.topic')).toMatchObject({ text: 'Dạy con học ở nhà', source: 'owner' });
  await send(agent, 'put', `${base}/answers/usp.usp`, { text: 'Mình từng dạy tiểu học mười năm.', seenId: null }).expect(200);

  // The form asks only for what is still missing, and answers typed there land in the profile.
  const options = async () => (await agent.get(`/api/v1/brands/${created.id}/idea-options`).expect(200)).body;
  expect(await options()).toMatchObject({ usualKind: 'topic', menuItems: [{ name: 'Dạy con học ở nhà' }], ask: [{ field: 'audience.target' }] });
  await post(agent, `/brands/${created.id}/ideas/auto`, { answers: [{ field: 'audience.target', text: 'Phụ huynh có con lớp 1.' }, { field: 'usp.usp', text: 'Câu gửi muộn.' }] }).expect(201);
  expect((await options()).ask).toEqual([]);
  const after = (await agent.get(`/api/v1${base}`).expect(200)).body;
  expect(answerOf(after, 'audience.target').text).toBe('Phụ huynh có con lớp 1.');
  expect(answerOf(after, 'usp.usp').text).toBe('Mình từng dạy tiểu học mười năm.');
  // Only these questions may be answered from the form.
  await post(agent, `/brands/${created.id}/ideas/auto`, { answers: [{ field: 'facts.phone', text: '0900' }] }).expect(400);

  // Leaving the questions empty does not stop a post; a first item typed there also answers the profile.
  const bare = (await post(agent, '/me/brands', { name: 'Tiệm áo', industry: 'fashion' }).expect(201)).body;
  await post(agent, `/brands/${bare.id}/ideas/auto`, { newDish: { name: 'Áo linen', kind: 'product' } }).expect(201);
  expect(answerOf((await agent.get(`/api/v1/brands/${bare.id}/profile`).expect(200)).body, 'usp.products').text).toBe('Áo linen');
});
