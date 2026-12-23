require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const { spread, pickWeek } = require('../dist/modules/assistant/idea-bank');
const { sendWeekCard } = require('../dist/modules/assistant/week-card');
const { addDays, vnDate, weekStartOf } = require('../dist/modules/assistant/week');
const { MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');

jest.setTimeout(40_000);

let app;
let config;
let database;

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
  // Brands left switched on by earlier runs would all be drafted here, ahead of this run's own.
  await database.brand.updateMany({ where: { autoPlanWeeksAt: { not: null } }, data: { autoPlanWeeksAt: null, autoPlanWeeksById: null } });
});

afterAll(async () => {
  // Posts these tests start without waiting for them would hold up the next file: the worker takes one job every two seconds.
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.video_workflow', 'assistant.week_draft', 'assistant.plan_auto_approve') AND state = 'created'`;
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
const act = (agent, card, action, rest = {}) => post(agent, `/cards/${card.id}/act`, { action, ...rest }, randomUUID());
const pending = (brandId, kind) => until(() => database.actionCard.findFirst({ where: { brandId, kind, state: 'pending' } }), `thẻ ${kind}`);
const nextMonday = () => addDays(weekStartOf(new Date()), 7);

async function ownerBrand() {
  const owner = await signIn('brand_owner', 'Chị Mai');
  const brand = await database.brand.create({ data: { name: 'Bếp Mộc', industry: 'fnb', members: { create: { userId: owner.user.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật', areaCode: 'hcm' } });
  for (const name of ['Bánh cuốn nóng', 'Cơm thịt kho']) await database.menuItem.create({ data: { brandId: brand.id, name, priceVnd: 39000 } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  return { ...owner, brand, url: `/brands/${brand.id}/week-drafts` };
}
const items = (brandId) => database.planItem.findMany({ where: { brandId }, orderBy: { scheduledAt: 'asc' }, include: { idea: true } });

test('a week picks varied ideas, the kept one first, and spreads over the free days', () => {
  const row = (id, menuItemId, angle, rest = {}) => ({ id, menuItemId, angle, materialKey: null, kept: false, ...rest });
  const week = pickWeek([row('1', 'a', 'why'), row('2', 'a', 'craft'), row('3', 'b', 'why'), row('4', 'b', 'people'), row('5', 'a', 'why', { kept: true })], 3);
  expect(week.map((idea) => idea.id)).toEqual(['5', '4', '2']);
  const days = ['1', '2', '3', '4', '5', '6', '7'];
  expect(spread(days, 3)).toEqual(['1', '4', '7']);
  expect(spread(days, 1)).toEqual(['4']);
  expect(spread(['1', '2'], 5)).toEqual(['1', '2']);
});

test('a week is drafted once, sent as one card, and approving it starts only the posts kept; nothing is charged', async () => {
  const { agent, brand, url } = await ownerBrand();
  const weekStart = nextMonday();
  const asked = (await post(agent, url, { weekStart, count: 3 }).expect(200)).body;
  expect(asked).toMatchObject({ status: 'drafting', already: false, weekStart, count: 3 });
  expect((await post(agent, url, { weekStart }).expect(200)).body).toMatchObject({ status: 'drafting', already: true });
  const card = await pending(brand.id, 'week_review');
  const { posts, balance } = card.payload.body;
  expect(posts).toHaveLength(3);
  expect(balance).toBe(100);
  expect(new Set(posts.map((row) => vnDate(new Date(row.at)))).size).toBe(3);
  expect(posts.every((row) => weekStartOf(new Date(row.at)) === weekStart)).toBe(true);
  expect(new Set(posts.map((row) => row.about)).size).toBe(2);
  expect(new Set(posts.map((row) => row.angle)).size).toBe(3);
  expect(posts.map((row) => row.topic).join()).not.toMatch(/\d+k|đồng/);
  expect(await database.actionCard.count({ where: { brandId: brand.id, kind: 'plan_review' } })).toBe(0);
  expect((await post(agent, url, { weekStart, note: 'ưu tiên bánh cuốn' }).expect(200)).body).toMatchObject({ status: 'waiting', cardId: card.id });
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).payload.body.draftNote).toBe('ưu tiên bánh cuốn');

  await act(agent, card, 'primary', { data: { drop: posts.map((row) => row.postId) } }).expect(400);
  await act(agent, card, 'primary', { data: { drop: [posts[0].postId] } }).expect(200);
  const after = await items(brand.id);
  expect(after.map((row) => row.status)).toEqual(['cancelled', 'approved', 'approved']);
  expect(await database.jobRun.count({ where: { brandId: brand.id, kind: 'script_write' } })).toBe(2);
  expect(await database.creditLedger.count({ where: { accountId: brand.id, type: 'charge' } })).toBe(0);
  expect(await database.plan.findFirstOrThrow({ where: { brandId: brand.id } })).toMatchObject({ status: 'approved' });
});

test('a post moved or cancelled elsewhere changes the waiting week card, and the last one closes it', async () => {
  const { agent, brand, url } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  const card = await pending(brand.id, 'week_review');
  const [first, second] = card.payload.body.posts;
  const read = () => database.actionCard.findUniqueOrThrow({ where: { id: card.id } });
  await post(agent, `/brands/${brand.id}/posts/${first.postId}/move`, { day: vnDate(new Date(first.at)), time: '11:00' }).expect((res) => expect(res.status).toBeLessThan(300));
  expect((await read()).payload.body.posts[0].at).toBe(new Date(`${vnDate(new Date(first.at))}T11:00:00+07:00`).toISOString());
  await post(agent, `/brands/${brand.id}/posts/${first.postId}/cancel`, { delivered: false });
  expect((await read()).payload.body.posts.map((row) => row.postId)).toEqual([second.postId]);
  await post(agent, `/brands/${brand.id}/posts/${second.postId}/cancel`, { delivered: false });
  expect((await read()).state).toBe('expired');
});

test('"Soạn lại" drops the draft and writes a new one that follows the note; dropped topics do not return', async () => {
  const { agent, brand, url, user } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  const card = await pending(brand.id, 'week_review');
  await database.brandMaterial.create({ data: { brandId: brand.id, key: 'story.1', text: story, confirmedById: user.id } });
  const client = app.get(MODEL_CLIENT);
  await database.aiRoute.create({ data: { task: 'idea_suggest', scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: user.id } });
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  const complete = jest.spyOn(client, 'complete').mockImplementation(async (input) => {
    if (input.task !== 'idea_suggest') throw new Error('Không dùng trong test này.');
    return { data: { ideas: [
      { dish: 1, topic: 'Mâm bánh cho khách đoàn', keyMessage: 'Khách đi đông được dọn chung một mâm.', story: 1, angle: 'people' },
      { dish: 2, topic: 'Nồi cơm buổi trưa cuối tuần', keyMessage: 'Cơm thịt kho nấu cho nhóm khách ghé cuối tuần.', story: 0, angle: 'behind' },
    ] }, usage: {} };
  });
  try {
    await act(agent, card, 'secondary').expect(400);
    await act(agent, card, 'secondary', { note: 'cuối tuần có khách đoàn' }).expect(200);
    const again = await until(() => database.actionCard.findFirst({ where: { brandId: brand.id, kind: 'week_review', state: 'pending' } }), 'thẻ tuần mới');
    expect(again.payload.body.note).toBeUndefined();
    expect(again.payload.body.posts.map((row) => row.topic).sort()).toEqual(['Mâm bánh cho khách đoàn', 'Nồi cơm buổi trưa cuối tuần']);
    expect(again.payload.body.posts.find((row) => row.topic.startsWith('Mâm'))).toMatchObject({ hasStory: true, angle: 'people' });
    expect(complete.mock.calls.map(([input]) => input).find((input) => input.task === 'idea_suggest').prompt).toContain('cuối tuần có khách đoàn');
    const all = await items(brand.id);
    expect(all.filter((row) => row.status === 'cancelled')).toHaveLength(2);
    expect(all.filter((row) => row.status === 'review')).toHaveLength(2);
  } finally { jest.restoreAllMocks(); }
});

test('the idea bank is shown to members, who keep or drop ideas; staff and strangers cannot change it', async () => {
  const { agent, brand, url } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 1 }).expect(200);
  await pending(brand.id, 'week_review');
  const path = `/brands/${brand.id}/idea-bank`;
  const ideas = (await agent.get(`/api/v1${path}`).expect(200)).body.data;
  expect(ideas.length).toBeGreaterThanOrEqual(2);
  await post(agent, `${path}/${ideas[1].id}`, { status: 'kept' }).expect(204);
  await post(agent, `${path}/${ideas[0].id}`, { status: 'dropped' }).expect(204);
  const left = (await agent.get(`/api/v1${path}`).expect(200)).body.data;
  expect(left[0]).toMatchObject({ id: ideas[1].id, status: 'kept' });
  expect(left.some((idea) => idea.id === ideas[0].id)).toBe(false);
  const used = await database.ideaBankItem.findFirstOrThrow({ where: { brandId: brand.id, status: 'used' } });
  await post(agent, `${path}/${used.id}`, { status: 'new' }).expect(404);
  const [admin, stranger] = [await signIn('admin'), await signIn('brand_owner')];
  await post(admin.agent, `${path}/${ideas[1].id}`, { status: 'new' }).expect(403);
  await stranger.agent.get(`/api/v1${path}`).expect((res) => expect([403, 404]).toContain(res.status));
  await post(admin.agent, url, {}).expect(403);

  const empty = await database.brand.create({ data: { name: 'Mới', industry: 'fnb', members: { create: { userId: stranger.user.id, role: 'brand_owner' } } } });
  expect((await post(stranger.agent, `/brands/${empty.id}/week-drafts`, {}).expect(422)).body.error.code).toBe('DISH_NEEDED');
  expect((await post(agent, url, { weekStart: addDays(nextMonday(), -14) }).expect(422)).body.error.code).toBe('INVALID_WEEK');
});

test('an expired week card comes back with the same posts; a plan held by staff does not hold up the others', async () => {
  const { agent, brand, url } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  const card = await pending(brand.id, 'week_review');
  const draft = await database.weekDraft.findFirstOrThrow({ where: { brandId: brand.id } });
  expect(draft).toMatchObject({ status: 'sent', cardId: card.id });
  // An expired card: asking again brings the same posts back instead of drafting others.
  await database.actionCard.update({ where: { id: card.id }, data: { state: 'expired' } });
  const back = (await post(agent, url, { weekStart: nextMonday() }).expect(200)).body;
  expect(back).toMatchObject({ status: 'waiting', already: true, count: 2 });
  expect(back.cardId).not.toBe(card.id);
  const [held, fine] = await items(brand.id);

  // As if one plan had stopped for staff to look at: the card goes out with the other.
  await database.planItem.delete({ where: { id: held.id } });
  await database.weekDraft.update({ where: { id: draft.id }, data: { status: 'planned' } });
  expect(await database.$transaction((tx) => sendWeekCard(tx, draft.id, 24))).toBeNull();
  await database.jobRun.updateMany({ where: { ideaId: held.ideaId }, data: { state: 'needs_review' } });
  const sent = await database.$transaction((tx) => sendWeekCard(tx, draft.id, 24));
  expect(sent.payload.body.posts.map((row) => row.postId)).toEqual([fine.id]);
  expect(await database.$transaction((tx) => sendWeekCard(tx, draft.id, 24))).toBeNull();
});

test('without a model a week follows the confirmed pillars and shares, even with one dish, and the card names them', async () => {
  const { agent, brand, url } = await ownerBrand();
  await database.menuItem.deleteMany({ where: { brandId: brand.id, name: 'Cơm thịt kho' } });
  const pillars = [
    { name: 'Mẻ bánh mới', percent: 50, purpose: 'Cho thấy bánh nóng', angles: ['tay tráng bánh', 'khói bếp'] },
    { name: 'Chuyện của Mai', percent: 30, purpose: 'Biết ai đứng bếp', angles: ['dậy sớm'] },
    { name: 'Ghé trước giờ làm', percent: 20, purpose: 'Rủ ghé thử', angles: [] },
  ];
  const names = pillars.map((row) => row.name).sort();
  await database.brandStrategySection.create({ data: { brandId: brand.id, section: 'pillars', status: 'confirmed', body: 'Ba trụ cột', data: { pillars }, sources: [] } });
  await post(agent, url, { weekStart: nextMonday(), count: 3, note: 'bám các trụ cột' }).expect(200);
  const card = await pending(brand.id, 'week_review');
  const { posts, note } = card.payload.body;
  expect(posts.map((row) => row.pillar).sort()).toEqual(names);
  const topicOf = (name) => posts.find((row) => row.pillar === name).topic;
  expect(topicOf('Mẻ bánh mới')).toBe('Chuyện tay tráng bánh của quán, qua bánh cuốn nóng');
  expect(topicOf('Chuyện của Mai')).toBe('Chuyện dậy sớm của quán, qua bánh cuốn nóng');
  expect(topicOf('Ghé trước giờ làm')).toMatch(/^Ghé trước giờ làm: .*bánh cuốn nóng/);
  expect(note).toMatch(/chia bài theo các trụ cột/);
  // Drafted again: other topics, still one of each.
  await act(agent, card, 'secondary', { note: 'đổi ý khác giúp mình' }).expect(200);
  const again = await pending(brand.id, 'week_review');
  expect(again.payload.body.posts.map((row) => row.pillar).sort()).toEqual(names);
  expect(again.payload.body.posts.filter((row) => posts.some((old) => old.topic === row.topic))).toEqual([]);
});

test('without confirmed pillars a week is picked by angle as before', async () => {
  const { agent, brand, url } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  const { posts } = (await pending(brand.id, 'week_review')).payload.body;
  expect(posts.map((row) => [row.pillar, Boolean(row.angle)])).toEqual([[null, true], [null, true]]);
});

const turn = (agent, brandId, enabled) => agent.put(`/api/v1/brands/${brandId}/auto-approve`).set('Origin', config.WEB_ORIGIN).send({ enabled });
const settled = (id) => until(() => database.actionCard.findFirst({ where: { id, state: 'confirmed' } }), 'thẻ tự duyệt');
const says = (brandId, text) => until(() => database.chatMessage.findFirst({ where: { brandId, role: 'assistant', text: { contains: text } } }), `tin «${text}»`);
const waitsHandled = (cardId) => until(async () => (await database.$queryRaw`SELECT 1 FROM pgboss.job WHERE name = 'assistant.plan_auto_approve' AND state = 'completed' AND data->>'cardId' = ${cardId}`).length > 0, 'việc tự duyệt chạy xong');
const cardOf = (brandId, kind) => until(() => database.actionCard.findFirst({ where: { brandId, kind } }), `thẻ ${kind}`);

test('"Tự duyệt kế hoạch" is off at first and only the brand owner changes it', async () => {
  const { agent, brand } = await ownerBrand();
  const read = async (who) => (await who.get(`/api/v1/brands/${brand.id}/auto-approve`).expect(200)).body;
  expect(await read(agent)).toEqual({ enabled: false, since: null, canChange: true });
  const member = await signIn('brand_member');
  await turn(member.agent, brand.id, true).expect(404);
  await database.brandMember.create({ data: { brandId: brand.id, userId: member.user.id, role: 'brand_member' } });
  await turn(member.agent, brand.id, true).expect(403);
  await turn((await signIn('admin')).agent, brand.id, true).expect(403);
  const on = (await turn(agent, brand.id, true).expect(200)).body;
  expect(on.enabled).toBe(true);
  expect((await turn(agent, brand.id, true).expect(200)).body.since).toBe(on.since);
  expect(await read(member.agent)).toEqual({ ...on, canChange: false });
  expect((await turn(agent, brand.id, false).expect(200)).body).toMatchObject({ enabled: false, since: null });
  expect(await database.auditEvent.count({ where: { entity: 'brand', entityId: brand.id } })).toBe(2);
});

test('with the switch on a week is approved on its own once, and the chat says what it costs', async () => {
  const { agent, brand, url, user } = await ownerBrand();
  await turn(agent, brand.id, true).expect(200);
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  expect((await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body.working).toBe('plan');
  const card = await settled((await cardOf(brand.id, 'week_review')).id);
  expect(card).toMatchObject({ actedById: user.id, result: { action: 'primary', auto: true } });
  const total = card.payload.body.posts.reduce((sum, row) => sum + row.credits, 0);
  await says(brand.id, `Đội đã tự duyệt kế hoạch 2 bài vì bạn đang bật Tự duyệt kế hoạch, và bắt đầu viết. Tổng cộng ${total} credit`);
  expect((await items(brand.id)).map((row) => row.status)).toEqual(['approved', 'approved']);
  const { working, messages } = (await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body;
  expect(working).toBe('write');
  expect(messages.find((row) => row.card?.id === card.id).card.result).toMatchObject({ label: 'Đã tự duyệt kế hoạch', actedBy: null });

  const { AssistantService } = require('../dist/modules/assistant/assistant.module');
  await Promise.all([app.get(AssistantService).autoApprove(card.id), app.get(AssistantService).autoApprove(card.id), act(agent, card, 'primary', { data: { drop: [] } })]);
  expect(await database.jobRun.count({ where: { brandId: brand.id, kind: 'script_write' } })).toBe(2);
  expect(await database.auditEvent.count({ where: { entity: 'action_card', entityId: card.id, to: 'auto_approved' } })).toBe(1);
  expect(await database.chatMessage.count({ where: { brandId: brand.id, text: { startsWith: 'Đội đã tự duyệt' } } })).toBe(1);
});

test('a single post is approved on its own and charged once; its content still waits for the owner', async () => {
  const { agent, brand } = await ownerBrand();
  await turn(agent, brand.id, true).expect(200);
  const dish = await database.menuItem.findFirstOrThrow({ where: { brandId: brand.id } });
  const branch = await database.branch.findFirstOrThrow({ where: { brandId: brand.id } });
  await post(agent, `/brands/${brand.id}/ideas`, { topic: 'Tráng bánh theo mẻ nhỏ', keyMessage: 'Tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.', menuItemId: dish.id, branchId: branch.id, story }).expect(201);
  const plan = await settled((await cardOf(brand.id, 'plan_review')).id);
  const cost = plan.payload.body.estimateCredits;
  await says(brand.id, `Bài này ${cost} credit, trừ khi giao bài.`);
  const review = await pending(brand.id, 'asset_review');
  expect(await database.creditLedger.findMany({ where: { accountId: brand.id, type: 'charge' } })).toMatchObject([{ credits: -cost, balanceAfter: 100 - cost }]);
  await delay(2500);
  expect(await database.actionCard.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ state: 'pending' });
  expect((await agent.get(`/api/v1/brands/${brand.id}/chat`).expect(200)).body.working).toBeNull();
});

test('credit already promised to approved posts counts: too little left leaves the card waiting, and the owner can still approve', async () => {
  const { agent, brand, url } = await ownerBrand();
  await turn(agent, brand.id, true).expect(200);
  await post(agent, url, { weekStart: nextMonday(), count: 2 }).expect(200);
  await settled((await cardOf(brand.id, 'week_review')).id);
  const spent = (await items(brand.id)).reduce((sum, row) => sum + row.estimateCredits, 0);
  // Enough for the next two on paper, but one credit short once the first two are paid.
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'charge', credits: 0, balanceAfter: spent * 2 - 1, note: 'Số dư cho test', createdAt: new Date() } });
  await post(agent, url, { weekStart: addDays(nextMonday(), 7), count: 2 }).expect(200);
  const card = await pending(brand.id, 'week_review');
  await says(brand.id, `Đội chưa tự duyệt kế hoạch này: cần ${spent} credit, bạn còn dùng được ${spent - 1} credit`);
  expect(await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).toMatchObject({ state: 'pending' });
  expect(await database.planItem.count({ where: { brandId: brand.id, status: 'review' } })).toBe(2);
  await act(agent, card, 'primary', { data: { drop: [] } }).expect(200);
  expect(await database.planItem.count({ where: { brandId: brand.id, status: 'review' } })).toBe(0);
});

test('a plan asked for before the switch was turned on, or an approval that fails, waits for the owner', async () => {
  const { agent, brand, url } = await ownerBrand();
  await post(agent, url, { weekStart: nextMonday(), count: 1 }).expect(200);
  await turn(agent, brand.id, true).expect(200);
  const early = await pending(brand.id, 'week_review');
  await waitsHandled(early.id);
  expect(await database.actionCard.findUniqueOrThrow({ where: { id: early.id } })).toMatchObject({ state: 'pending' });

  const { VideoWorkflow } = require('../dist/modules/assistant/video-workflow');
  const broken = jest.spyOn(app.get(VideoWorkflow), 'approvePlan').mockRejectedValue(new Error('hỏng'));
  try {
    await post(agent, url, { weekStart: addDays(nextMonday(), 7), count: 1 }).expect(200);
    const late = await until(() => database.actionCard.findFirst({ where: { brandId: brand.id, kind: 'week_review', id: { not: early.id } } }), 'thẻ thứ hai');
    await waitsHandled(late.id);
    expect(broken).toHaveBeenCalled();
    expect(await database.actionCard.findUniqueOrThrow({ where: { id: late.id } })).toMatchObject({ state: 'pending', actedById: null });
    expect(await database.jobRun.count({ where: { brandId: brand.id, kind: 'script_write' } })).toBe(0);
  } finally { broken.mockRestore(); }
});

/** Saturday 9:00 in Vietnam, a week from the coming one, so the real hourly run never meets the same week. */
const saturday = () => new Date(`${addDays(weekStartOf(new Date()), 12)}T09:00:00+07:00`);
const autoWeek = () => addDays(weekStartOf(new Date()), 14);
const turnPlan = (agent, brandId, enabled) => agent.put(`/api/v1/brands/${brandId}/auto-plan`).set('Origin', config.WEB_ORIGIN).send({ enabled });
const weekPlans = () => app.get(require('../dist/modules/assistant/week-plans').WeekPlans);
const drafts = (brandId) => database.weekDraft.count({ where: { brandId } });

test('"Tự soạn kế hoạch tuần" is off at first; on, next week is drafted once at the weekend and its card waits for the owner', async () => {
  const { agent, brand } = await ownerBrand();
  expect((await agent.get(`/api/v1/brands/${brand.id}/auto-plan`).expect(200)).body).toEqual({ enabled: false, since: null, canChange: true });
  const member = await signIn('brand_member');
  await database.brandMember.create({ data: { brandId: brand.id, userId: member.user.id, role: 'brand_member' } });
  await turnPlan(member.agent, brand.id, true).expect(403);
  await weekPlans().autoPlan(saturday());
  expect(await drafts(brand.id)).toBe(0);

  expect((await turnPlan(agent, brand.id, true).expect(200)).body.enabled).toBe(true);
  // Friday, and Saturday before 8:00, are too early.
  await weekPlans().autoPlan(new Date(saturday().getTime() - 24 * 3_600_000));
  await weekPlans().autoPlan(new Date(saturday().getTime() - 2 * 3_600_000));
  expect(await drafts(brand.id)).toBe(0);

  await Promise.all([weekPlans().autoPlan(saturday()), weekPlans().autoPlan(saturday())]);
  await weekPlans().autoPlan(new Date(saturday().getTime() + 24 * 3_600_000));
  expect(await drafts(brand.id)).toBe(1);
  const card = await pending(brand.id, 'week_review');
  expect(card.payload.body.posts.every((row) => weekStartOf(new Date(row.at)) === autoWeek())).toBe(true);
  expect(await database.chatMessage.count({ where: { brandId: brand.id, text: { startsWith: 'Đội đang tự soạn' } } })).toBe(1);
  // Dropped by the owner, and the switch turned off and on: still not drafted again for that week.
  for (const row of card.payload.body.posts) await post(agent, `/brands/${brand.id}/posts/${row.postId}/cancel`, { delivered: false });
  await turnPlan(agent, brand.id, false).expect(200);
  await turnPlan(agent, brand.id, true).expect(200);
  await weekPlans().autoPlan(saturday());
  expect(await drafts(brand.id)).toBe(1);
});

test('with both switches on the week drafted at the weekend is approved on its own', async () => {
  const { agent, brand } = await ownerBrand();
  await turn(agent, brand.id, true).expect(200);
  await turnPlan(agent, brand.id, true).expect(200);
  await weekPlans().autoPlan(saturday());
  expect(await settled((await cardOf(brand.id, 'week_review')).id)).toMatchObject({ result: { auto: true } });
  expect((await items(brand.id)).every((row) => row.status === 'approved')).toBe(true);
});

test('a week that has a plan, is being drafted, or belongs to a paused brand is left alone; a profile with no dish is told once', async () => {
  const asked = await ownerBrand();
  await turnPlan(asked.agent, asked.brand.id, true).expect(200);
  await post(asked.agent, asked.url, { weekStart: autoWeek(), count: 1 }).expect(200);
  await weekPlans().autoPlan(saturday());
  expect(await drafts(asked.brand.id)).toBe(1);

  const planned = await ownerBrand();
  await turnPlan(planned.agent, planned.brand.id, true).expect(200);
  const plan = await database.plan.create({ data: { brandId: planned.brand.id, weekStart: new Date(`${autoWeek()}T00:00:00Z`), status: 'approved' } });
  await database.planItem.create({ data: { brandId: planned.brand.id, planId: plan.id, type: 'video', channel: 'tiktok', topic: 'Bài đã hẹn', scheduledAt: new Date(`${autoWeek()}T07:30:00+07:00`), status: 'approved' } });
  await weekPlans().autoPlan(saturday());
  expect(await drafts(planned.brand.id)).toBe(0);

  const paused = await ownerBrand();
  await turnPlan(paused.agent, paused.brand.id, true).expect(200);
  const pause = await database.pipelinePause.create({ data: { scope: 'brand', value: paused.brand.id, reason: 'test', pausedById: paused.user.id } });
  await weekPlans().autoPlan(saturday());
  expect(await drafts(paused.brand.id)).toBe(0);
  await database.pipelinePause.update({ where: { id: pause.id }, data: { resumedAt: new Date() } });
  await weekPlans().autoPlan(new Date(saturday().getTime() + 3_600_000));
  expect(await drafts(paused.brand.id)).toBe(1);

  const empty = await ownerBrand();
  await database.menuItem.deleteMany({ where: { brandId: empty.brand.id } });
  await turnPlan(empty.agent, empty.brand.id, true).expect(200);
  await weekPlans().autoPlan(saturday());
  await weekPlans().autoPlan(saturday());
  expect(await drafts(empty.brand.id)).toBe(0);
  expect(await database.chatMessage.count({ where: { brandId: empty.brand.id, text: { startsWith: 'Đội chưa tự soạn được' } } })).toBe(1);
});
