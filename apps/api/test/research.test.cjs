require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const http = require('node:http');
const { Client: McpClient } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { AppExecutor } = require('../dist/modules/assistant/app-executor');
const { BrandResearchService } = require('../dist/modules/assistant/research');
const { WeekPlans } = require('../dist/modules/assistant/week-plans');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { BrandResearcher, confirmedResearch } = require('../dist/modules/knowledge/brand-researcher');
const { publishedDay, readHtml } = require('../dist/modules/knowledge/link-page');
const { VideoWorkflow } = require('../dist/modules/assistant/video-workflow');
const { LinkReader } = require('../dist/modules/knowledge/link-reader');
const { setup } = require('../dist/setup');
const { refreshWeekCard } = require('../dist/modules/assistant/week-card');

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
/** Pages on this machine stand in for the web; nothing outside is asked. */
let server;
let site;
const pages = {};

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
  const email = `${randomUUID()}@research.test`;
  await database.user.create({ data: { name: 'Admin', email, role: 'admin' } });
  admin = await signIn(email);
  token = (await tokenFor('App thử')).token;
  server = http.createServer((req, res) => {
    const page = pages[req.url];
    if (!page) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<html><head><title>Báo thử</title></head><body>${page}</body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => {
  const client = app.get(MODEL_CLIENT);
  app.get(LinkReader).allow = () => true;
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
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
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
  const email = `${randomUUID()}@research.test`;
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
const cardsOf = (sample, kind) => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind }, orderBy: { createdAt: 'asc' } });
const tasksOf = (sample) => database.appTask.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
const take = (call, sample, loai_viec) => call('lay_viec_tiep_theo', { ten_app: 'App thử', mo_hinh: 'claude-sonnet-5-6', ma_quan: sample.brand.id, ...(loai_viec && { loai_viec }) });
const codeOf = (prompt, text) => prompt.match(new RegExp(`\\[([A-Z]\\d+)\\][^\\n]*${text}`))?.[1];
const none = 'Không có việc nào đang chờ app ngoài.';

const nextMonday = () => {
  const now = new Date(Date.now() + 7 * 3_600_000);
  return new Date(now.getTime() + (8 - (now.getUTCDay() || 7)) * 86_400_000).toISOString().slice(0, 10);
};
const draftOf = (draft) => database.weekDraft.findUniqueOrThrow({ where: { id: draft.id } });
const lines = async (sample) => (await database.chatMessage.findMany({ where: { brandId: sample.brand.id, role: 'assistant' } })).map((row) => row.text).join('\n');

const post = (sample, path, body) => sample.agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).send(body);
const act = (sample, card, body) => post(sample, `/cards/${card.id}/act`, body).set('Idempotency-Key', randomUUID());
const askWeek = (sample, body) => post(sample, `/brands/${sample.brand.id}/week-drafts`, { weekStart: nextMonday(), ...body }).expect((res) => { if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`); });
const looks = (sample) => database.brandResearch.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
const weekJobs = async (draft) => (await database.$queryRaw`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'assistant.week_draft' AND data->>'draftId' = ${draft.id}`)[0].n;
const quote = 'Khách văn phòng ở đây thường ăn sáng trước 8 giờ và ngại xếp hàng';
const article = `<p>Phóng sự phố nghề.</p><p>Khách văn phòng ở đây  thường ăn sáng <b>trước 8 giờ</b> và ngại xếp hàng.</p>${'<p>Chuyện phố cổ.</p>'.repeat(1500)}<p>Người xem thích đoạn quay cảnh tráng bánh ngay từ giây đầu.</p>`;
const good = () => ({ claim: 'Khách văn phòng quanh đây ăn sáng sớm, trước 8 giờ.', url: `${site}/bai`, quote });
const reply = (findings, profileRows = []) => ({ findings, profile: profileRows });
async function look(sample, answer, kinds = ['audience']) {
  await post(sample, `/brands/${sample.brand.id}/research`, { kinds }).expect(200);
  const call = await mcp();
  const job = await take(call, sample, 'research');
  const done = await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: answer });
  if (done.error) throw new Error(JSON.stringify([job.body, done.body]).slice(0, 1500));
  return { call, job, done };
}
beforeAll(() => { pages['/bai'] = article; });

test('nothing is offered while nobody searches, and the server is never set to search by itself', async () => {
  const sample = await shop([]);
  await open(sample);
  expect((await sample.agent.get(`${base(sample)}/research`).expect(200)).body).toEqual({ canEdit: true, kinds: [], data: [] });
  await post(sample, `/brands/${sample.brand.id}/research`, { kinds: ['audience'] }).expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
  await admin.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN).send({ task: 'research', brandId: sample.brand.id, route: { ...mcpRoute, executor: 'api' }, reason: 'Thử máy chủ' }).expect(400);
  expect(await looks(sample)).toEqual([]);
});

test('only quotes really on their page are kept and used at once; the owner takes out what is wrong', async () => {
  const sample = await shop(['research']);
  await open(sample);
  pages['/xau'] = '<p>Gọi ngay 0912 345 678 để được tư vấn mở quán nhé bạn</p>';
  const { done } = await look(sample, reply([
    good(),
    { ...good(), quote: 'Khách văn phòng ở đây luôn khen bánh cuốn Lan ngon nhất phố' },
    { ...good(), claim: 'Có 90 phần trăm khách văn phòng ăn sáng sớm.' },
    { claim: 'Trang này không mở được đâu.', url: `${site}/khong-co`, quote },
    { claim: 'Có nơi nhận tư vấn mở quán.', url: `${site}/xau`, quote: 'Gọi ngay 0912 345 678 để được tư vấn mở quán' },
    { ...good(), quote: '\u200b'.repeat(20) },
    // Far down a long page still counts.
    { claim: 'Người xem thích thấy cảnh tráng bánh từ đầu.', url: `${site}/bai`, quote: 'Người xem thích đoạn quay cảnh tráng bánh ngay từ giây đầu.' },
    { claim: 'Sai kiểu địa chỉ trang.', url: 'file:///etc/passwd', quote },
  ], [
    { field: 'audience.gap', text: 'Ít kênh quay cảnh tráng bánh lúc sáng sớm.', findings: [1, 7] },
    { field: 'audience.market', text: 'Các kênh hay khoe đông khách.', findings: [2] },
  ]));
  expect(done).toMatchObject({ error: false, body: { outcome: 'passed', detail: expect.stringContaining('Giữ 2 nhận định và dùng ngay, đề xuất điền 1 mục') } });
  expect(done.body.detail).toContain('Nhận định 2: câu trích không có nguyên văn');
  const [card] = await cardsOf(sample, 'research_review');
  const { body } = card.payload;
  const found = body.sections[0].findings;
  expect(found.map((row) => row.claim)).toEqual([good().claim, 'Người xem thích thấy cảnh tráng bánh từ đầu.']);
  expect(body.answers).toEqual([expect.objectContaining({ field: 'audience.gap' })]);
  // In use before anyone answers; the profile is not touched without a yes.
  expect((await confirmedResearch(database, sample.brand.id)).map((row) => row.claims.length)).toEqual([2]);
  expect(await database.brandAnswer.count({ where: { brandId: sample.brand.id, field: 'audience.gap', status: 'confirmed' } })).toBe(0);
  // One find is right, and so is the line for the profile.
  await act(sample, card, { action: 'primary', data: { keep: [found[0].id, body.answers[0].id] } }).expect(200);
  expect((await confirmedResearch(database, sample.brand.id)).map((row) => row.claims)).toEqual([[good().claim]]);
  expect(await database.brandAnswer.findFirst({ where: { brandId: sample.brand.id, field: 'audience.gap', status: 'confirmed' } })).toMatchObject({ source: 'research' });
  // Past its days nothing reads it, and the owner can take it away.
  const [row] = await looks(sample);
  await database.brandResearch.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect(await confirmedResearch(database, sample.brand.id)).toEqual([]);
  expect((await sample.agent.get(`${base(sample)}/research`).expect(200)).body.data[0]).toMatchObject({ status: 'confirmed', old: true });
  const stranger = await shop([]);
  await stranger.agent.delete(`/api/v1/research/${row.id}`).set('Origin', config.WEB_ORIGIN).expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
  await sample.agent.delete(`/api/v1/research/${row.id}`).set('Origin', config.WEB_ORIGIN).expect(200);
  expect(await looks(sample)).toEqual([]);
  expect(complete).not.toHaveBeenCalled();
});

test('an answer with no true quote goes back to the queue with the reasons; blocked sites and this machine are refused', async () => {
  const sample = await shop(['research']);
  await open(sample);
  const { call, job, done } = await look(sample, reply([{ ...good(), quote: 'Câu này không hề có trong trang báo đó đâu' }]));
  expect(done.body).toMatchObject({ outcome: 'rejected', detail: expect.stringContaining('câu trích không có nguyên văn') });
  expect(await cardsOf(sample, 'research_review')).toEqual([]);
  const read = jest.spyOn(app.get(LinkReader), 'readText');
  const blocked = await app.get(BrandResearcher).check('audience', { findings: [{ at: 1, row: { ...good(), url: 'https://tin.trang-xau.test/bai' } }], profile: [] }, ['trang-xau.test'], []);
  expect(blocked).toMatchObject({ findings: [], dropped: [expect.stringContaining('danh sách không dùng')] });
  expect(read).not.toHaveBeenCalled();
  // The reader's own rule: nothing on this machine is ever opened.
  app.get(LinkReader).allow = new LinkReader().allow;
  await take(call, sample, 'research');
  expect((await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: reply([good()]) })).body).toMatchObject({ outcome: 'rejected', detail: expect.stringContaining('không mở được') });
  // Nothing found is an honest answer.
  await take(call, sample, 'research');
  expect((await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: reply([]) })).body.outcome).toBe('passed');
  expect(await looks(sample)).toEqual([expect.objectContaining({ status: 'failed' })]);
});

test('a week waits for what was asked first, starts once it is answered, and starts anyway when time is up', async () => {
  const sample = await shop(['research']);
  await open(sample);
  const { body } = await askWeek(sample, { count: 2, research: ['audience', 'content_trends'] });
  expect(body).toMatchObject({ researching: true, usual: null });
  const draft = await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(await weekJobs(draft)).toBe(0);
  // Hours later it still waits, and asking again does not start another.
  await database.weekDraft.update({ where: { id: draft.id }, data: { createdAt: new Date(Date.now() - 5 * 3_600_000) } });
  expect((await askWeek(sample, { count: 2 })).body.already).toBe(true);
  const call = await mcp();
  for (const last of [false, true]) {
    const job = await take(call, sample, 'research');
    expect((await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: reply([good()]) })).body.outcome).toBe('passed');
    // One card, once every angle is in; the week does not wait for an answer on it.
    expect(await cardsOf(sample, 'research_review')).toHaveLength(last ? 1 : 0);
    expect(await weekJobs(draft)).toBe(last ? 1 : 0);
  }
  const [both] = await cardsOf(sample, 'research_review');
  expect(both.payload.body.sections.map((section) => section.kind)).toEqual(['audience', 'content_trends']);
  await act(sample, both, { action: 'primary', data: { keep: [both.payload.body.sections[0].findings[0].id] } }).expect(200);
  expect(await weekJobs(draft)).toBe(1);
  expect((await looks(sample)).map((row) => row.status).sort()).toEqual(['confirmed', 'rejected']);
  expect(await draftOf(draft)).toMatchObject({ researchUntil: null, startedAt: expect.any(Date) });

  const other = await shop(['research']);
  await open(other);
  await askWeek(other, { count: 1, research: ['audience'] });
  const late = await database.weekDraft.findFirstOrThrow({ where: { brandId: other.brand.id } });
  await app.get(BrandResearchService).settleWeeks();
  expect(await weekJobs(late)).toBe(0);
  await database.weekDraft.update({ where: { id: late.id }, data: { researchUntil: new Date(Date.now() - 1000) } });
  await app.get(BrandResearchService).settleWeeks();
  await app.get(BrandResearchService).settleWeeks();
  expect(await weekJobs(late)).toBe(1);
});

test('ideas are asked for with what was found, without anything the owner took out', async () => {
  const sample = await shop(['research', 'idea_suggest']);
  await open(sample);
  const { call } = await look(sample, reply([good()]));
  const [card] = await cardsOf(sample, 'research_review');
  const occasion = await database.occasion.create({ data: { name: 'Hội phố thử nghiệm', year: Number(nextMonday().slice(0, 4)), startsOn: new Date(`${nextMonday()}T00:00:00Z`), endsOn: new Date(Date.parse(`${nextMonday()}T00:00:00Z`) + 6 * 86_400_000), leadDays: 30, industries: ['fnb'] } });
  try {
    await askWeek(sample, { count: 1 });
    const draft = await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id } });
    await app.get(WeekPlans).run(draft.id);
    const job = await take(call, sample, 'idea_suggest');
    const before = JSON.stringify((await call('xem_brief', { ma_viec: job.body.jobId })).body);
    expect(before).toContain(good().claim);
    await call('bao_loi', { ma_viec: job.body.jobId, ly_do: 'Thử lại sau khi chủ bỏ.' });
    await act(sample, card, { action: 'secondary' }).expect(200);
    const again = await take(call, sample, 'idea_suggest');
    const brief = JSON.stringify((await call('xem_brief', { ma_viec: again.body.jobId })).body);
    expect(brief).not.toContain(good().claim);
    expect(brief).toContain('Hội phố thử nghiệm');
  } finally {
    await database.occasion.delete({ where: { id: occasion.id } });
  }
});

test('the day a page says it was published comes from its head or its data, never from its words', () => {
  expect(publishedDay('2021-01-04T17:48:06+07:00')).toBe('2021-01-04');
  expect(publishedDay('4/1/2021')).toBe('2021-01-04');
  for (const wrong of ['2021-02-30', '2099-01-01', 'Thứ Hai', 20210104, undefined]) expect(publishedDay(wrong)).toBeNull();
  expect(readHtml('<meta content="2014-11-19T07:10:00+07:00" name="pubdate"><p>26/12/2026</p>').published).toBe('2014-11-19');
  expect(readHtml('<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":"2025-05-11"}]}</script>').published).toBe('2025-05-11');
  expect(readHtml('<p>Đăng ngày 26/12/2026</p>').published).toBeNull();
});

test('a page too old for the angle is dropped; one that gives no date is kept and says so', async () => {
  const sample = await shop(['research']);
  await open(sample);
  const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const dated = (ago) => `<meta property="article:published_time" content="${day(ago)}T08:00:00+07:00">${article}`;
  pages['/cu'] = dated(800);
  pages['/moi'] = dated(30);
  pages['/bai'] = article;
  const { done } = await look(sample, reply([{ ...good(), url: `${site}/cu` }, { ...good(), url: `${site}/moi` }, good()]));
  expect(done.body.detail).toContain('quá cũ cho góc này');
  const [row] = await looks(sample);
  expect(row.findings.map((item) => item.publishedAt)).toEqual([day(30), undefined]);
});

test('a planned post shows the confirmed finding it says it used, and nothing it made up', async () => {
  const sample = await shop(['research', 'idea_suggest']);
  await open(sample);
  pages['/bai'] = article;
  const { call } = await look(sample, reply([good()]));
  const [review] = await cardsOf(sample, 'research_review');
  const finding = review.payload.body.sections[0].findings[0];
  await act(sample, review, { action: 'primary', data: { keep: [finding.id] } }).expect(200);
  await askWeek(sample, { count: 2 });
  const draft = await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  await app.get(WeekPlans).run(draft.id);
  const job = await take(call, sample, 'idea_suggest');
  const brief = JSON.stringify((await call('xem_brief', { ma_viec: job.body.jobId })).body);
  expect(brief).toContain(`[R1] ${good().claim}`);
  const idea = (topic, angle, research) => ({ dish: 1, topic, keyMessage: 'Ghé quán buổi sáng.', story: 0, angle, research });
  const done = await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: { ideas: [idea('Ăn sáng trước giờ làm thế nào cho kịp', 'why', ['R1', 'R9']), idea('Một mẻ bánh được tráng ra sao', 'craft', [])] } });
  expect(done.error).toBe(false);
  for (const run of await database.jobRun.findMany({ where: { brandId: sample.brand.id, kind: 'plan_draft' } })) await app.get(VideoWorkflow).run(run.id);
  const [card] = await cardsOf(sample, 'week_review');
  const posts = Object.fromEntries(card.payload.body.posts.map((row) => [row.topic, row.research]));
  expect(posts['Ăn sáng trước giờ làm thế nào cho kịp']).toEqual([{ id: finding.id, claim: finding.claim, url: finding.url }]);
  expect(posts['Một mẻ bánh được tráng ra sao']).toBeUndefined();

  // Past its days, nothing may be said to rest on it any more.
  await database.brandResearch.updateMany({ where: { brandId: sample.brand.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const bank = await database.ideaBankItem.findMany({ where: { brandId: sample.brand.id } });
  expect(bank.find((row) => row.topic.startsWith('Ăn sáng')).researchIds).toEqual([finding.id]);
  await database.$transaction((tx) => refreshWeekCard(tx, draft.id));
  const [after] = await cardsOf(sample, 'week_review');
  expect(after.payload.body.posts.every((row) => row.research === undefined)).toBe(true);
});

test('one press looks into every angle, the area kept narrow, and pasted words lose who said them', async () => {
  const sample = await shop(['research']);
  await open(sample);
  pages['/bai'] = article;
  const material = 'Nguyễn Văn An\nQuán mở mấy giờ vậy ạ? 0912 345 678\nTrần Thị Bé: bánh có giao tận nơi không @an.nv an@vidu.vn\nhttps://www.tiktok.com/@quan/video/123?_t=ma-rieng';
  await post(sample, `/brands/${sample.brand.id}/research`, { material }).expect(200);
  const rows = await looks(sample);
  expect(rows.map((row) => row.kind).sort()).toEqual(['audience', 'content_trends', 'local_area']);
  const clean = 'Quán mở mấy giờ vậy ạ?\nbánh có giao tận nơi không\nhttps://www.tiktok.com/@quan/video/123';
  for (const row of rows) expect(row.material).toBe(row.kind === 'local_area' ? null : clean);

  const call = await mcp();
  const seen = {};
  // The area never comes back, so the other two do not wait for it for ever.
  for (let index = 0; index < 3 && Object.keys(seen).length < 2; index += 1) {
    const job = await take(call, sample, 'research');
    const brief = JSON.stringify((await call('xem_brief', { ma_viec: job.body.jobId })).body);
    const task = await database.appTask.findUniqueOrThrow({ where: { id: job.body.jobId } });
    const { kind } = await database.brandResearch.findUniqueOrThrow({ where: { id: task.subjectId } });
    if (kind === 'local_area') { expect(brief).toContain('tối đa 6 lần tìm'); expect(brief).toContain('Trả tối đa 4 nhận định'); expect(brief).not.toContain('<khach_dan>'); continue; }
    expect(brief).toContain('<khach_dan>');
    expect(brief).not.toMatch(/Nguyễn Văn An|0912|vidu\.vn/);
    expect((await call('nop_ket_qua', { ma_viec: job.body.jobId, ket_qua: reply([good()]) })).body.outcome).toBe('passed');
    seen[kind] = task.id;
  }
  for (const id of Object.values(seen)) expect((await database.appTask.findUniqueOrThrow({ where: { id } })).context).toEqual({});
  expect((await looks(sample)).filter((row) => row.kind !== 'local_area').map((row) => row.material)).toEqual([null, null]);
  await app.get(BrandResearchService).settleWeeks();
  expect(await cardsOf(sample, 'research_review')).toEqual([]);
  await database.brandResearch.updateMany({ where: { brandId: sample.brand.id, status: 'confirmed' }, data: { finishedAt: new Date(Date.now() - 3 * 3_600_000) } });
  await app.get(BrandResearchService).settleWeeks();
  await app.get(BrandResearchService).settleWeeks();
  const cards = await cardsOf(sample, 'research_review');
  expect(cards.map((card) => card.payload.body.sections.map((section) => section.kind))).toEqual([['audience', 'content_trends']]);
  // Taking one angle away leaves the other on the card.
  const gone = cards[0].payload.body.sections[0].researchId;
  await sample.agent.delete(`/api/v1/research/${gone}`).set('Origin', config.WEB_ORIGIN).expect(200);
  const [left] = await cardsOf(sample, 'research_review');
  expect(left).toMatchObject({ state: 'pending' });
  expect(left.payload.body.sections.map((section) => section.kind)).toEqual(['content_trends']);
});

test('a number of posts other than the approved rhythm is pointed out, never refused', async () => {
  const sample = await shop([]);
  await open(sample);
  await database.brandStrategySection.create({ data: { brandId: sample.brand.id, section: 'rhythm', body: 'Bốn bài mỗi tuần.', data: { perWeek: 4 }, status: 'confirmed', confirmedAt: new Date(), confirmedById: sample.owner.id } });
  expect((await sample.agent.get(`${base(sample)}/week-options`).expect(200)).body).toEqual({ usual: 4 });
  expect((await askWeek(sample, { count: 2 })).body).toMatchObject({ count: 2, usual: 4 });
  expect(await lines(sample)).toContain('Nhịp đăng bạn đã duyệt là 4 bài mỗi tuần, lần này là 2 bài.');
});

test('a week asked for in the chat brings one offer to look; nothing starts before the yes, and nothing is offered again while it is fresh', async () => {
  const quiet = await shop([]);
  const inChat = (sample, body) => app.get(WeekPlans).ask(sample.brand.id, body, sample.owner, { fromChat: true });
  await inChat(quiet, { weekStart: nextMonday(), count: 2 });
  expect(await cardsOf(quiet, 'research_offer')).toEqual([]);

  const sample = await shop(['research']);
  await askWeek(sample, { count: 2 });
  expect(await cardsOf(sample, 'research_offer')).toEqual([]);
  await database.weekDraft.deleteMany({ where: { brandId: sample.brand.id } });
  await inChat(sample, { weekStart: nextMonday(), count: 2 });
  await inChat(sample, { weekStart: nextMonday(), count: 2 });
  const [card, ...more] = await cardsOf(sample, 'research_offer');
  expect(more).toEqual([]);
  expect(card.payload.body.kinds).toEqual(['audience', 'content_trends', 'local_area']);
  expect(JSON.stringify(card.payload)).not.toMatch(/mô hình|agent|AI|MCP/);
  expect(await looks(sample)).toEqual([]);
  // The week itself never waits for the answer.
  expect(await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id } })).toMatchObject({ status: 'drafting', researchUntil: null });

  await act(sample, card, { action: 'primary' }).expect(200);
  await act(sample, card, { action: 'primary' }).expect(200);
  expect((await looks(sample)).map((row) => row.status)).toEqual(['running', 'running', 'running']);
  await database.weekDraft.deleteMany({ where: { brandId: sample.brand.id } });
  await inChat(sample, { weekStart: nextMonday(), count: 2 });
  expect(await cardsOf(sample, 'research_offer')).toHaveLength(1);

  // Past its days it is offered again, and says why; "Để sau" starts nothing.
  await database.brandResearch.updateMany({ where: { brandId: sample.brand.id }, data: { status: 'confirmed', expiresAt: new Date(Date.now() - 1000) } });
  await database.weekDraft.deleteMany({ where: { brandId: sample.brand.id } });
  await inChat(sample, { weekStart: nextMonday(), count: 2 });
  const again = (await cardsOf(sample, 'research_offer'))[1];
  expect(again.payload.body.reason).toMatch(/đã cũ/);
  await act(sample, again, { action: 'secondary' }).expect(200);
  expect(await looks(sample)).toHaveLength(3);
  expect((await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'desc' } })).action).toEqual({ type: 'open_strategy' });
});

test('an admin keeps the blocked sites as bare names, without touching the other settings', async () => {
  const url = '/api/v1/admin/settings';
  const save = (agent, domains) => agent.put(`${url}/research-blocked-domains`).set('Origin', config.WEB_ORIGIN).send({ domains });
  const before = (await admin.get(url).expect(200)).body;
  try {
    expect((await save(admin, ['https://www.Vidu.vn/bai?x=1', 'vidu.vn', 'blog.test-site.com']).expect(200)).body).toEqual({ domains: ['blog.test-site.com', 'vidu.vn'] });
    const { meta, business } = (await admin.get(url).expect(200)).body;
    expect(meta).toEqual({ ...before.meta, researchBlockedDomains: ['blog.test-site.com', 'vidu.vn'] });
    expect(business).toEqual(before.business);
    for (const bad of ['vn', 'com.vn', '10.0.0.1', 'hai chữ', 'javascript:alert(1)']) await save(admin, [bad]).expect(400);
    await save((await shop([])).agent, []).expect(403);
  } finally {
    await save(admin, before.meta.researchBlockedDomains).expect(200);
  }
});
