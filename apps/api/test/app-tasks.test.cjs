require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Client: McpClient } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { AppExecutor } = require('../dist/modules/assistant/app-executor');
const { LearningLoop } = require('../dist/modules/assistant/learning');
const { StrategyPlans } = require('../dist/modules/assistant/strategy');
const { WeekPlans } = require('../dist/modules/assistant/week-plans');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { revisionKindsOf } = require('../dist/modules/knowledge/learning-signals');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;
let token;
/** The server's own model must never be called for a brand whose route is an outside app. */
let complete;
const clients = [];
const signIn = async (email) => {
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return agent;
};
let admin;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: true })
    .overrideProvider(CHAT_MODEL).useValue({ readyFor: () => false, converse: async () => { throw new Error('Không dùng chat ở đây.'); } })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  await app.listen(0, '127.0.0.1');
  database = app.get(Database);
  const email = `${randomUUID()}@app-tasks.test`;
  await database.user.create({ data: { name: 'Admin', email, role: 'admin' } });
  admin = await signIn(email);
  token = (await tokenFor('App thử')).token;
});
beforeEach(() => {
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  complete = jest.spyOn(client, 'complete').mockRejectedValue(new Error('Không được gọi mô hình của máy chủ.'));
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  for (const client of clients) await client.close();
  if (database) {
    await database.appTask.updateMany({ where: { state: 'waiting' }, data: { state: 'dropped' } });
    await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.strategy_draft', 'assistant.lesson_extract', 'assistant.week_draft', 'assistant.video_workflow', 'assistant.chat_compact') AND state = 'created'`;
  }
  await app?.close();
});

const tokenFor = async (name) => {
  const { body } = await admin.post('/api/v1/admin/mcp-tokens').set('Origin', config.WEB_ORIGIN).send({ name, scope: 'admin' });
  return body;
};
async function mcp(bearer = token) {
  const { port } = app.getHttpServer().address();
  const client = new McpClient({ name: 'test-app', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/v1/mcp`), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  clients.push(client);
  return async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { error: Boolean(result.isError), body };
  };
}
const profile = {
  'goals.goal': 'Có thêm khách buổi sáng', 'usp.products': 'Bánh cuốn nóng', 'usp.usp': 'Tráng bánh theo mẻ nhỏ', 'audience.target': 'Dân văn phòng quanh quán',
  'resources.setting': 'Bếp', 'resources.crew': 'Lan tự quay', 'resources.cast': 'Lan', 'resources.capacity': '4 video mỗi tháng',
};
const mcpRoute = { executor: 'mcp', provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'low', enabled: true };
const setRoute = (sample, task, route) => admin.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN).send({ task, brandId: sample.brand.id, route, reason: 'Thử app ngoài' })
  .expect((res) => { if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`); });
/** No allowance is granted: work done by an outside app costs the brand nothing. */
async function shop(tasks) {
  const email = `${randomUUID()}@app-tasks.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 500, balanceAfter: 500 } });
  for (const [field, text] of Object.entries(profile)) await database.brandAnswer.create({ data: { brandId: brand.id, field, text, source: 'owner', status: 'confirmed', createdById: owner.id } });
  const sample = { brand, owner, agent: await signIn(email) };
  for (const task of tasks) await setRoute(sample, task, mcpRoute);
  return sample;
}
const base = (sample) => `/api/v1/brands/${sample.brand.id}`;
const open = (sample) => sample.agent.get(`${base(sample)}/chat`).expect(200);
const strategy = async (sample) => (await sample.agent.get(`${base(sample)}/strategy`).expect(200)).body;
const cardsOf = (sample, kind) => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind }, orderBy: { createdAt: 'asc' } });
const tasksOf = (sample) => database.appTask.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
const take = (call, sample, loai_viec) => call('lay_viec_tiep_theo', { ten_app: 'App thử', mo_hinh: 'claude-sonnet-5-6', ma_quan: sample.brand.id, ...(loai_viec && { loai_viec }) });
const codeOf = (prompt, text) => prompt.match(new RegExp(`\\[([A-Z]\\d+)\\][^\\n]*${text}`))?.[1];
const none = 'Không có việc nào đang chờ app ngoài.';

async function weekAsked(sample) {
  await sample.agent.post(`${base(sample)}/week-drafts`).set('Origin', config.WEB_ORIGIN).send({ count: 2, weekStart: nextMonday() })
    .expect((res) => { if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`); });
  const draft = await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id, status: 'drafting' } });
  await app.get(WeekPlans).run(draft.id);
  return draft;
}
const nextMonday = () => {
  const now = new Date(Date.now() + 7 * 3_600_000);
  return new Date(now.getTime() + (8 - (now.getUTCDay() || 7)) * 86_400_000).toISOString().slice(0, 10);
};
const draftOf = (draft) => database.weekDraft.findUniqueOrThrow({ where: { id: draft.id } });
const lines = async (sample) => (await database.chatMessage.findMany({ where: { brandId: sample.brand.id, role: 'assistant' } })).map((row) => row.text).join('\n');

test('a strategy waits for an outside app, goes through the same checks, and stays a proposal', async () => {
  const sample = await shop(['strategy_draft']);
  await open(sample);
  const run = await database.brandStrategyRun.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  await app.get(StrategyPlans).run(run.id);
  await app.get(StrategyPlans).run(run.id);
  expect(await tasksOf(sample)).toEqual([expect.objectContaining({ task: 'strategy_draft', state: 'waiting', subjectId: run.id })]);
  // However long it waits, it is not lost and no second one starts.
  await database.brandStrategyRun.update({ where: { id: run.id }, data: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
  await open(sample);
  expect(await strategy(sample)).toMatchObject({ drafting: true, canDraft: false });
  expect(await database.brandStrategyRun.count({ where: { brandId: sample.brand.id } })).toBe(1);

  const call = await mcp();
  expect((await call('xem_hang_doi', { ma_quan: sample.brand.id })).body).toEqual(expect.arrayContaining([expect.objectContaining({ step: 'strategy_draft', brand: sample.brand.name })]));
  expect((await take(call, sample, 'lesson_extract')).body).toBe(none);
  const taken = (await take(call, sample)).body;
  expect(taken).toMatchObject({ step: 'strategy_draft', brand: sample.brand.name });
  const stranger = await mcp((await tokenFor('Máy khác')).token);
  expect((await take(stranger, sample)).body).toBe(none);
  expect((await stranger('xem_brief', { ma_viec: taken.jobId })).error).toBe(true);
  expect((await admin.get('/api/v1/admin/mcp').expect(200)).body.holds).toEqual(expect.arrayContaining([expect.objectContaining({ jobRunId: taken.jobId, kind: 'strategy_draft', app: 'App thử' })]));

  const brief = (await call('xem_brief', { ma_viec: taken.jobId })).body;
  expect(brief.task).toContain('Tráng bánh theo mẻ nhỏ');
  // The wrong shape changes nothing and puts it back.
  expect((await call('nop_ket_qua', { ma_viec: taken.jobId, ket_qua: { sections: 'x' } })).body).toMatchObject({ outcome: 'rejected' });
  expect((await call('nop_ket_qua', { ma_viec: taken.jobId, ket_qua: {} })).error).toBe(true);
  expect((await take(call, sample)).body).toMatchObject({ jobId: taken.jobId });
  const answer = {
    sections: [
      { section: 'position', body: 'Bánh tráng theo mẻ nhỏ nên luôn nóng.', sources: [codeOf(brief.task, 'Tráng bánh theo mẻ nhỏ')], perWeek: 0 },
      { section: 'tried', body: 'Video tráng bánh từng được xem nhiều.', sources: ['Z9'], perWeek: 0 },
    ],
    pillars: [], pillarSources: [], assumptions: [],
  };
  // The app is told which part was left out, and why.
  const sent = (await call('nop_ket_qua', { ma_viec: taken.jobId, ket_qua: answer })).body;
  expect(sent).toMatchObject({ outcome: 'passed', dropped: [expect.stringMatching(/không dẫn được dữ liệu/)] });
  expect(sent.detail).toContain('Bị loại 1 mục');
  const rows = await database.brandStrategySection.findMany({ where: { brandId: sample.brand.id } });
  expect(rows.map((row) => row.section)).toContain('position');
  expect(rows.map((row) => row.section)).not.toContain('tried');
  expect(rows.every((row) => row.status === 'proposed')).toBe(true);
  expect(await cardsOf(sample, 'strategy_review')).toHaveLength(1);
  expect((await tasksOf(sample))[0]).toMatchObject({ state: 'done', tries: 2, app: 'App thử', model: 'claude-sonnet-5-6' });
  expect((await call('nop_ket_qua', { ma_viec: taken.jobId, ket_qua: answer })).error).toBe(true);
  expect(complete).not.toHaveBeenCalled();
  expect(await database.aiCall.count({ where: { brandId: sample.brand.id } })).toBe(0);
});

test('a week waits for an outside app to pick its ideas, says so, and still comes as one card to approve', async () => {
  const sample = await shop(['idea_suggest']);
  const draft = await weekAsked(sample);
  expect(await draftOf(draft)).toMatchObject({ status: 'drafting' });
  expect(await lines(sample)).toContain('Chậm nhất 24 giờ nữa');
  // Asked again hours later: the same draft, not a second one.
  await database.weekDraft.update({ where: { id: draft.id }, data: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
  const again = await sample.agent.post(`${base(sample)}/week-drafts`).set('Origin', config.WEB_ORIGIN).send({ count: 2, weekStart: nextMonday() });
  expect(again.body).toMatchObject({ status: 'drafting', already: true });

  const call = await mcp();
  const taken = (await take(call, sample, 'idea_suggest')).body;
  const brief = (await call('xem_brief', { ma_viec: taken.jobId })).body;
  expect(brief.task).toContain('Bánh cuốn trứng');
  const idea = (topic, over = {}) => ({ topic, keyMessage: 'Mẻ nhỏ nên bánh luôn nóng.', dish: 1, story: 0, angle: 'behind_the_scenes', pillar: '', occasion: 0, ...over });
  const { body } = await call('nop_ket_qua', { ma_viec: taken.jobId, ket_qua: { ideas: [idea('Mẻ bánh cuốn đầu tiên lúc trời còn tối'), idea('Đôi tay tráng bánh cuốn trứng mỗi sáng'), idea('Món không có trong thực đơn', { dish: 9 })] } });
  expect(body).toMatchObject({ outcome: 'passed', dropped: ['«Món không có trong thực đơn»: số mục không có trong danh sách'] });
  expect(await draftOf(draft)).toMatchObject({ status: 'planned', count: 2 });
  const topics = (await database.ideaBankItem.findMany({ where: { brandId: sample.brand.id } })).map((row) => row.topic);
  expect(topics).toEqual(expect.arrayContaining(['Mẻ bánh cuốn đầu tiên lúc trời còn tối', 'Đôi tay tráng bánh cuốn trứng mỗi sáng']));
  expect(topics).not.toContain('Món không có trong thực đơn');
  // Posts are only planned; none is approved.
  expect(await database.jobRun.findMany({ where: { brandId: sample.brand.id }, select: { kind: true } })).toEqual([{ kind: 'plan_draft' }, { kind: 'plan_draft' }]);
  expect(complete).not.toHaveBeenCalled();
});

test('a week nobody picks ideas for is drafted by rule once its time is up', async () => {
  const sample = await shop(['idea_suggest']);
  const draft = await weekAsked(sample);
  await app.get(AppExecutor).settleTasks();
  expect(await draftOf(draft)).toMatchObject({ status: 'drafting' });
  await database.appTask.updateMany({ where: { brandId: sample.brand.id }, data: { waitUntil: new Date(Date.now() - 1000) } });
  expect((await take(await mcp(), sample)).body).toBe(none);
  await app.get(AppExecutor).settleTasks();
  expect(await draftOf(draft)).toMatchObject({ status: 'planned' });
  expect((await tasksOf(sample))[0]).toMatchObject({ state: 'expired' });
  expect(complete).not.toHaveBeenCalled();
});

test('one post asked for with the button never waits for an outside app', async () => {
  const sample = await shop(['idea_suggest']);
  await sample.agent.post(`${base(sample)}/ideas/auto`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({})
    .expect((res) => { if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`); });
  expect(await database.contentIdea.count({ where: { brandId: sample.brand.id } })).toBe(1);
  expect(await tasksOf(sample)).toEqual([]);
  expect(complete).not.toHaveBeenCalled();
});

test('single posts follow the confirmed shares with an outside app set too, and use the ideas it left in the bank', async () => {
  const sample = await shop(['idea_suggest']);
  const brandId = sample.brand.id;
  const pillars = [
    { name: 'Mẻ bánh mới', percent: 40, purpose: 'Cho thấy bánh nóng', angles: ['tay tráng bánh', 'khói bếp'] },
    { name: 'Chuyện của Lan', percent: 40, purpose: 'Biết ai đứng bếp', angles: ['dậy sớm'] },
    { name: 'Ghé trước giờ làm', percent: 20, purpose: 'Rủ ghé thử', angles: [] },
  ];
  await database.brandStrategySection.create({ data: { brandId, section: 'pillars', status: 'confirmed', body: 'Ba trụ cột', data: { pillars }, sources: [] } });
  const dish = await database.menuItem.findFirstOrThrow({ where: { brandId } });
  await database.ideaBankItem.create({ data: { brandId, menuItemId: dish.id, topic: 'Bốn giờ sáng trong bếp của Lan', keyMessage: 'Bánh nóng vì có người dậy sớm.', pillar: 'Chuyện của Lan' } });
  const auto = (body = {}) => sample.agent.post(`${base(sample)}/ideas/auto`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send(body)
    .expect((res) => { if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`); });
  for (let index = 0; index < 4; index += 1) await auto();
  const posts = await database.contentIdea.findMany({ where: { brandId }, orderBy: { scheduledAt: 'asc' } });
  const used = await database.ideaBankItem.findMany({ where: { brandId, status: 'used' } });
  const pillarOf = (post) => used.find((row) => row.ideaId === post.id)?.pillar;
  expect(posts.map(pillarOf)).toEqual(['Mẻ bánh mới', 'Chuyện của Lan', 'Ghé trước giờ làm', 'Mẻ bánh mới']);
  expect(posts[1].topic).toBe('Bốn giờ sáng trong bếp của Lan');
  expect(new Set(posts.map((post) => post.topic)).size).toBe(4);
  // A dish typed in the form follows them as well.
  await auto({ newDish: { name: 'Chả quế', kind: 'dish', priceVnd: 20000 } });
  const last = await database.contentIdea.findFirstOrThrow({ where: { brandId }, orderBy: { scheduledAt: 'desc' }, include: { menuItem: true } });
  expect(last.menuItem.name).toBe('Chả quế');
  expect(await database.ideaBankItem.findFirstOrThrow({ where: { ideaId: last.id } })).toMatchObject({ pillar: 'Chuyện của Lan', status: 'used', menuItemId: last.menuItemId });
  expect(complete).not.toHaveBeenCalled();
});

test('lessons and strategy looks come from an outside app too; a hold that runs out or a token taken back frees the work', async () => {
  const sample = await shop(['lesson_extract', 'strategy_refresh']);
  const brandId = sample.brand.id;
  const plan = await database.plan.create({ data: { brandId, weekStart: new Date('2026-12-14T00:00:00Z'), status: 'approved' } });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic: 'Bài một', scheduledAt: new Date(), status: 'approved' } });
  const content = await database.content.create({ data: { brandId, planItemId: item.id, status: 'posted', postedAt: new Date(), caption: 'x' } });
  for (const version of [2, 3, 4]) await database.contentVersion.create({ data: { brandId, contentId: content.id, version, state: 'ready', request: 'Dài quá', requestKinds: revisionKindsOf('Dài quá'), requestedById: sample.owner.id } });
  await open(sample);
  const run = await database.brandLessonRun.findFirstOrThrow({ where: { brandId } });
  await app.get(LearningLoop).run(run.id);

  const other = await tokenFor('Máy tạm');
  const temporary = await mcp(other.token);
  const first = (await take(temporary, sample)).body;
  expect(first).toMatchObject({ step: 'lesson_extract' });
  await database.appTask.update({ where: { id: first.jobId }, data: { heldUntil: new Date(Date.now() - 1000) } });
  expect((await temporary('xem_brief', { ma_viec: first.jobId })).error).toBe(true);
  expect((await take(temporary, sample)).body).toMatchObject({ jobId: first.jobId });
  const held = (await admin.get('/api/v1/admin/mcp').expect(200)).body.tokens.find((row) => row.name === 'Máy tạm');
  await admin.post(`/api/v1/admin/mcp-tokens/${held.id}/revoke`).set('Origin', config.WEB_ORIGIN).send({}).expect((res) => { if (res.status >= 300) throw new Error(String(res.status)); });

  const call = await mcp();
  await take(call, sample);
  expect((await call('bao_loi', { ma_viec: first.jobId, ly_do: 'Thiếu dữ liệu' })).error).toBe(false);
  await take(call, sample);
  const brief = (await call('xem_brief', { ma_viec: first.jobId })).body;
  const sources = [...brief.task.matchAll(/\[(R\d+)\]/g)].map((row) => row[1]);
  expect((await call('nop_ket_qua', { ma_viec: first.jobId, ket_qua: { lessons: [{ group: 'G1', text: 'Lời thoại nên ngắn, mỗi câu một ý.', sources }] } })).body).toMatchObject({ outcome: 'passed' });
  expect(await database.brandLesson.findMany({ where: { brandId } })).toEqual([expect.objectContaining({ status: 'proposed' })]);
  expect(await cardsOf(sample, 'fact_review')).toHaveLength(1);

  // A look at the strategy, handed back to the server's own model when its route changes.
  await database.brandStrategySection.create({ data: { brandId, section: 'position', body: 'Bánh luôn nóng.', status: 'confirmed', confirmedAt: new Date(), confirmedById: sample.owner.id, sources: [{ type: 'owner', ref: 'test' }] } });
  const look = await database.brandStrategyRun.create({ data: { brandId, kind: 'refresh', requestedById: sample.owner.id } });
  await app.get(StrategyPlans).run(look.id);
  const second = (await take(call, sample)).body;
  expect(second).toMatchObject({ step: 'strategy_refresh' });
  expect((await call('xem_brief', { ma_viec: second.jobId })).body.task).toContain('Bánh luôn nóng.');
  await call('bao_loi', { ma_viec: second.jobId, ly_do: 'Để máy chủ làm' });
  await setRoute(sample, 'strategy_refresh', null);
  await app.get(AppExecutor).settleTasks();
  expect((await tasksOf(sample)).find((row) => row.id === second.jobId)).toMatchObject({ state: 'moved' });
  expect((await database.brandStrategyRun.findUniqueOrThrow({ where: { id: look.id } })).status).not.toBe('drafting');
});
