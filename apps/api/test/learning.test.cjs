require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { LearningLoop } = require('../dist/modules/assistant/learning');
const { StrategyPlans } = require('../dist/modules/assistant/strategy');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { claimsCause, revisionKindsOf } = require('../dist/modules/knowledge/learning-signals');
const { writesFromAllowance } = require('../dist/modules/knowledge/model-allowance');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;
const usage = { model: 'claude-opus-5-6', inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 10, latencyMs: 1 };
/** Stands in for the model. Nothing here calls a real provider. */
const fakeChat = { readyFor: () => true, converse: async () => { throw new Error('Test này chưa đặt câu trả lời.'); } };

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false })
    .overrideProvider(CHAT_MODEL).useValue(fakeChat)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.strategy_draft', 'assistant.lesson_extract', 'assistant.chat_compact') AND state = 'created'`;
  await app?.close();
});

const profile = {
  'goals.goal': 'Có thêm khách buổi sáng', 'usp.products': 'Bánh cuốn nóng', 'usp.usp': 'Tráng bánh theo mẻ nhỏ', 'audience.target': 'Dân văn phòng quanh quán',
  'resources.setting': 'Bếp', 'resources.crew': 'Lan tự quay', 'resources.cast': 'Lan', 'resources.capacity': '4 video mỗi tháng',
};
async function shop({ routes = [], skip = [] } = {}) {
  const email = `${randomUUID()}@learning.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 500, balanceAfter: 500 } });
  await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: brand.id, microUsd: 3_000_000 } });
  for (const [field, text] of Object.entries(profile)) {
    if (!skip.includes(field)) await database.brandAnswer.create({ data: { brandId: brand.id, field, text, source: 'owner', status: 'confirmed', createdById: owner.id } });
  }
  for (const task of routes) await database.aiRoute.create({ data: { task, scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-opus-5-6', effort: 'low', updatedById: owner.id } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}
const base = (sample) => `/api/v1/brands/${sample.brand.id}`;
const post = (sample, path, body = {}, status = 200) => sample.agent.post(base(sample) + path).set('Origin', config.WEB_ORIGIN).send(body).expect(status);
const act = (sample, card, body, status = 200) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send(body).expect(status);
const open = (sample) => sample.agent.get(`${base(sample)}/chat`).expect(200);
const strategy = async (sample) => (await sample.agent.get(`${base(sample)}/strategy`).expect(200)).body;
const rowsOf = (sample, where = {}) => database.brandStrategySection.findMany({ where: { brandId: sample.brand.id, ...where }, orderBy: { proposedAt: 'asc' } });
const cardsOf = (sample, kind) => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind }, orderBy: { createdAt: 'asc' } });
const confirmed = (sample, section, body, data) => database.brandStrategySection.create({ data: { brandId: sample.brand.id, section, body, data, status: 'confirmed', confirmedAt: new Date(), confirmedById: sample.owner.id, sources: [{ type: 'owner', ref: 'test' }] } });

const day = 86_400_000;
const ago = (days) => new Date(Date.now() - days * day);
const codeOf = (prompt, text) => prompt.match(new RegExp(`\\[([A-Z]\\d+)\\][^\\n]*${text}`))?.[1];
function fakeModel(reply) {
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  return jest.spyOn(client, 'complete').mockImplementation(async (req) => ({ usage, data: typeof reply === 'function' ? reply(req.prompt, req) : reply }));
}
async function posts(sample, rows) {
  const brandId = sample.brand.id;
  const plan = await database.plan.findFirst({ where: { brandId } }) ?? await database.plan.create({ data: { brandId, weekStart: new Date('2026-12-14T00:00:00Z'), status: 'approved' } });
  const made = [];
  for (const { topic, views, hours = 24, channel = 'tiktok', measuredAt = new Date() } of rows) {
    const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel, topic, scheduledAt: new Date(), status: 'approved' } });
    // Mid-day everywhere, so only what a test varies can stand out.
    const content = await database.content.create({ data: { brandId, planItemId: item.id, status: 'posted', postedAt: new Date('2026-12-15T05:00:00Z'), caption: 'x' } });
    if (views !== undefined) await database.contentMetric.create({ data: { brandId, contentId: content.id, checkpointHours: hours, views, createdAt: measuredAt } });
    made.push(content);
  }
  return made;
}
const eight = (options = {}) => Array.from({ length: 8 }, (_, at) => ({ topic: `Bài số ${'ABCDEFGH'[at]}`, views: at < 4 ? 900 + at : 100 + at, channel: at < 4 ? 'tiktok' : 'facebook', ...options }));
const revise = (sample, content, version, request, at = new Date(), kinds) => database.contentVersion.create({ data: {
  brandId: sample.brand.id, contentId: content.id, version, state: 'ready', request, requestKinds: kinds ?? revisionKindsOf(request), requestedById: sample.owner.id, createdAt: at,
} });
const lessonsOf = (sample) => database.brandLesson.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
const runsOf = (sample) => database.brandLessonRun.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
async function learn(sample) {
  await open(sample);
  const run = await database.brandLessonRun.findFirst({ where: { brandId: sample.brand.id, status: 'drafting' } });
  if (run) await app.get(LearningLoop).run(run.id);
  return run;
}
async function refresh(sample) {
  await open(sample);
  const run = await database.brandStrategyRun.findFirst({ where: { brandId: sample.brand.id, status: 'drafting', kind: 'refresh' } });
  if (run) await app.get(StrategyPlans).run(run.id);
  return run;
}

test('a request to change a post is told by its words', () => {
  expect(revisionKindsOf('Câu thoại dài quá, rút gọn lại giúp mình')).toEqual(['length']);
  expect(revisionKindsOf('Sai món rồi, quán không bán món này')).toEqual(['wrong_item']);
  expect(revisionKindsOf('Quán mở từ 2010, ghi 2012 là chưa đúng')).toEqual(['wrong_detail']);
  expect(revisionKindsOf('Giọng cứng nhắc, mở đầu chưa hay')).toEqual(['voice', 'opening']);
  expect(revisionKindsOf('Làm lại giúp mình')).toEqual(['other']);
  expect(claimsCause('Video đăng trưa được xem nhiều nhờ khách rảnh')).toBe(true);
  expect(claimsCause('Bài đăng buổi trưa thường được xem nhiều hơn, có thể thử tiếp')).toBe(false);
  expect(['lesson_extract', 'strategy_refresh'].every(writesFromAllowance)).toBe(true);
});

test('two requests, old ones or mixed ones teach nothing; the third of a kind becomes one lesson a member confirms', async () => {
  const sample = await shop({ routes: ['lesson_extract'] });
  const complete = fakeModel((prompt) => ({ lessons: [{ group: 'G1', text: 'Lời thoại nên ngắn, mỗi câu một ý.', sources: [...prompt.matchAll(/\[(R\d+)\]/g)].map((row) => row[1]) }] }));
  const [a, b, c] = await posts(sample, [{ topic: 'Bài một' }, { topic: 'Bài hai' }, { topic: 'Bài ba' }]);
  await revise(sample, a, 2, 'Lời dài quá');
  await revise(sample, a, 3, 'Vẫn dài dòng');
  await revise(sample, b, 2, 'Bài này dài quá', ago(61));
  await revise(sample, b, 3, 'Đổi giọng thân mật hơn');
  expect(await learn(sample)).toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect((await strategy(sample)).learning).toEqual({ posts: 0, needed: 8, lessons: [] });

  // Kept before kinds were: read from its words.
  await revise(sample, c, 2, 'Rút gọn lại nhé', new Date(), []);
  await learn(sample);
  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'lesson_extract', brandId: sample.brand.id });
  expect(complete.mock.calls[0][0].prompt).not.toMatch(/thân mật/);
  const [lesson] = await lessonsOf(sample);
  expect(lesson).toMatchObject({ status: 'proposed', basedOnPosts: 2 });
  expect([...lesson.sourceContentIds].sort()).toEqual([a.id, c.id].sort());
  const [card] = await cardsOf(sample, 'fact_review');
  expect(card.payload.body).toMatchObject({ lessonId: lesson.id, basis: expect.stringContaining('sửa 3 lần') });
  expect((await strategy(sample)).learning.lessons).toEqual([expect.objectContaining({ status: 'proposed', cardId: card.id, topics: expect.arrayContaining(['Bài một', 'Bài ba']) })]);

  await act(sample, card, { action: 'primary' });
  expect((await lessonsOf(sample))[0]).toMatchObject({ status: 'confirmed', confirmedById: sample.owner.id });
  // The same requests never teach twice.
  expect(await learn(sample)).toBeNull();
  expect(await runsOf(sample)).toHaveLength(1);
});

test('a lesson the owner says is wrong is gone, and its page answer settles the card', async () => {
  const sample = await shop({ routes: ['lesson_extract'] });
  fakeModel((prompt) => ({ lessons: [{ group: 'G1', text: 'Lời thoại nên ngắn, mỗi câu một ý.', sources: [...prompt.matchAll(/\[(R\d+)\]/g)].map((row) => row[1]) }] }));
  const [a] = await posts(sample, [{ topic: 'Bài một' }]);
  for (const version of [2, 3, 4]) await revise(sample, a, version, 'Dài quá');
  await learn(sample);
  await act(sample, (await cardsOf(sample, 'fact_review'))[0], { action: 'secondary' });
  expect(await lessonsOf(sample)).toEqual([]);

  for (const version of [5, 6, 7]) await revise(sample, a, version, 'Ngắn hơn nữa');
  await learn(sample);
  const [lesson] = await lessonsOf(sample);
  await sample.agent.post(`/api/v1/lessons/${lesson.id}/confirm`).set('Origin', config.WEB_ORIGIN).send({}).expect((res) => { if (res.status >= 300) throw new Error(String(res.status)); });
  expect((await cardsOf(sample, 'fact_review')).map((row) => row.state)).toEqual(['confirmed', 'confirmed']);
});

test('what the sources do not hold is dropped, and a model that fails is tried again only the next day', async () => {
  const sample = await shop({ routes: ['lesson_extract'] });
  const [a] = await posts(sample, [{ topic: 'Bài một' }]);
  for (const version of [2, 3, 4]) await revise(sample, a, version, 'Dài quá');
  fakeModel(() => { throw new Error('mất mạng'); });
  await learn(sample);
  expect((await runsOf(sample))[0].status).toBe('failed');
  expect(await learn(sample)).toBeNull();
  await database.brandLessonRun.updateMany({ where: { brandId: sample.brand.id }, data: { createdAt: ago(2) } });
  fakeModel({ lessons: [
    { group: 'G1', text: 'Lời thoại nên ngắn lại.', sources: ['R1', 'R2', 'R9'] }, { group: 'G1', text: 'Video nên dài 45 giây thôi.', sources: ['R1', 'R2', 'R3'] },
    { group: 'G9', text: 'Lời thoại nên ngắn lại.', sources: ['R1', 'R2', 'R3'] },
  ] });
  await learn(sample);
  expect((await runsOf(sample)).map((row) => row.status)).toEqual(['failed', 'empty']);
  expect(await lessonsOf(sample)).toEqual([]);
});

test('numbers speak only from eight posts, against the shop\'s own middle, and never name a cause', async () => {
  const sample = await shop({ routes: ['lesson_extract'] });
  const reply = { lessons: [{ group: 'G1', text: 'Bài trên TikTok thường được xem nhiều hơn, có thể thử tiếp.', sources: [] }, { group: 'G2', text: 'Bài Facebook ít người xem vì đăng trễ.', sources: [] }] };
  const complete = fakeModel(reply);
  const rows = eight();
  await posts(sample, rows.slice(0, 7));
  // Measured at another time after posting: not comparable, so not counted.
  await posts(sample, [{ topic: 'Bài lệch giờ', views: 5000, hours: 168 }]);
  expect(await learn(sample)).toBeNull();
  expect((await strategy(sample)).learning.posts).toBe(7);
  await posts(sample, rows.slice(7));
  await learn(sample);
  const prompt = complete.mock.calls[0][0].prompt;
  expect(prompt).toMatch(/Kênh TikTok: 4\/4 bài cao hơn mức giữa của kênh/);
  expect(prompt).not.toMatch(/Bài lệch giờ|5\.?000/);
  const made = await lessonsOf(sample);
  expect(made.map((row) => row.text)).toEqual([reply.lessons[0].text]);
  expect(made[0]).toMatchObject({ basedOnPosts: 4, status: 'proposed' });
  expect(made[0].sourceContentIds).toHaveLength(4);
  expect((await cardsOf(sample, 'fact_review'))[0].payload.body.basis).toMatch(/chưa phải nguyên nhân/);
  expect(await learn(sample)).toBeNull();
});

test('without a route nothing starts', async () => {
  const sample = await shop();
  await confirmed(sample, 'goal', 'Sáng đông hơn');
  await posts(sample, eight());
  await open(sample);
  expect(await runsOf(sample)).toEqual([]);
  expect(await database.brandStrategyRun.count({ where: { brandId: sample.brand.id } })).toBe(0);
});

test('eight new posts bring one refresh card with before and after; what is in use stays until a yes', async () => {
  const sample = await shop({ routes: ['strategy_refresh'] });
  await confirmed(sample, 'goal', 'Sáng đông hơn');
  await confirmed(sample, 'rhythm', 'Mỗi tuần 1 bài', { perWeek: 1 });
  await posts(sample, eight().slice(0, 7));
  const complete = fakeModel((prompt) => {
    const [a, b, c] = ['Bài số A', 'Bài số B', 'Bài số C'].map((topic) => codeOf(prompt, topic));
    return { changes: [
      { section: 'tried', body: 'Bài trên TikTok thường được xem nhiều hơn mức giữa.', pillars: [], perWeek: 0, sources: [a, b, c], reason: 'Bốn bài TikTok cao hơn mức giữa.' },
      { section: 'rhythm', body: 'Mỗi tuần 2 bài.', pillars: [], perWeek: 2, sources: [a, b, c], reason: 'Các bài gần đây cho thấy có thể thử đăng dày hơn.' },
      // Rests on the strategy itself, on too few posts, or names a cause.
      { section: 'goal', body: 'Tối đông hơn', pillars: [], perWeek: 0, sources: [codeOf(prompt, 'Sáng đông hơn')], reason: 'Theo bản đang dùng.' },
      { section: 'goal', body: 'Tối đông hơn', pillars: [], perWeek: 0, sources: [a], reason: 'Theo một bài đã đăng.' },
      { section: 'goal', body: 'Tối đông hơn', pillars: [], perWeek: 0, sources: [a, b, c], reason: 'Lượt xem tăng nhờ TikTok.' },
      // Not in use, so it is not this look's to write.
      { section: 'audience', body: 'Dân văn phòng', pillars: [], perWeek: 0, sources: [a, b, c], reason: 'Theo các bài gần đây.' },
    ] };
  });
  expect(await refresh(sample)).toBeNull();
  await posts(sample, eight().slice(7));
  await refresh(sample);
  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'strategy_refresh', brandId: sample.brand.id });
  expect((await rowsOf(sample, { status: 'confirmed' })).map((row) => row.body).sort()).toEqual(['Mỗi tuần 1 bài', 'Sáng đông hơn']);
  const proposed = await rowsOf(sample, { status: 'proposed' });
  expect(proposed.map((row) => row.section).sort()).toEqual(['rhythm', 'tried']);
  expect(proposed[0].sources).toHaveLength(3);
  const [card] = await cardsOf(sample, 'strategy_review');
  const rhythm = card.payload.body.sections.find((row) => row.section === 'rhythm');
  expect(rhythm).toMatchObject({ before: 'Mỗi tuần 1 bài', body: 'Mỗi tuần 2 bài.', reason: expect.any(String), sources: ['metric'] });
  expect(await refresh(sample)).toBeNull();

  // One kept, one refused: the refused text is not brought back.
  await act(sample, card, { action: 'primary', data: { keep: [rhythm.id] } });
  expect((await rowsOf(sample, { section: 'rhythm' })).map((row) => row.status).sort()).toEqual(['confirmed', 'superseded']);
  expect(await refresh(sample)).toBeNull();
  await posts(sample, eight());
  await refresh(sample);
  expect(complete.mock.calls.at(-1)[0].prompt).toMatch(/đã từ chối[\s\S]*TikTok thường được xem nhiều hơn/);
  expect((await rowsOf(sample, { section: 'tried' })).map((row) => row.status)).toEqual(['rejected']);
});

test('after a month a refresh needs something new to read, and with too few posts their numbers stay out', async () => {
  const sample = await shop({ routes: ['strategy_refresh'] });
  await confirmed(sample, 'goal', 'Sáng đông hơn');
  await database.brandStrategySection.updateMany({ where: { brandId: sample.brand.id }, data: { confirmedAt: ago(31) } });
  await posts(sample, eight().slice(0, 3));
  const complete = fakeModel({ changes: [] });
  expect(await refresh(sample)).toBeNull();
  await database.brandAnswer.updateMany({ where: { brandId: sample.brand.id, field: 'audience.target' }, data: { confirmedAt: new Date() } });
  await refresh(sample);
  expect(complete.mock.calls[0][0].prompt).not.toMatch(/Bài số A/);
  expect(await cardsOf(sample, 'strategy_review')).toEqual([]);
  expect(await database.brandStrategyRun.findMany({ where: { brandId: sample.brand.id }, select: { kind: true, status: true } })).toEqual([{ kind: 'refresh', status: 'empty' }]);
  expect(await refresh(sample)).toBeNull();
});

test('the numbers that reach the threshold start the lesson at once', async () => {
  const sample = await shop({ routes: ['lesson_extract'] });
  fakeModel({ lessons: [] });
  await posts(sample, eight().slice(0, 7));
  const [last] = await posts(sample, [{ topic: 'Bài số H', channel: 'facebook' }]);
  const card = await database.actionCard.create({ data: { brandId: sample.brand.id, kind: 'metrics_request', expiresAt: new Date(Date.now() + day), payload: { title: 'Số liệu', body: { contentId: last.id, checkpointHours: 24 } } } });
  await act(sample, card, { action: 'primary', data: { views: 90, likes: 1, comments: 0, shares: 0, saves: 0 } });
  expect(await runsOf(sample)).toEqual([expect.objectContaining({ status: 'drafting', requestedById: sample.owner.id })]);
});
