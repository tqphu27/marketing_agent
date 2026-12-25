require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const { PostReminders } = require('../dist/modules/assistant/post-reminders');
const { weekStartOf } = require('../dist/modules/assistant/week');

jest.setTimeout(40_000);

let app;
let config;
let database;

const idea = { topic: 'Tráng bánh theo mẻ nhỏ', keyMessage: 'Tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.' };
const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh. Hôm ấy, một khách ngồi gần bếp khen chiếc bánh còn nghi ngút khói.';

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
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.video_workflow') AND state = 'created'`;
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
  const email = `${randomUUID()}@post-reminders.test`;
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

async function ownerBrand() {
  const owner = await signIn('brand_owner', 'Chị Mai');
  const brand = await database.brand.create({ data: { name: 'Bếp Mộc', industry: 'fnb', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  const branch = await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' } });
  const menu = await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn nóng', priceVnd: 39000 } });
  return { ...owner, brand, branch, menu };
}

const hours = (count) => new Date(Date.now() + count * 3_600_000);
const remind = (now) => app.get(PostReminders).run(now);

/** A post handed over, planned at `at`. The time is set last, so the minute's own run never meets it half made. */
async function delivered(brandId, status, at, topic = 'Tráng bánh theo mẻ nhỏ') {
  const weekStart = new Date(`${weekStartOf(at)}T00:00:00Z`);
  const plan = await database.plan.upsert({ where: { brandId_weekStart: { brandId, weekStart } }, create: { brandId, weekStart, status: 'approved' }, update: {} });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: at, status: 'approved' } });
  const content = await database.content.create({ data: { brandId, planItemId: item.id, status, caption: 'Bánh nóng tới bàn', hashtags: ['#banhcuon'] } });
  return { item, content };
}
const packs = (brandId) => database.actionCard.findMany({ where: { brandId, kind: 'publish_pack' }, orderBy: { createdAt: 'asc' } });
const says = (brandId, text) => database.chatMessage.findMany({ where: { brandId, role: 'assistant', text: { contains: text } } });

test('at its time an approved post is brought up once: in the chat, on a card to do and in the notifications', async () => {
  const { agent, brand, user } = await ownerBrand();
  const { item, content } = await delivered(brand.id, 'approved', hours(2));
  await remind(hours(1));
  expect(await packs(brand.id)).toHaveLength(0);
  await Promise.all([remind(hours(3)), remind(hours(3))]);
  await remind(hours(4));
  const [pack, ...more] = await packs(brand.id);
  expect(more).toHaveLength(0);
  expect(pack.payload.body).toMatchObject({ contentId: content.id, caption: 'Bánh nóng tới bàn', hashtags: ['#banhcuon'] });
  expect(await says(brand.id, 'đã tới giờ đăng')).toMatchObject([{ cardId: pack.id, subjectId: item.id }]);
  expect((await agent.get(`/api/v1/brands/${brand.id}/todos?limit=5`).expect(200)).body.data).toMatchObject([{ cardId: pack.id, kind: 'publish_pack' }]);
  // Read from the queue: the shared test database may hold a long line of older notices ahead of this one.
  const notices = await database.$queryRaw`SELECT data FROM pgboss.job WHERE name = 'notifications.deliver' AND data->>'userId' = ${user.id}`;
  expect(notices).toMatchObject([{ data: { type: 'post.due', payload: { brandId: brand.id, postId: item.id } } }]);

  await act(agent, pack, 'primary', { postUrl: 'https://www.tiktok.com/@quan/video/1' }).expect(200);
  await remind(hours(48));
  expect(await packs(brand.id)).toHaveLength(1);
});

test('a waiting pack is reused; "Nhắc lại sau" reminds once more a day later; a post moved is reminded at its new time', async () => {
  const { agent, brand } = await ownerBrand();
  const { item, content } = await delivered(brand.id, 'approved', hours(2));
  const url = `/brands/${brand.id}/contents/${content.id}/publish-pack`;
  const { cardId } = (await post(agent, url, {}).expect(200)).body;
  await remind(hours(3));
  expect(await packs(brand.id)).toHaveLength(1);
  expect(await says(brand.id, 'đã tới giờ đăng')).toMatchObject([{ cardId: null, action: { type: 'open_card', cardId } }]);

  await act(agent, { id: cardId }, 'secondary').expect(200);
  await remind(hours(20));
  expect(await packs(brand.id)).toHaveLength(1);
  await remind(hours(25));
  await remind(hours(26));
  expect(await packs(brand.id)).toHaveLength(2);
  expect(await says(brand.id, 'Đội nhắc lại')).toHaveLength(1);

  await database.planItem.update({ where: { id: item.id }, data: { scheduledAt: hours(50) } });
  await remind(hours(49));
  expect(await says(brand.id, 'đã tới giờ đăng')).toHaveLength(2);
  await remind(hours(51));
  expect(await says(brand.id, 'đã tới giờ đăng')).toHaveLength(3);
});

test('a pack that ran out is opened again by a member, not by others, and not for a post already up or not approved', async () => {
  const { agent, brand } = await ownerBrand();
  const { content } = await delivered(brand.id, 'approved', hours(2));
  const url = `/brands/${brand.id}/contents/${content.id}/publish-pack`;
  await remind(hours(3));
  const [old] = await packs(brand.id);
  await database.actionCard.update({ where: { id: old.id }, data: { state: 'expired' } });
  await post((await signIn('admin')).agent, url, {}).expect(403);
  await post((await ownerBrand()).agent, url, {}).expect(404);
  const { cardId } = (await post(agent, url, {}).expect(200)).body;
  expect(cardId).not.toBe(old.id);
  expect((await post(agent, url, {}).expect(200)).body.cardId).toBe(cardId);
  await database.content.update({ where: { id: content.id }, data: { status: 'review' } });
  await database.actionCard.updateMany({ where: { brandId: brand.id }, data: { state: 'expired' } });
  await post(agent, url, {}).expect(422);
  await database.content.update({ where: { id: content.id }, data: { status: 'posted' } });
  await post(agent, url, {}).expect(422);
});

test('a post not approved yet is brought up once within 12 hours of its time, on the card already waiting or a new one', async () => {
  const { agent, brand, menu, branch } = await ownerBrand();
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  await post(agent, `/brands/${brand.id}/ideas`, { ...idea, menuItemId: menu.id, branchId: branch.id, story }).expect(201);
  await act(agent, await pending(brand.id, 'plan_review'), 'primary').expect(200);
  const review = await pending(brand.id, 'asset_review');
  const item = await database.planItem.findFirstOrThrow({ where: { brandId: brand.id } });
  const plus = (count) => new Date(item.scheduledAt.getTime() + count * 3_600_000);
  await remind(plus(-13));
  expect(await says(brand.id, 'mà chưa được duyệt')).toHaveLength(0);
  await Promise.all([remind(plus(-11)), remind(plus(-11))]);
  await remind(plus(-1));
  expect(await says(brand.id, 'mà chưa được duyệt')).toMatchObject([{ cardId: null, action: { type: 'open_card', cardId: review.id } }]);
  expect(await packs(brand.id)).toHaveLength(0);

  // Its card ran out, and the post was moved: a new card this time.
  await database.actionCard.update({ where: { id: review.id }, data: { state: 'expired' } });
  await database.planItem.update({ where: { id: item.id }, data: { scheduledAt: plus(24) } });
  await remind(plus(14));
  const again = await pending(brand.id, 'asset_review');
  expect(again.id).not.toBe(review.id);
  await act(agent, again, 'primary').expect(200);
  expect(await database.content.findFirstOrThrow({ where: { brandId: brand.id } })).toMatchObject({ status: 'approved' });
  // Approved late: the pack comes as soon as the time has passed.
  await remind(plus(25));
  expect(await packs(brand.id)).toHaveLength(1);
});

test('numbers are typed in on a posted post itself, without the chat or a model', async () => {
  const { agent, brand } = await ownerBrand();
  const { content } = await delivered(brand.id, 'approved', hours(-30));
  const url = `/brands/${brand.id}/contents/${content.id}/metrics`;
  const rows = () => database.contentMetric.findMany({ where: { contentId: content.id } });
  await post(agent, url, { views: 10 }, randomUUID()).expect(422);
  await database.content.update({ where: { id: content.id }, data: { status: 'posted', postedAt: hours(-25) } });
  await post(agent, url, { likes: 3 }, randomUUID()).expect(400);
  await post(agent, url, { views: '' }, randomUUID()).expect(400);
  await post((await signIn('admin')).agent, url, { views: 10 }, randomUUID()).expect(403);
  await post((await ownerBrand()).agent, url, { views: 10 }, randomUUID()).expect(404);

  const key = randomUUID();
  await post(agent, url, { views: '1200', likes: 30 }, key).expect(204);
  await post(agent, url, { views: '1200', likes: 30 }, key).expect(204);
  expect(await rows()).toMatchObject([{ checkpointHours: 24, views: 1200, likes: 30, comments: 0, source: 'manual' }]);
  const cards = () => database.actionCard.findMany({ where: { brandId: brand.id, kind: 'metrics_request' } });
  expect(await cards()).toMatchObject([{ state: 'confirmed', payload: { body: { contentId: content.id, checkpointHours: 24 } } }]);
  expect(await says(brand.id, 'Số liệu bạn vừa nhập')).toHaveLength(1);

  // Sent again later: a box left empty keeps the number on file.
  await post(agent, url, { views: 2000 }, randomUUID()).expect(204);
  expect(await rows()).toMatchObject([{ views: 2000, likes: 30 }]);
});
