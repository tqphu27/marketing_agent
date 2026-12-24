require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { AuditService } = require('../dist/modules/audit/audit.service');
const { AiRouteService } = require('../dist/modules/knowledge/ai-routes');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;
const usage = (tokens = 100) => ({ model: 'gpt-6.1-terra', inputTokens: tokens, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 300, latencyMs: 10 });
/** Stand in for the models: each test scripts what they answer. Nothing here calls a real provider. */
const fakeChat = { readyFor: () => true, converse: async () => { throw new Error('Test này chưa đặt câu trả lời.'); } };
const reads = [];
let reading = { kind: 'story', summary: 'Một đoạn chữ viết tay kể chuyện bánh cuốn.', text: 'Mẹ chỉ mình đợi khách gọi mới tráng bánh, bánh nào cũng nóng hổi.' };
const fakeClient = {
  readyFor: () => true,
  complete: async (req) => { reads.push(req); return { data: reading, usage: usage(500) }; },
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false })
    .overrideProvider(CHAT_MODEL).useValue(fakeChat)
    .overrideProvider(MODEL_CLIENT).useValue(fakeClient)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});

beforeEach(() => { reads.length = 0; });
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.video_workflow', 'assistant.chat_compact') AND state = 'created'`;
  await app?.close();
});

async function shop({ attachmentRoute = true } = {}) {
  const email = `${randomUUID()}@chat-files.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  const route = (task) => database.aiRoute.create({ data: { task, scopeKey: brand.id, brandId: brand.id, provider: 'openai', model: 'gpt-6.1-terra', effort: 'low', updatedById: owner.id } });
  await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: brand.id, microUsd: 3_000_000 } });
  await route('chat_reply');
  if (attachmentRoute) await route('chat_attachment');
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}

const post = (sample, path, body) => sample.agent.post(`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send(body);

async function upload(sample, { purpose = 'chat', mime = 'image/png', data = png } = {}) {
  const issued = await post(sample, '/files/upload-url', { purpose, mime, size: data.length }).expect(201);
  const signed = new URL(issued.body.url);
  await sample.agent.put(signed.pathname + signed.search).set('Origin', config.WEB_ORIGIN).set('Content-Type', mime).send(data).expect(200);
  await post(sample, `/files/${issued.body.id}/complete`, {}).expect(200);
  return issued.body.id;
}

const send = (sample, body) => post(sample, `/brands/${sample.brand.id}/chat`, body);
const done = (response) => response.text.trim().split('\n\n').map((raw) => JSON.parse(raw.replace(/^data: /, ''))).find((event) => event.type === 'done').message;
const answer = (text) => ({ text, usage: usage(10), toolCalls: [] });
const tool = (req, name) => req.tools.find((item) => item.name === name);

test('a photo is read once into text; the chat works from that text and may use its words, never anything else', async () => {
  const sample = await shop();
  const fileId = await upload(sample);
  const seen = [];
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    seen.push(req.messages.map((message) => message.text));
    if (seen.length === 1) {
      const story = 'Mẹ chỉ mình đợi khách gọi mới tráng bánh, bánh nào cũng nóng hổi.';
      expect(await tool(req, 'de_xuat_luu_chuyen').run({ chuyen: story })).toBeDefined();
      await expect(tool(req, 'de_xuat_luu_chuyen').run({ chuyen: 'Quán mở từ năm 1990 và từng được báo chí khen ngợi nhiều lần.' })).rejects.toThrow();
    }
    return answer('Đội đã xem file bạn gửi.');
  });
  const clientId = randomUUID();
  const first = await send(sample, { text: '', clientId, attachments: [{ fileId, name: 'chuyen-cua-me.png' }] }).expect(200);
  expect(done(first)).toBeDefined();

  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({ task: 'chat_attachment', provider: 'openai', model: 'gpt-6.1-terra', files: [{ mime: 'image/png' }] });
  expect(reads[0].files[0].data.equals(png)).toBe(true);
  expect(seen[0].at(-1)).toContain('<tep_dinh_kem ten="chuyen-cua-me.png"');
  expect(seen[0].at(-1)).toContain('Mẹ chỉ mình đợi khách gọi mới tráng bánh');
  const row = await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, role: 'user' } });
  expect(row.attachments).toMatchObject([{ fileId, name: 'chuyen-cua-me.png', mime: 'image/png', reading: { kind: 'story' } }]);
  // The thread provides a signed preview for an image the owner sent.
  const thread = await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200);
  expect(thread.body.messages.find((message) => message.role === 'user').attachments).toEqual([{ name: 'chuyen-cua-me.png', kind: 'image', previewUrl: expect.stringContaining('/download?') }]);
  expect(await database.chatReplyBlock.count({ where: { brandId: sample.brand.id } })).toBe(0);

  // The same message sent again is not stored or read twice; a later message still sees the file as text.
  await send(sample, { text: '', clientId, attachments: [{ fileId, name: 'chuyen-cua-me.png' }] }).expect(200);
  expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user' } })).toBe(1);
  await send(sample, { text: 'Vậy làm bài về chuyện đó nhé' }).expect(200);
  expect(reads).toHaveLength(1);
  expect(seen.at(-1).join('\n')).toContain('Mẹ chỉ mình đợi khách gọi mới tráng bánh');
});

test('a file with no model to read it is said so, and the owner is not shown a guess', async () => {
  const sample = await shop({ attachmentRoute: false });
  const { PDFDocument } = require('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const fileId = await upload(sample, { mime: 'application/pdf', data: Buffer.from(await pdf.save()) });
  let last = '';
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => { last = req.messages.at(-1).text; return answer('Đội chưa đọc được file này, bạn gõ lại giúp nhé.'); });
  await send(sample, { text: 'Đây là thực đơn', attachments: [{ fileId, name: 'thuc-don.pdf' }] }).expect(200);
  expect(reads).toHaveLength(0);
  expect(last).toContain('Đội chưa đọc được tệp này.');
  expect(last).toContain('loai="PDF"');
  expect((await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, role: 'user' } })).attachments).toMatchObject([{ failed: true, reading: null }]);
});

test('a file must be this member\'s own, finished, for the chat, and sent once; a message needs words or a file', async () => {
  const sample = await shop();
  const other = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async () => answer('Ok'));
  const name = 'a.png';
  await send(sample, { text: 'x', attachments: [{ fileId: await upload(other), name }] }).expect(404);
  await send(sample, { text: 'x', attachments: [{ fileId: await upload(sample, { purpose: 'dispute' }), name }] }).expect(404);
  await send(sample, { text: 'x', attachments: [{ fileId: randomUUID(), name }] }).expect(404);
  const issued = await post(sample, '/files/upload-url', { purpose: 'chat', mime: 'image/png', size: png.length }).expect(201);
  await send(sample, { text: 'x', attachments: [{ fileId: issued.body.id, name }] }).expect(404);
  await post(sample, '/files/upload-url', { purpose: 'chat', mime: 'image/gif', size: 10 }).expect(400);
  await post(sample, '/files/upload-url', { purpose: 'chat', mime: 'image/png', size: 11 * 1024 * 1024 }).expect(422);
  const four = await Promise.all([1, 2, 3, 4].map(() => upload(sample)));
  await send(sample, { text: 'x', attachments: four.map((fileId) => ({ fileId, name })) }).expect(400);
  await send(sample, { text: '', attachments: [] }).expect(400);
  expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user' } })).toBe(0);

  await send(sample, { text: 'x', attachments: [{ fileId: four[0], name }] }).expect(200);
  await send(sample, { text: 'y', attachments: [{ fileId: four[0], name }] }).expect(400);
  expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user' } })).toBe(1);
});

test('the server\'s default model covers tasks with no row of their own, the judge follows the script writer, and an admin\'s row always wins', async () => {
  const sample = await shop({ attachmentRoute: false });
  const routes = new AiRouteService(database, app.get(AuditService), fakeClient, { ...config, AI_DEFAULT_ROUTE: 'openai/gpt-6.1-terra/low' });
  const none = new AiRouteService(database, app.get(AuditService), fakeClient, { ...config, AI_DEFAULT_ROUTE: undefined });
  const expected = { executor: 'api', provider: 'openai', model: 'gpt-6.1-terra', effort: 'low', enabled: true };
  await database.aiRoute.deleteMany({ where: { task: 'script_write', scopeKey: { in: ['all', sample.brand.id] } } });
  expect(await routes.routeOf('script_write', sample.brand.id)).toEqual(expected);
  expect(await routes.routeOf('caption_write', null)).toEqual(expected);
  expect(await routes.routeOf('chat_attachment', sample.brand.id)).toEqual(expected);
  expect(await routes.routeOf('script_judge', sample.brand.id)).toEqual(expected);
  expect(await routes.routeOf('research', sample.brand.id)).toBeNull();
  expect(await none.routeOf('script_judge', sample.brand.id)).toBeNull();
  expect(await routes.routeOf('plan_draft', sample.brand.id)).toBeNull();
  expect(await none.routeOf('script_write', sample.brand.id)).toBeNull();
  // A row of the brand's own, even one that turns the task off, is not overridden.
  await database.aiRoute.create({ data: { task: 'script_write', scopeKey: sample.brand.id, brandId: sample.brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium', enabled: false, updatedById: sample.owner.id } });
  expect(await routes.routeOf('script_write', sample.brand.id)).toBeNull();
  expect(await routes.routeOf('script_write', null)).toEqual(expected);
  await database.aiRoute.updateMany({ where: { task: 'script_write', scopeKey: sample.brand.id }, data: { enabled: true } });
  expect(await none.routeOf('script_judge', sample.brand.id)).toEqual({ executor: 'api', provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true });
  expect((await routes.list()).tasks.find((task) => task.key === 'script_write').defaultRoute).toEqual({ provider: 'openai', model: 'gpt-6.1-terra', effort: 'low' });
  expect((await none.list()).tasks.find((task) => task.key === 'script_write').defaultRoute).toBeNull();
});

const shots = [
  { description: 'Cận cảnh món vừa ra bếp.', onScreen: 'Bánh cuốn', seconds: 3 },
  { description: 'Quay người kể chuyện tại quán.', onScreen: 'Chị Lan', seconds: 20 },
  { description: 'Đặt món lên bàn.', onScreen: '12 Hàng Gà', seconds: 7 },
];
async function deliveredPost(sample, { status = 'review' } = {}) {
  const brandId = sample.brand.id;
  const weekStart = new Date('2026-12-14T00:00:00Z');
  const plan = await database.plan.upsert({ where: { brandId_weekStart: { brandId, weekStart } }, update: {}, create: { brandId, weekStart, status: 'review' } });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic: 'Bánh cuốn tráng tại chỗ', scheduledAt: new Date(Date.now() + 86_400_000), status: 'approved' } });
  const content = await database.content.create({ data: { brandId, planItemId: item.id, status, caption: 'Bản hai', hashtags: ['#hai'], revisionCount: 1 } });
  const one = await database.contentVersion.create({ data: { brandId, contentId: content.id, version: 1, state: 'ready', caption: 'Bản một', hashtags: ['#mot'], editSpec: { shots }, finishedAt: new Date() } });
  const two = await database.contentVersion.create({ data: { brandId, contentId: content.id, version: 2, state: 'ready', request: 'Ngắn hơn', caption: 'Bản hai', hashtags: ['#hai'], finishedAt: new Date() } });
  await database.content.update({ where: { id: content.id }, data: { currentVersionId: two.id } });
  const card = await database.actionCard.create({ data: { brandId, kind: 'asset_review', expiresAt: new Date(Date.now() + 86_400_000), payload: { title: 'Duyệt', body: { contentId: content.id, caption: 'Bản hai', checks: [], revisionsLeft: 1 } } } });
  return { content, one, two, card };
}
const contents = async (sample) => (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`).expect(200)).body.data;

test('an earlier version goes back on top for free, with its brief, while the owner is still deciding', async () => {
  const sample = await shop();
  const { content, one, two, card } = await deliveredPost(sample);
  const before = (await contents(sample))[0];
  expect(before.earlier).toMatchObject([{ version: 1, caption: 'Bản một', shots: ['3 giây. Cận cảnh món vừa ra bếp.', '20 giây. Quay người kể chuyện tại quán.', '7 giây. Đặt món lên bàn.'] }]);

  const use = (version) => post(sample, `/brands/${sample.brand.id}/contents/${content.id}/use-version`, { version });
  await use(2).expect(409);
  await use(9).expect(404);
  await use(1).expect(204);
  expect(await database.content.findUniqueOrThrow({ where: { id: content.id } })).toMatchObject({ caption: 'Bản một', currentVersionId: one.id, revisionCount: 1, status: 'review' });
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: card.id } })).payload.body.caption).toBe('Bản một');
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id, type: 'charge' } })).toBe(0);
  expect(await database.auditEvent.count({ where: { entity: 'content', entityId: content.id } })).toBe(1);
  const after = (await contents(sample))[0];
  expect(after).toMatchObject({ caption: 'Bản một', revisionCount: 1 });
  expect(after.earlier.map((version) => version.version)).toEqual([2]);
  await use(2).expect(204);
  expect((await database.content.findUniqueOrThrow({ where: { id: content.id } })).currentVersionId).toBe(two.id);

  // Not while the team is rewriting, nor once the owner has approved.
  const making = await database.contentVersion.create({ data: { brandId: sample.brand.id, contentId: content.id, version: 3, state: 'making', request: 'Đổi' } });
  await use(1).expect(409);
  await database.contentVersion.delete({ where: { id: making.id } });
  await database.content.update({ where: { id: content.id }, data: { status: 'approved' } });
  await use(1).expect(409);
  const stranger = await shop();
  await post(stranger, `/brands/${sample.brand.id}/contents/${content.id}/use-version`, { version: 1 }).expect(404);
});

test('a long PDF is sent for reading in page groups with an explicit page limit', async () => {
  const { PDFDocument } = require('pdf-lib');
  const { pdfParts } = require('../dist/modules/owner-chat/chat-document');
  const pdf = await PDFDocument.create();
  for (let page = 0; page < 26; page += 1) pdf.addPage();
  const result = await pdfParts(Buffer.from(await pdf.save()));
  expect(result).toMatchObject({ pageCount: 26, limit: 24 });
  expect(result.parts.map((part) => part.name)).toEqual(['trang 1–8', 'trang 9–16', 'trang 17–24']);
  const counts = await Promise.all(result.parts.map(async (part) => (await PDFDocument.load(part.data)).getPageCount()));
  expect(counts).toEqual([8, 8, 8]);
});
