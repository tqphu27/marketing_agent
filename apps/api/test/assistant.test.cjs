require('reflect-metadata');

const crypto = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { assistantThreadSchema, actionCardSchema } = require('@campaign/shared');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');

let app;
let api;
let config;
let database;
let storage;

beforeAll(async () => {
  config = loadConfig();
  storage = await mkdtemp(join(tmpdir(), 'campaign-test-files-'));
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, STORAGE_LOCAL_DIR: storage, WORKERS_ENABLED: false })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  api = request(app.getHttpAdapter().getInstance());
});

afterAll(async () => {
  // No later file's worker may open the links these tests paste.
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.brand_extract' AND state = 'created'`;
  await app?.close();
  if (storage) await rm(storage, { recursive: true, force: true });
});

/** A fresh brand with its own owner and a signed-in agent. */
async function owner() {
  const email = `${crypto.randomUUID()}@assistant-test.example`;
  const user = await database.user.create({ data: { name: 'Chủ quán', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Quán thử', industry: 'fnb', members: { create: { userId: user.id, role: 'brand_owner' } } } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, agent };
}

const act = (agent, id, body, key = crypto.randomUUID()) => agent.post(`/api/v1/cards/${id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', key).send(body);

test('a new brand starts with one link_input card and the first stage', async () => {
  const { brand, agent } = await owner();
  const thread = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body);
  expect(thread.stage).toBe('profile');
  expect(thread.usualKind).toBe('dish');
  expect(thread.messages.map((message) => message.card?.kind)).toEqual(['link_input']);
  const again = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body);
  expect(again.messages).toHaveLength(1);
});

test('two first visits at once leave one greeting and one link_input card', async () => {
  // Without the brand lock the check and the insert interleave only sometimes, so try a few new brands.
  for (let round = 0; round < 3; round += 1) {
    const { brand, agent } = await owner();
    const visits = await Promise.all(Array.from({ length: 4 }, () => agent.get(`/api/v1/brands/${brand.id}/chat`)));
    expect(visits.map((visit) => visit.status)).toEqual([200, 200, 200, 200]);
    expect(await database.chatMessage.count({ where: { brandId: brand.id } })).toBe(1);
    expect(await database.actionCard.count({ where: { brandId: brand.id, kind: 'link_input' } })).toBe(1);
  }
});

test('two clicks on one card settle it once and leave one acknowledgement', async () => {
  const { brand, agent } = await owner();
  const card = (await agent.get(`/api/v1/brands/${brand.id}/chat`)).body.messages[0].card;
  const [first, second] = await Promise.all([
    act(agent, card.id, { action: 'primary', data: { links: ['https://facebook.com/quan-a'] } }, 'key-first-click'),
    act(agent, card.id, { action: 'primary', data: { links: ['https://facebook.com/quan-b'] } }, 'key-second-click'),
  ]);
  expect([first.status, second.status]).toEqual([200, 200]);
  const notes = [first.body, second.body].map((body) => JSON.stringify(actionCardSchema.parse(body).result.data));
  expect(new Set(notes).size).toBe(1);
  expect(await database.chatMessage.count({ where: { brandId: brand.id } })).toBe(2);
});

test('acting needs an idempotency key and a link for link_input', async () => {
  const { brand, agent } = await owner();
  const card = (await agent.get(`/api/v1/brands/${brand.id}/chat`)).body.messages[0].card;
  await agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).send({ action: 'primary', note: 'x' }).expect(400);
  await act(agent, card.id, { action: 'primary' }).expect(400);
});

test('expired cards answer 409 and leave the todo list', async () => {
  const { brand, agent } = await owner();
  const card = (await agent.get(`/api/v1/brands/${brand.id}/chat`)).body.messages[0].card;
  await database.actionCard.update({ where: { id: card.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const response = await act(agent, card.id, { action: 'primary', data: { links: ['https://facebook.com/x'] } }).expect(409);
  expect(response.body.error.code).toBe('CARD_EXPIRED');
  const todos = await agent.get(`/api/v1/brands/${brand.id}/todos`).expect(200);
  expect(todos.body.total).toBe(0);
});

test('todos list pending cards, soonest first, and another brand gets 404', async () => {
  const { brand, agent } = await owner();
  const other = await owner();
  const card = (await agent.get(`/api/v1/brands/${brand.id}/chat`)).body.messages[0].card;
  const todos = await agent.get(`/api/v1/brands/${brand.id}/todos`).expect(200);
  expect(todos.body.data.map((item) => item.cardId)).toEqual([card.id]);
  await other.agent.get(`/api/v1/brands/${brand.id}/chat`).expect(404);
  await other.agent.get(`/api/v1/brands/${brand.id}/todos`).expect(404);
  await act(other.agent, card.id, { action: 'primary', data: { links: ['https://facebook.com/x'] } }).expect(404);
});

test('chat streams events and stores both messages', async () => {
  const { brand, agent } = await owner();
  const response = await agent.post(`/api/v1/brands/${brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Xin chào' }).expect(200);
  expect(response.headers['content-type']).toContain('text/event-stream');
  const events = response.text.trim().split('\n\n').map((raw) => JSON.parse(raw.replace(/^data: /, '')));
  expect(events[0].type).toBe('user');
  expect(events.some((event) => event.type === 'text')).toBe(true);
  expect(events.at(-1).type).toBe('done');
  expect(await database.chatMessage.count({ where: { brandId: brand.id, role: 'user' } })).toBe(1);
  await agent.post(`/api/v1/brands/${brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: '   ' }).expect(400);
});

test('a retry with the same clientId stores the message and the reply once', async () => {
  const { brand, agent } = await owner();
  const clientId = crypto.randomUUID();
  const send = () => agent.post(`/api/v1/brands/${brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Lên kế hoạch', clientId }).expect(200);
  await send();
  const retry = await send();
  const events = retry.text.trim().split('\n\n').map((raw) => JSON.parse(raw.replace(/^data: /, '')));
  expect(events.map((event) => event.type)).toEqual(['user', 'done']);
  expect(await database.chatMessage.count({ where: { brandId: brand.id, role: 'user' } })).toBe(1);
  expect(await database.chatMessage.count({ where: { brandId: brand.id, role: 'assistant', cardId: null } })).toBe(1);
});

test('settled cards name who acted, messages name their author, and the thread carries brand and balance', async () => {
  const { brand, agent } = await owner();
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 120, balanceAfter: 120 } });
  const card = (await agent.get(`/api/v1/brands/${brand.id}/chat`)).body.messages[0].card;
  const settled = actionCardSchema.parse((await act(agent, card.id, { action: 'primary', data: { links: ['https://facebook.com/quan'] } }).expect(200)).body);
  expect(settled.result.actedBy).toBe('Chủ quán');
  await agent.post(`/api/v1/brands/${brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Chào' }).expect(200);
  const thread = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`)).body);
  expect(thread).toMatchObject({ brandName: 'Quán thử', balance: 120 });
  const mine = thread.messages.find((message) => message.role === 'user');
  expect(mine).toMatchObject({ author: 'Chủ quán', mine: true });
  const billing = await agent.get(`/api/v1/brands/${brand.id}/billing`).expect(200);
  expect(billing.body.balance).toBe(120);
});

/** Adds a pending card of the given kind to a brand, the way later steps of the team will. */
async function card(brandId, kind, body = {}) {
  return database.actionCard.create({ data: { brandId, kind, payload: { title: kind, body }, expiresAt: new Date(Date.now() + 3_600_000) } });
}

test('each card checks what its primary button carries', async () => {
  const { brand, agent } = await owner();
  await agent.get(`/api/v1/brands/${brand.id}/chat`);
  const metrics = await card(brand.id, 'metrics_request');
  await act(agent, metrics.id, { action: 'primary', data: { likes: 3 } }).expect(400);
  const saved = await act(agent, metrics.id, { action: 'primary', data: { views: '1200', likes: 30 } }).expect(200);
  expect(saved.body.result.data).toEqual({ views: 1200, likes: 30, comments: 0, shares: 0, saves: 0 });

  const publish = await card(brand.id, 'publish_pack', { caption: 'x', hashtags: [], suggestedAt: '11:30' });
  await act(agent, publish.id, { action: 'primary', data: { postUrl: 'javascript:alert(1)' } }).expect(400);
  expect((await act(agent, publish.id, { action: 'primary', data: {} }).expect(200)).body.result.data).toEqual({ postUrl: null });

  const question = await card(brand.id, 'question', { question: 'Giờ đông?', options: ['Trưa'] });
  await act(agent, question.id, { action: 'primary', data: { answer: '  ' } }).expect(400);
  await act(agent, question.id, { action: 'primary', data: { answer: 'Trưa' } }).expect(200);

  const review = await card(brand.id, 'asset_review', { caption: 'x', checks: [], revisionsLeft: 1 });
  await act(agent, review.id, { action: 'secondary' }).expect(400);
  expect((await act(agent, review.id, { action: 'secondary', note: 'Đổi nhạc nền' }).expect(200)).body.result.note).toBe('Đổi nhạc nền');
});

test('a budget card tops up the credit book once, even when clicked twice', async () => {
  const { brand, agent } = await owner();
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 300, balanceAfter: 300 } });
  const budget = await card(brand.id, 'budget_raise', { need: 400, have: 300 });
  await act(agent, budget.id, { action: 'primary', data: { credits: 10 } }).expect(400);
  await Promise.all([
    act(agent, budget.id, { action: 'primary', data: { credits: 100 } }, 'key-topup-one').expect(200),
    act(agent, budget.id, { action: 'primary', data: { credits: 100 } }, 'key-topup-two').expect(200),
  ]);
  const billing = await agent.get(`/api/v1/brands/${brand.id}/billing`).expect(200);
  expect(billing.body.balance).toBe(400);
  expect(billing.body.entries.filter((entry) => entry.type === 'topup')).toHaveLength(2);
});

test('blank required numbers are rejected instead of read as zero', async () => {
  const { brand, agent } = await owner();
  const metrics = await card(brand.id, 'metrics_request');
  await act(agent, metrics.id, { action: 'primary', data: { views: '' } }).expect(400);
  const budget = await card(brand.id, 'budget_raise', { need: 400, have: 300 });
  await act(agent, budget.id, { action: 'primary', data: { credits: '' } }).expect(400);
});

test('polls with `after` return only new messages and changed cards, and never write', async () => {
  const { brand, agent } = await owner();
  const first = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`)).body);
  const cardId = first.messages[0].card.id;
  // Each poll re-reads the 5 s before its cursor (clients dedupe by id), so wait past it, then poll twice.
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const overlap = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).query({ after: first.syncedAt })).body);
  expect(overlap.messages.map((message) => message.id)).toEqual([first.messages[0].id]);
  const quiet = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).query({ after: overlap.syncedAt })).body);
  expect(quiet.messages).toHaveLength(0);
  expect(quiet.cards).toHaveLength(0);

  await act(agent, cardId, { action: 'primary', data: { links: ['https://facebook.com/quan'] } }).expect(200);
  const delta = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).query({ after: quiet.syncedAt })).body);
  expect(delta.cards.map((card) => [card.id, card.state])).toEqual([[cardId, 'confirmed']]);
  expect(delta.messages.map((message) => message.text)).toEqual([expect.stringContaining('Đội đang đọc link')]);

  const pending = await card(brand.id, 'question', { question: 'x', options: [] });
  await database.actionCard.update({ where: { id: pending.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const before = (await database.actionCard.findUnique({ where: { id: pending.id } })).updatedAt;
  await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200);
  await agent.get(`/api/v1/brands/${brand.id}/todos`).expect(200);
  const after = await database.actionCard.findUnique({ where: { id: pending.id } });
  expect(after.state).toBe('pending');
  expect(after.updatedAt).toEqual(before);
}, 15000);

test('the newest page holds 50 messages and `before` walks back through older ones', async () => {
  const { brand, agent } = await owner();
  const base = Date.now() - 120 * 60_000;
  await database.chatMessage.createMany({ data: Array.from({ length: 120 }, (_, index) => ({ brandId: brand.id, role: 'assistant', text: `tin ${index}`, createdAt: new Date(base + index * 60_000) })) });
  const newest = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`)).body);
  expect(newest.messages).toHaveLength(50);
  expect(newest.hasOlder).toBe(true);
  expect(newest.messages.at(-1).text).toBe('tin 119');
  const seen = new Set(newest.messages.map((message) => message.id));
  let page = newest;
  while (page.hasOlder) {
    page = assistantThreadSchema.parse((await agent.get(`/api/v1/brands/${brand.id}/chat`).query({ before: page.messages[0].createdAt })).body);
    for (const message of page.messages) seen.add(message.id);
  }
  expect(seen.size).toBe(120);
});

test('the expiry job settles overdue cards in one pass', async () => {
  const { brand } = await owner();
  const overdue = await card(brand.id, 'question', { question: 'x', options: [] });
  await database.actionCard.update({ where: { id: overdue.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const fresh = await card(brand.id, 'question', { question: 'y', options: [] });
  const { AssistantService } = require('../dist/modules/assistant/assistant.module');
  await app.get(AssistantService).expireAll();
  expect((await database.actionCard.findUnique({ where: { id: overdue.id } })).state).toBe('expired');
  expect((await database.actionCard.findUnique({ where: { id: fresh.id } })).state).toBe('pending');
});

/** A signed-in staff agent (ops or admin) with a throwaway account. */
async function staff(role = 'ops') {
  const email = `${crypto.randomUUID()}@assistant-staff.example`;
  await database.user.create({ data: { name: 'Nhân viên vận hành', email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return agent;
}

test('the brand overview flags overdue, expired, low balance and quiet brands, and filters by them', async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const { brand: busy } = await owner();
  await database.brand.update({ where: { id: busy.id }, data: { name: `Quán bận ${tag}` } });
  const late = await card(busy.id, 'publish_pack');
  await database.actionCard.update({ where: { id: late.id }, data: { payload: { title: 'x', body: {}, dueAt: new Date(Date.now() - 60_000).toISOString() } } });
  const gone = await card(busy.id, 'question', { question: 'x', options: [] });
  await database.actionCard.update({ where: { id: gone.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
  await card(busy.id, 'budget_raise', { need: 400, have: 0 });
  const quietSince = new Date(Date.now() - 10 * 86_400_000);
  await database.brand.update({ where: { id: busy.id }, data: { createdAt: quietSince } });

  const { brand: calm } = await owner();
  await database.brand.update({ where: { id: calm.id }, data: { name: `Quán ổn ${tag}` } });
  await card(calm.id, 'question', { question: 'y', options: [] });

  const ops = await staff();
  const all = (await ops.get('/api/v1/admin/brands').query({ q: tag, filter: 'all' }).expect(200)).body;
  expect(all.meta).toMatchObject({ total: 2, attention: 1 });
  const [first, second] = all.data;
  expect(first.id).toBe(busy.id);
  expect(first).toMatchObject({ pending: 2, overdue: 1, expiredRecent: 1, attention: ['overdue', 'expired', 'low_balance', 'inactive'] });
  expect(second).toMatchObject({ id: calm.id, pending: 1, attention: [] });

  const flagged = (await ops.get('/api/v1/admin/brands').query({ q: tag, filter: 'attention' }).expect(200)).body;
  expect(flagged.data.map((row) => row.id)).toEqual([busy.id]);
  const past = (await ops.get('/api/v1/admin/brands').query({ q: tag, page: 5 }).expect(200)).body;
  expect(past).toMatchObject({ data: [], meta: { total: 2 } });
  // A wildcard in the search is matched literally.
  expect((await ops.get('/api/v1/admin/brands').query({ q: '%' }).expect(200)).body.data).toHaveLength(0);
});

test('only ops and admin see the overview, and opening a brand is written to the audit log', async () => {
  const { brand, agent } = await owner();
  await agent.get('/api/v1/admin/brands').expect(403);
  await agent.get(`/api/v1/admin/brands/${brand.id}`).expect(403);

  const admin = await staff('admin');
  const [opened] = await Promise.all([1, 2].map(async () => (await admin.get(`/api/v1/admin/brands/${brand.id}`).expect(200)).body));
  expect(opened).toMatchObject({ id: brand.id, ownerName: 'Chủ quán', stage: 'profile' });
  const trail = await database.auditEvent.findMany({ where: { entity: 'brand', entityId: brand.id } });
  expect(trail.map((event) => event.to)).toEqual(['conversation_viewed']); // two loads at once, one entry
  await admin.get(`/api/v1/admin/brands/${crypto.randomUUID()}`).expect(404);

  // Staff read the thread but never act or post for the brand.
  const thread = assistantThreadSchema.parse((await admin.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body);
  expect(thread.canWrite).toBe(false);
  const pending = await card(brand.id, 'question', { question: 'x', options: [] });
  await act(admin, pending.id, { action: 'secondary' }).expect(403);
});

/** A plan for the Vietnam week holding `at`, with one item and (optionally) its content. */
async function plannedPost(brandId, at, { type = 'video', channel = 'tiktok', status = 'running', content } = {}) {
  const local = new Date(at.getTime() + 7 * 3_600_000);
  const monday = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - ((local.getUTCDay() + 6) % 7)));
  const plan = await database.plan.upsert({
    where: { brandId_weekStart: { brandId, weekStart: monday } }, update: {}, create: { brandId, weekStart: monday, status },
  });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type, channel, scheduledAt: at, topic: `Bài ${type}`, estimateCredits: 20 } });
  const made = content ? await database.content.create({ data: { brandId, planItemId: item.id, ...content } }) : null;
  return { plan, item, content: made };
}

test('the week, the plan and the results read from plans, posts and their numbers', async () => {
  const { brand, agent } = await owner();
  const hour = 3_600_000;
  const now = Date.now();
  const posted = await plannedPost(brand.id, new Date(now - 60_000), { content: { status: 'posted', postedAt: new Date(now - 60_000), postUrl: 'https://www.tiktok.com/@quan/video/1' } });
  await database.contentMetric.createMany({ data: [
    { brandId: brand.id, contentId: posted.content.id, checkpointHours: 0, views: 100, likes: 5 },
    { brandId: brand.id, contentId: posted.content.id, checkpointHours: 24, views: 900, likes: 40, comments: 4, shares: 3, saves: 3 },
  ] });
  await plannedPost(brand.id, new Date(now + hour), { type: 'image', channel: 'facebook', content: { status: 'review' } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'charge', credits: -20, balanceAfter: 0 } });

  const week = (await agent.get(`/api/v1/brands/${brand.id}/week`).expect(200)).body;
  expect(week).toMatchObject({ posted: 1, views: 900, engagement: 50, creditsUsed: 20 });
  expect(week.planned).toBeGreaterThanOrEqual(1);
  expect(week.days).toHaveLength(7);

  const plan = (await agent.get(`/api/v1/brands/${brand.id}/plans`).query({ week: week.weekStart }).expect(200)).body;
  expect(plan.weekStart).toBe(week.weekStart);
  expect(plan.plan.items.find((item) => item.id === posted.item.id)).toMatchObject({ status: 'posted', postUrl: 'https://www.tiktok.com/@quan/video/1' });
  const empty = (await agent.get(`/api/v1/brands/${brand.id}/plans`).query({ week: '2020-01-08' }).expect(200)).body;
  expect(empty).toMatchObject({ weekStart: '2020-01-06', plan: null });
  await agent.get(`/api/v1/brands/${brand.id}/plans`).query({ week: 'tomorrow' }).expect(400);

  const results = (await agent.get(`/api/v1/brands/${brand.id}/results`).query({ days: 7 }).expect(200)).body;
  expect(results.totals).toEqual({ views: 900, engagement: 50, posted: 1, creditsUsed: 20 });
  expect(results.posts[0].checkpoints.map((point) => point?.views ?? null)).toEqual([100, 900, null, null]);
  await agent.get(`/api/v1/brands/${brand.id}/results`).query({ days: 12 }).expect(400);

  const other = await owner();
  await other.agent.get(`/api/v1/brands/${brand.id}/week`).expect(404);
  await other.agent.get(`/api/v1/brands/${brand.id}/results`).expect(404);
});

test('settling a publish pack marks its post as posted, and a metrics card stores the numbers once per checkpoint', async () => {
  const { brand, agent } = await owner();
  await agent.get(`/api/v1/brands/${brand.id}/chat`);
  const { content } = await plannedPost(brand.id, new Date(), { content: { status: 'approved' } });
  const pack = await card(brand.id, 'publish_pack', { caption: 'Món mới', hashtags: [], suggestedAt: '11:30', contentId: content.id });
  await act(agent, pack.id, { action: 'primary', data: { postUrl: 'https://www.tiktok.com/@quan/video/2' } }).expect(200);
  expect(await database.content.findUnique({ where: { id: content.id } })).toMatchObject({ status: 'posted', postUrl: 'https://www.tiktok.com/@quan/video/2' });

  for (const views of [300, 999]) {
    const ask = await card(brand.id, 'metrics_request', { contentId: content.id, checkpointHours: 24 });
    await act(agent, ask.id, { action: 'primary', data: { views, likes: '' } }).expect(200);
  }
  const rows = await database.contentMetric.findMany({ where: { contentId: content.id } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ checkpointHours: 24, views: 999, likes: 0, source: 'manual' });

  // A card pointing at another brand's post changes nothing there.
  const other = await owner();
  const foreign = await plannedPost(other.brand.id, new Date(), { content: { status: 'approved' } });
  const sneaky = await card(brand.id, 'publish_pack', { caption: 'x', hashtags: [], suggestedAt: 'x', contentId: foreign.content.id });
  await act(agent, sneaky.id, { action: 'primary', data: {} }).expect(200);
  expect((await database.content.findUnique({ where: { id: foreign.content.id } })).status).toBe('approved');
});

test('only the brand deletes its lessons, and expired ones are not shown', async () => {
  const { brand, agent } = await owner();
  const later = new Date(Date.now() + 86_400_000);
  const kept = await database.brandLesson.create({ data: { brandId: brand.id, text: 'Video ngắn được xem nhiều hơn.', basedOnPosts: 5, expiresAt: later } });
  await database.brandLesson.create({ data: { brandId: brand.id, text: 'Cũ', basedOnPosts: 5, expiresAt: new Date(Date.now() - 1000) } });
  expect((await agent.get(`/api/v1/brands/${brand.id}/results`).expect(200)).body.lessons.map((lesson) => lesson.id)).toEqual([kept.id]);

  const other = await owner();
  await other.agent.delete(`/api/v1/lessons/${kept.id}`).set('Origin', config.WEB_ORIGIN).expect(404);
  await (await staff('ops')).delete(`/api/v1/lessons/${kept.id}`).set('Origin', config.WEB_ORIGIN).expect(403);
  await agent.delete(`/api/v1/lessons/${kept.id}`).set('Origin', config.WEB_ORIGIN).expect(204);
  expect(await database.brandLesson.count({ where: { id: kept.id } })).toBe(0);
});

/** A ready file in storage, as an upload would leave it. */
async function storedFile(ownerId, bytes, mime) {
  const storageKey = `test-${crypto.randomUUID()}`;
  const { writeFile, mkdir } = require('node:fs/promises');
  await mkdir(storage, { recursive: true });
  await writeFile(join(storage, storageKey), bytes);
  return database.file.create({ data: { ownerId, storageKey, purpose: 'content', mime, size: bytes.length, status: 'ready' } });
}

test('contents and the library list media with signed links, and cards about a post carry its media', async () => {
  const { brand, agent } = await owner();
  await agent.get(`/api/v1/brands/${brand.id}/chat`);
  const member = await database.brandMember.findFirst({ where: { brandId: brand.id } });
  const video = await storedFile(member.userId, Buffer.alloc(4000, 7), 'video/mp4');
  const poster = await storedFile(member.userId, Buffer.alloc(300, 1), 'image/jpeg');
  const { content } = await plannedPost(brand.id, new Date(), { content: { status: 'review', caption: 'Bánh cuốn nóng', hashtags: ['#banhcuon'], checks: ['Giá khớp menu'] } });
  await database.contentAsset.create({ data: { brandId: brand.id, contentId: content.id, kind: 'video', fileId: video.id, posterFileId: poster.id, durationSec: 12, width: 540, height: 960 } });
  await plannedPost(brand.id, new Date(Date.now() - 86_400_000), { content: { status: 'posted', postedAt: new Date(Date.now() - 86_400_000) } });
  await database.libraryItem.create({ data: { brandId: brand.id, kind: 'image', title: 'Mặt tiền', fileId: poster.id, width: 800, height: 1000, labels: ['Quán'] } });
  const review = await card(brand.id, 'asset_review', { caption: 'x', checks: [], revisionsLeft: 2, contentId: content.id });

  const list = (await agent.get(`/api/v1/brands/${brand.id}/contents`).expect(200)).body;
  expect(list.counts).toMatchObject({ all: 2, review: 1, posted: 1 });
  const shown = list.data.find((item) => item.id === content.id);
  expect(shown).toMatchObject({ status: 'review', caption: 'Bánh cuốn nóng', hashtags: ['#banhcuon'], checks: ['Giá khớp menu'], cardId: review.id });
  expect(shown.media[0]).toMatchObject({ kind: 'video', durationSec: 12, width: 540 });
  expect((await agent.get(`/api/v1/brands/${brand.id}/contents`).query({ status: 'posted' }).expect(200)).body.data).toHaveLength(1);
  await agent.get(`/api/v1/brands/${brand.id}/contents`).query({ status: 'secret' }).expect(400);

  // The link stays the same between two reads, so the browser can cache the file, and it answers byte ranges for seeking.
  const again = (await agent.get(`/api/v1/brands/${brand.id}/contents`).expect(200)).body.data.find((item) => item.id === content.id);
  expect(again.media[0].url).toBe(shown.media[0].url);
  const path = new URL(shown.media[0].url).pathname + new URL(shown.media[0].url).search;
  const part = await api.get(path).set('Range', 'bytes=100-199').expect(206);
  expect(part.headers['content-range']).toBe('bytes 100-199/4000');
  expect(part.body.length ?? Buffer.byteLength(part.text ?? '')).toBe(100);
  await api.get(path.replace(/signature=[a-f0-9]+/, `signature=${'0'.repeat(64)}`)).expect(404);

  const library = (await agent.get(`/api/v1/brands/${brand.id}/library`).query({ kind: 'image' }).expect(200)).body;
  expect(library.counts).toEqual({ all: 1, video: 0, image: 1 });
  expect(library.data[0]).toMatchObject({ title: 'Mặt tiền', labels: ['Quán'], media: { kind: 'image', posterUrl: null } });

  const thread = (await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body;
  expect(thread.messages.length).toBeGreaterThan(0);
  const polled = (await agent.get(`/api/v1/brands/${brand.id}/chat`).query({ after: new Date(Date.now() - 60_000).toISOString() }).expect(200)).body;
  expect(polled.cards.find((item) => item.id === review.id).media[0].kind).toBe('video');

  const other = await owner();
  await other.agent.get(`/api/v1/brands/${brand.id}/contents`).expect(404);
  await other.agent.get(`/api/v1/brands/${brand.id}/library`).expect(404);
});

test('the chat words a spa by its services and a shop by its products', async () => {
  const { brand, agent } = await owner();
  const kind = async (industry) => {
    await database.brand.update({ where: { id: brand.id }, data: { industry } });
    return (await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body.usualKind;
  };
  expect(await kind('beauty')).toBe('service');
  expect(await kind('fashion')).toBe('product');
});
