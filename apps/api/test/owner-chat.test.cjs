require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { CHAT_MODEL, MODEL_CLIENT, ModelWriteError } = require('../dist/modules/knowledge/model-client');
const { capReply, failReply, replyProblem, ReplyGate, chatToolAllowed } = require('../dist/modules/owner-chat/chat-agent');
const { ChatArchive } = require('../dist/modules/owner-chat/chat-archive');
const { CHAT_ARCHIVE_STORAGE } = require('../dist/modules/owner-chat/chat-archive-storage');
const { ChatMemory } = require('../dist/modules/owner-chat/chat-memory');
const { ownerLink, ownerNamedIt, ownerNumbers, wrongBrandOf } = require('../dist/modules/owner-chat/owner-words');
const { weekStartOf } = require('../dist/modules/assistant/week');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;
const archiveFiles = new Map();
const archiveStorage = {
  read: async (key) => archiveFiles.get(key),
  writeOnce: async (key, data) => { if (!archiveFiles.has(key)) archiveFiles.set(key, data); },
};
const usage = (tokens = 100) => ({ model: 'claude-sonnet-5-5', inputTokens: tokens, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 300, latencyMs: 10 });
/** Stands in for the model: each test scripts what it does. Nothing here calls a real provider. */
const fakeChat = {
  readyFor: () => true,
  converse: async () => { throw new Error('Test này chưa đặt câu trả lời.'); },
};

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, CHAT_DAILY_TOKEN_CAP: 1000 })
    .overrideProvider(CHAT_ARCHIVE_STORAGE).useValue(archiveStorage)
    .overrideProvider(CHAT_MODEL).useValue(fakeChat)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});

afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  // Posts these tests start without waiting for them would hold up the next file: the worker takes one job every two seconds.
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.video_workflow', 'assistant.week_draft') AND state = 'created'`;
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.brand_extract' AND state = 'created'`;
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.chat_compact' AND state = 'created'`;
  await app?.close();
});

async function shop({ route = true, credits = 120, allowance = 3_000_000 } = {}) {
  const email = `${randomUUID()}@owner-chat.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  if (credits) await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits, balanceAfter: credits } });
  if (allowance) await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: brand.id, microUsd: allowance } });
  if (route) await database.aiRoute.create({ data: { task: 'chat_reply', scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: owner.id } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}

async function events(sample, text, extra = {}) {
  const response = await sample.agent.post(`/api/v1/brands/${sample.brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text, ...extra }).expect(200);
  return response.text.trim().split('\n\n').map((raw) => JSON.parse(raw.replace(/^data: /, '')));
}
const ask = async (sample, text, extra) => (await events(sample, text, extra)).find((event) => event.type === 'done').message;
const say = async (sample, text) => (await ask(sample, text)).text;
const answer = (text) => ({ text, usage: usage(10), toolCalls: [] });
const inDays = (days) => new Date(Date.now() + days * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);

/** A post waiting for the owner's approval, as the content line leaves it: plan item, content and card. */
async function waitingPost(sample, topic) {
  const brandId = sample.brand.id;
  const weekStart = new Date(`${weekStartOf(new Date())}T00:00:00Z`);
  const plan = await database.plan.upsert({ where: { brandId_weekStart: { brandId, weekStart } }, update: {}, create: { brandId, weekStart, status: 'review' } });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: new Date(Date.now() + 86_400_000), status: 'approved' } });
  const content = await database.content.create({ data: { brandId, planItemId: item.id, status: 'review', caption: `Caption ${topic}` } });
  const card = await database.actionCard.create({ data: { brandId, kind: 'asset_review', expiresAt: new Date(Date.now() + 86_400_000), payload: { title: 'Duyệt', body: { contentId: content.id, caption: 'x', checks: [], revisionsLeft: 1 } } } });
  return { plan, item, content, card };
}

const tool = (request, name) => request.tools.find((item) => item.name === name);

test('the reply checks block internal words, ids and claims of what only the owner can do', () => {
  expect(replyProblem('Dạ, bánh cuốn trứng giá 35.000đ bạn nhé.', new Set())).toBeNull();
  // Asked who they are talking to, the chat may say what its header says (Q10); no other mention passes.
  expect(replyProblem('Mình là trợ lý AI của đội, không phải người thật.', new Set())).toBeNull();
  for (const text of ['Đội dùng AI để viết bài.', 'Mình là trợ lý AI chạy trên mô hình GPT.', 'Mình là một AI.']) expect(replyProblem(text, new Set())).toMatch(/nội bộ/);
  // "ai" means "who": an ordinary question is not the word AI.
  for (const text of ['Bạn muốn ai lên hình?', 'Ai quay video giúp bạn?', 'Chưa có ai đặt bàn.']) expect(replyProblem(text, new Set())).toBeNull();
  expect(replyProblem('Mình đã gọi xem_ke_hoach rồi.', new Set())).toMatch(/tên hàm/);
  expect(replyProblem(`Mã bài 3f1c2a4e-1b2c-4d5e-8f90-1234567890ab`, new Set())).toMatch(/mã nội bộ/);
  expect(replyProblem('Mình đã nạp 100 credit cho bạn.', new Set(['de_xuat_nap_credit']))).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã tạo thẻ nạp, bạn bấm nhé.', new Set())).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã tạo thẻ nạp, bạn bấm nhé.', new Set(['de_xuat_nap_credit']))).toBeNull();
  expect(replyProblem('Bạn đã duyệt kế hoạch tuần này rồi.', new Set())).toBeNull();
});

test('the answer to "person or machine" passes the check against copying the instructions', () => {
  const { defaultPrompts } = require('../dist/modules/knowledge/prompt-defaults');
  const { secretGrams, aiLine } = require('../dist/modules/owner-chat/reply-guard');
  const instructions = JSON.stringify(defaultPrompts);
  expect(instructions).toContain(aiLine);
  expect(replyProblem(`${aiLine}.`, new Set(), secretGrams(defaultPrompts.chat_reply.text ?? instructions))).toBeNull();
});

test('without a chat route the owner gets the fixed reply and the model is not called', async () => {
  const sample = await shop({ route: false });
  const converse = jest.spyOn(fakeChat, 'converse');
  expect(await say(sample, 'Chào đội')).toMatch(/Phần trả lời thông minh đang được hoàn thiện/);
  expect(converse).not.toHaveBeenCalled();
});

test('the model answers from the brand it reads with tools, every tool call is logged, and usage counts for the day', async () => {
  const sample = await shop();
  let seen;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    seen = req;
    const profile = await tool(req, 'xem_thuong_hieu').run({});
    const money = await tool(req, 'xem_chi_phi').run({});
    return { text: `Quán ${profile.ten} có ${profile.mon[0].ten} giá ${profile.mon[0].gia}, số dư ${money.so_du} credit.`, usage: usage(), toolCalls: [] };
  });
  const text = await say(sample, 'Quán mình đang bán gì, còn bao nhiêu credit?');
  expect(text).toBe('Quán Bánh cuốn Lan có Bánh cuốn trứng giá 35.000đ, số dư 120 credit.');
  // The brand is in the system text; the owner's message is the last one; tools never take a brand id.
  expect(seen.context).toContain('Bánh cuốn Lan');
  expect(seen.context).toContain('Số dư: 120 credit');
  expect(seen.messages.at(-1)).toEqual({ role: 'user', text: 'Quán mình đang bán gì, còn bao nhiêu credit?' });
  expect(seen.tools.every((item) => !JSON.stringify(item.inputSchema).includes('brand'))).toBe(true);
  expect(seen).toMatchObject({ task: 'chat_reply', provider: 'anthropic', model: 'claude-sonnet-5-5', maxSteps: config.CHAT_MAX_TOOL_STEPS });

  const calls = await database.chatToolCall.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
  expect(calls.map((row) => [row.tool, row.status])).toEqual([['xem_thuong_hieu', 'ok'], ['xem_chi_phi', 'ok']]);
  const day = await database.chatUsageDaily.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(day).toMatchObject({ inputTokens: 100, outputTokens: 20, costMicroUsd: 300, turns: 1 });
  // The turn is scoped to the owner's message, so the gateway logs it on the call.
  const message = await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, role: 'user' } });
  expect(calls.every((row) => row.messageId === message.id)).toBe(true);
});

test('a top-up only makes a card for the owner to tap, once, and the balance does not move', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await tool(req, 'de_xuat_nap_credit').run({ so_credit: 200, ly_do: 'Tuần sau làm thêm 3 video' });
    const again = await tool(req, 'de_xuat_nap_credit').run({ so_credit: 200, ly_do: 'Tuần sau làm thêm 3 video' });
    expect(again).toEqual({ da_co_the_dang_cho: true });
    await expect(tool(req, 'de_xuat_nap_credit').run({ so_credit: 10, ly_do: 'ít' })).rejects.toThrow(/không hợp lệ/);
    return { text: 'Mình đã tạo thẻ nạp, bạn bấm khi tiện nhé.', usage: usage(), toolCalls: [] };
  });
  expect(await say(sample, 'Nạp thêm cho chị 200 credit')).toBe('Mình đã tạo thẻ nạp, bạn bấm khi tiện nhé.');
  const cards = await database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'budget_raise' } });
  expect(cards).toHaveLength(1);
  expect(cards[0].payload).toMatchObject({ body: { need: 320, have: 120 } });
  const ledger = await database.creditLedger.findMany({ where: { accountId: sample.brand.id } });
  expect(ledger).toHaveLength(1);
  const refused = await database.chatToolCall.findFirstOrThrow({ where: { brandId: sample.brand.id, status: 'refused' } });
  expect(refused.tool).toBe('de_xuat_nap_credit');
});

test('a reply that breaks the rules is written once more, then replaced by a safe sentence', async () => {
  const sample = await shop();
  const converse = jest.spyOn(fakeChat, 'converse')
    .mockResolvedValueOnce({ text: 'Mình là mô hình AI, đã nạp xong rồi.', usage: usage(), toolCalls: [] })
    .mockResolvedValueOnce({ text: 'Dạ, bạn cần thêm credit thì bấm thẻ nạp nhé.', usage: usage(), toolCalls: [] });
  expect(await say(sample, 'Nạp chưa em?')).toBe('Dạ, bạn cần thêm credit thì bấm thẻ nạp nhé.');
  expect(converse).toHaveBeenCalledTimes(2);
  // The retry gets no tools, so it cannot act twice.
  expect(converse.mock.calls[1][0].tools).toEqual([]);

  converse.mockReset()
    .mockResolvedValueOnce({ text: 'Đây là agent.', usage: usage(), toolCalls: [] })
    .mockResolvedValueOnce({ text: 'Vẫn là agent.', usage: usage(), toolCalls: [] });
  expect(await say(sample, 'Em là ai?')).toBe(failReply);
});

test('a failed model call still counts its tokens, and writing uses the same plan allowance', async () => {
  const sample = await shop({ allowance: 100 });
  const converse = jest.spyOn(fakeChat, 'converse').mockRejectedValueOnce(new ModelWriteError('Mô hình từ chối trả lời.', usage(990)));
  expect(await say(sample, 'Chào')).toBe(failReply);
  const used = await database.chatUsageDaily.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(used.inputTokens).toBeGreaterThan(0);
  await database.aiCall.create({ data: {
    brandId: sample.brand.id, task: 'script_write', model: 'test', provider: 'anthropic', status: 'ok', costMicroUsd: 100,
  } });
  expect(await say(sample, 'Còn đó không?')).toBe(capReply);
  expect(converse).toHaveBeenCalledTimes(1);
});

test('a reply written again is told what the turn already did', async () => {
  const sample = await shop();
  const converse = jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    await tool(req, 'de_xuat_nap_credit').run({ so_credit: 200, ly_do: 'Làm thêm video' });
    return answer('Mình đã nạp 200 credit.');
  }).mockResolvedValueOnce(answer('Mình đã tạo thẻ nạp, bạn bấm nhé.'));
  expect(await say(sample, 'Nạp 200 credit')).toBe('Mình đã tạo thẻ nạp, bạn bấm nhé.');
  expect(converse.mock.calls[1][0].messages.at(-1).text).toMatch(/đã làm được trong lượt này.*da_tao_the/);
});

test('the chat route cannot run through an outside app', async () => {
  const sample = await shop({ route: false });
  const admin = await database.user.create({ data: { name: 'Admin', email: `${randomUUID()}@owner-chat.test`, role: 'admin' } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: admin.email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: admin.email, code: config.DEV_OTP_CODE }).expect(200);
  const route = { executor: 'mcp', provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', enabled: true };
  await agent.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN)
    .send({ task: 'chat_reply', brandId: sample.brand.id, route, reason: 'Thử chat qua app ngoài' }).expect(400);
  await agent.post('/api/v1/admin/ai-routes').set('Origin', config.WEB_ORIGIN)
    .send({ task: 'chat_reply', brandId: sample.brand.id, route: { ...route, executor: 'api' }, reason: 'Bật chat cho quán thử' }).expect((response) => {
      if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
    });
});

async function staff(role) {
  const user = await database.user.create({ data: { name: role === 'admin' ? 'Admin' : 'Vận hành', email: `${randomUUID()}@owner-chat.test`, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: user.email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: user.email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, agent };
}

test('an admin sets a brand its own chat limits, audited; ops can read but not change them', async () => {
  const sample = await shop();
  const admin = await staff('admin');
  const ops = await staff('ops');
  const limit = { dailyTokenCap: 5000, maxToolSteps: 3 };
  await ops.agent.post('/api/v1/admin/chat-limits').set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, limit, reason: 'Quán thử nghiệm' }).expect(403);
  await admin.agent.post('/api/v1/admin/chat-limits').set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, limit: { ...limit, maxToolSteps: 40 }, reason: 'Quá nhiều bước' }).expect(400);
  const saved = (await admin.agent.post('/api/v1/admin/chat-limits').set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, limit, reason: 'Quán thử nghiệm' }).expect(201)).body;
  expect(saved.limits).toEqual(expect.arrayContaining([expect.objectContaining({ brandId: sample.brand.id, ...limit, updatedByName: 'Admin' })]));
  const audit = await database.auditEvent.findFirstOrThrow({ where: { entity: 'chat_limit', actorId: admin.user.id } });
  expect(audit).toMatchObject({ from: 'inherit', to: '3 bước' });

  let steps;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => { steps = req.maxSteps; return { text: 'Dạ.', usage: usage(4000), toolCalls: [] }; });
  await say(sample, 'Chào');
  expect(steps).toBe(3);
  // Both turns can complete, without the former daily cap.
  expect(await say(sample, 'Còn đó không?')).toBe('Dạ.');

  // Removing the brand's row falls back to the server default.
  await admin.agent.post('/api/v1/admin/chat-limits').set('Origin', config.WEB_ORIGIN).send({ brandId: sample.brand.id, limit: null, reason: 'Hết thử nghiệm' }).expect(201);
  expect(await database.chatLimit.findUnique({ where: { scopeKey: sample.brand.id } })).toBeNull();
  const usageAll = (await ops.agent.get('/api/v1/admin/ai-usage?days=7').expect(200)).body;
  expect(usageAll.defaults).toEqual({ dailyTokenCap: 1000, maxToolSteps: config.CHAT_MAX_TOOL_STEPS });
  expect(usageAll.brands.find((row) => row.brandId === sample.brand.id)).toMatchObject({ chatTurnsToday: 2, chatTokensToday: 8040, dailyTokenCap: 1000 });
});

test('a brand\'s usage shows blocked replies and what the chat looked up, and reading it is logged', async () => {
  const sample = await shop();
  const ops = await staff('ops');
  jest.spyOn(fakeChat, 'converse')
    .mockImplementationOnce(async (req) => { await tool(req, 'xem_ke_hoach').run({ tuan: null }); return { text: 'Mình là agent.', usage: usage(), toolCalls: [] }; })
    .mockResolvedValueOnce({ text: 'Vẫn là agent.', usage: usage(), toolCalls: [] });
  expect(await say(sample, 'Tuần này có gì?')).toBe(failReply);

  const body = (await ops.agent.get(`/api/v1/admin/ai-usage/brands/${sample.brand.id}?days=7`).expect(200)).body;
  expect(body.blocked.map((row) => [row.text, row.final])).toEqual([['Vẫn là agent.', true], ['Mình là agent.', false]]);
  expect(body.tools.map((row) => [row.tool, row.status])).toEqual([['xem_ke_hoach', 'ok']]);
  await ops.agent.get(`/api/v1/admin/ai-usage/brands/${sample.brand.id}`).expect(200);
  const views = await database.auditEvent.findMany({ where: { entity: 'brand', entityId: sample.brand.id, to: 'chat_usage_viewed' } });
  expect(views).toHaveLength(1);
  expect((await ops.agent.get('/api/v1/admin/ai-usage').expect(200)).body.brands.find((row) => row.brandId === sample.brand.id).blockedReplies).toBe(2);
  // The owner cannot read the admin view.
  await sample.agent.get(`/api/v1/admin/ai-usage/brands/${sample.brand.id}`).expect(403);
});

test('code spots a message meant for another brand, without mistaking ordinary words for names', () => {
  const lan = { id: '1', name: 'Bánh cuốn Lan', dishes: ['Bánh cuốn trứng', 'Chả quế'] };
  const pho = { id: '2', name: 'Phở Thìn', dishes: ['Phở bò tái', 'Bánh cuốn', 'Trà'] };
  const mai = { id: '3', name: 'Mai', dishes: [] };
  const of = (text, current = lan) => wrongBrandOf(text, current, [lan, pho, mai].filter((item) => item !== current))?.name ?? null;
  expect(of('Làm video cho Phở Thìn nhé')).toBe('Phở Thìn');
  expect(of('lam video pho bo tai nhe')).toBe('Phở Thìn');
  expect(of('Video phở bò tái cho Bánh cuốn Lan')).toBeNull();
  // Both sell a kind of bánh cuốn; "trả" is not "Trà"; "ngày mai" is not the channel Mai, "kênh Mai" is.
  expect(of('Tuần sau làm video bánh cuốn')).toBeNull();
  expect(of('Khách trả lời chưa, mai đăng bài nhé')).toBeNull();
  expect(of('Đăng lên kênh Mai giúp chị')).toBe('Mai');
  // A personal channel without a menu may talk about any dish.
  expect(of('Kể chuyện phở bò tái', mai)).toBeNull();

  expect(ownerNamedIt('bài đó', ['Sửa bài đó cho chị'])).toBe(false);
  expect(ownerNamedIt('bai do', ['sua bai do cho chi'])).toBe(false);
  expect(ownerNamedIt('bài chả quế', ['Sửa bài chả quế cho chị'])).toBe(true);
  expect(ownerNamedIt('bài chả quế', ['Sửa bài đó cho chị'])).toBe(false);
});

test('the reply is shown sentence by sentence, and a sentence that breaks the rules is never shown', () => {
  const seen = [];
  const gate = new ReplyGate((event) => seen.push(event.type === 'reset' ? 'RESET' : event.delta), new Set());
  for (const delta of ['Món này 35', '.000đ ', 'bạn nhé. Mình', ' đã nạp', ' credit rồi. Xong.']) gate.push(delta);
  expect(seen).toEqual(['Món này 35.000đ bạn nhé.']);
  gate.push(null);
  gate.push('Bạn bấm thẻ nhé. Cảm');
  gate.finish('Bạn bấm thẻ nhé. Cảm ơn.');
  expect(seen).toEqual(['Món này 35.000đ bạn nhé.', 'RESET', 'Bạn bấm thẻ nhé.', ' Cảm ơn.']);
});

test('a message naming another of the owner\'s brands is asked back with a button, and can still be kept', async () => {
  const sample = await shop();
  const other = await database.brand.create({ data: { name: 'Phở Gia Truyền Hà', industry: 'fnb', members: { create: { userId: sample.owner.id, role: 'brand_owner' } } } });
  // Somebody else's brand with the same dish must never be named.
  await database.brand.create({ data: { name: 'Quán Người Lạ', industry: 'fnb' } });
  const converse = jest.spyOn(fakeChat, 'converse').mockResolvedValue(answer('Dạ được.'));
  const text = 'Làm cho Phở Gia Truyền Hà một video';
  const reply = await ask(sample, text);
  expect(reply.text).toContain('Bạn muốn nhắn cho Phở Gia Truyền Hà?');
  expect(reply.action).toEqual({ type: 'open_brand', brandId: other.id, brandName: 'Phở Gia Truyền Hà', text });
  expect(await say(sample, 'Làm cho Quán Người Lạ một video')).toBe('Dạ được.');
  expect(converse).toHaveBeenCalledTimes(1);
  // The stray message and the question are not part of what the team reads for this brand.
  expect(converse.mock.calls[0][0].messages.map((row) => row.text)).toEqual(['Làm cho Quán Người Lạ một video']);
  expect((await ask(sample, text, { keepBrand: true })).text).toBe('Dạ được.');
});

test('a change to an answer on file shows the owner what it replaces, and bold marks never reach them', async () => {
  const sample = await shop();
  await database.brandAnswer.create({ data: { brandId: sample.brand.id, field: 'facts.hours', text: 'Mở 6:00 đến 13:30 mỗi ngày.', status: 'confirmed' } });
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await tool(req, 'de_xuat_ghi_nho').run({ loai: 'facts.hours', noi_dung: 'Mở 6:00 đến 13:30, nghỉ thứ Hai.' });
    await expect(tool(req, 'de_xuat_ghi_nho').run({ loai: 'other', noi_dung: 'x'.repeat(301) })).rejects.toThrow(/300/);
    req.onText('Bạn xác nhận *');
    req.onText('*trên thẻ** nhé. ');
    return answer('Bạn xác nhận **trên thẻ** nhé. Cảm ơn bạn.');
  });
  const seen = await events(sample, 'quán nghỉ thứ hai nhé');
  expect(JSON.stringify(seen)).not.toContain('**');
  expect(seen.filter((event) => event.type === 'text').map((event) => event.delta).join('')).toBe('Bạn xác nhận trên thẻ nhé. Cảm ơn bạn.');
  const card = await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, card: { kind: 'fact_review' } } });
  expect(card.text).toContain('Đang ghi: «Mở 6:00 đến 13:30 mỗi ngày.»');
});

test('plan 10.3: one message becomes a post for next week and a note the owner confirms', async () => {
  const sample = await shop();
  const day = inDays(6);
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const post = { mon: 'bánh cuốn trứng', chu_de: 'Bánh cuốn tráng tại chỗ', y_chinh: 'Bánh cuốn tráng tại chỗ, ăn nóng', ngay: day, chi_nhanh: null, chuyen: null };
    expect(await tool(req, 'tao_bai_moi').run(post)).toMatchObject({ da_nhan: true, mon: 'Bánh cuốn trứng' });
    expect(await tool(req, 'tao_bai_moi').run(post)).toEqual({ da_giao_truoc_do: true });
    await expect(tool(req, 'tao_bai_moi').run({ ...post, mon: 'Bún chả' })).rejects.toThrow(/không có «Bún chả»/);
    await expect(tool(req, 'tao_bai_moi').run({ ...post, ngay: inDays(0) })).rejects.toThrow(/sau hôm nay/);
    expect(await tool(req, 'de_xuat_ghi_nho').run({ loai: 'facts.hours', noi_dung: 'Quán nghỉ thứ Hai' })).toEqual({ da_tao_the: true });
    expect(await tool(req, 'de_xuat_ghi_nho').run({ loai: 'facts.hours', noi_dung: 'quán nghỉ thứ hai' })).toEqual({ da_co_the_dang_cho: true });
    return answer('Đội nhận rồi, sẽ gửi kế hoạch để bạn duyệt nhé.');
  });
  await say(sample, 'Tuần sau làm cho chị 1 video bánh cuốn, nhấn mạnh là tráng tại chỗ nhé. À quán nghỉ thứ Hai đấy.');

  const ideas = await database.contentIdea.findMany({ where: { brandId: sample.brand.id }, include: { jobs: true } });
  expect(ideas).toHaveLength(1);
  expect(new Date(ideas[0].scheduledAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10)).toBe(day);
  expect(ideas[0].jobs.map((job) => [job.kind, job.state])).toEqual([['plan_draft', 'queued']]);
  // Nothing is charged, and the owner's own message is the only one of theirs in the thread.
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id } })).toBe(1);
  expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user' } })).toBe(1);

  expect(await database.brandFact.count({ where: { brandId: sample.brand.id } })).toBe(0);
  const note = await database.brandAnswer.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(note).toMatchObject({ status: 'proposed', field: 'facts.hours', source: 'chat', sourceMessageId: expect.any(String) });
  const card = await database.actionCard.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'fact_review' } });
  await sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'primary' }).expect(200);
  expect(await database.brandAnswer.findUniqueOrThrow({ where: { id: note.id } })).toMatchObject({ status: 'confirmed', confirmedById: sample.owner.id });
});

test('an owner without an idea leaves it to the team, which picks the dish and topic, once per message', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const result = await tool(req, 'tu_len_bai').run({ so_bai: 2, mon: null, ngay: null });
    expect(result.da_nhan).toBe(2);
    expect(new Set(result.bai.map((row) => row.chu_de)).size).toBe(2);
    expect(await tool(req, 'tu_len_bai').run({ so_bai: 2, mon: null, ngay: null })).toEqual({ da_giao_truoc_do: true });
    await expect(tool(req, 'tu_len_bai').run({ so_bai: 4, mon: null, ngay: null })).rejects.toThrow(/không hợp lệ/);
    return answer('Đội đã lên 2 bài, sẽ gửi kế hoạch để bạn duyệt nhé.');
  });
  expect(await say(sample, 'Mình chưa có ý gì, đội tự lên 2 bài giúp mình')).toContain('Đội đã lên 2 bài');
  expect(await database.contentIdea.count({ where: { brandId: sample.brand.id } })).toBe(2);
  expect(await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user' } })).toBe(1);
});

const settle = (sample, card, action) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action });
const changeCards = (sample, state = 'pending') => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'fact_review', state }, orderBy: { createdAt: 'asc' } });
const lastText = async (sample) => (await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'desc' } })).text;
const itemChange = (viec, muc, rest = {}) => ({ viec, muc, ten_moi: null, loai: null, gia: null, ghi_chu: null, bo_gia: false, ...rest });

test('a new price waits on a card, joins a later change to the same dish, and is saved only on the owner\'s yes', async () => {
  const sample = await shop();
  const dish = () => database.menuItem.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  const { id } = await dish();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const change = tool(req, 'de_xuat_sua_ho_so');
    await expect(change.run(itemChange('sua', 'Phở bò', { gia: 50000 }))).rejects.toThrow(/Hồ sơ không có/);
    await expect(change.run(itemChange('sua', 'Bánh cuốn trứng'))).rejects.toThrow(/Chưa rõ đổi gì/);
    await expect(change.run(itemChange('sua', 'Bánh cuốn trứng', { gia: 35000 }))).rejects.toThrow(/đúng như vậy rồi/);
    expect(await change.run(itemChange('sua', 'banh cuon trung', { gia: 45000 }))).toMatchObject({ da_tao_the: true, tren_the: 'Bánh cuốn trứng: giá 35.000đ → 45.000đ' });
    expect(await change.run(itemChange('sua', 'Bánh cuốn trứng', { gia: 45000 }))).toEqual({ da_co_the_dang_cho: true });
    await change.run(itemChange('sua', 'Bánh cuốn trứng', { ghi_chu: 'Hai trứng' }));
    return answer('Bạn xem thẻ rồi bấm Đúng giúp mình nhé.');
  });
  await say(sample, 'Bánh cuốn trứng lên 45k, giờ có hai trứng');
  expect(await dish()).toMatchObject({ priceVnd: 35000, note: null });
  const [card, ...others] = await changeCards(sample);
  expect(others).toEqual([]);
  expect(card.payload.body.text).toBe('Bánh cuốn trứng: giá 35.000đ → 45.000đ; ghi chú «Hai trứng»');
  const refused = await database.chatToolCall.findMany({ where: { brandId: sample.brand.id, status: { not: 'ok' } } });
  expect(refused.map((row) => row.status)).toEqual(['refused', 'refused', 'refused']);

  // Renamed on the profile page meanwhile: the card changes only what it names.
  await database.menuItem.update({ where: { id }, data: { name: 'Bánh cuốn hai trứng' } });
  const post = await waitingPost(sample, 'Trứng đập tại chỗ');
  const idea = await database.contentIdea.create({ data: { brandId: sample.brand.id, menuItemId: id, personaName: 'Lan', materialKey: 'x', topic: 'Trứng đập tại chỗ', keyMessage: 'Trứng đập tại chỗ cho khách xem.', scheduledAt: new Date(), credits: 10 } });
  await database.planItem.update({ where: { id: post.item.id }, data: { ideaId: idea.id } });
  await settle(sample, card, 'primary').expect(200);
  await settle(sample, card, 'primary').expect(200);
  expect(await dish()).toMatchObject({ id, name: 'Bánh cuốn hai trứng', priceVnd: 45000, note: 'Hai trứng' });
  expect(await lastText(sample)).toContain('«Trứng đập tại chỗ») viết theo thông tin cũ');
});

test('a dish is added and stopped through cards; "Không đúng" leaves the profile alone', async () => {
  const sample = await shop();
  const names = async () => (await database.menuItem.findMany({ where: { brandId: sample.brand.id, archivedAt: null }, orderBy: { name: 'asc' } })).map((row) => [row.name, row.kind, row.priceVnd]);
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const change = tool(req, 'de_xuat_sua_ho_so');
    await expect(change.run(itemChange('them', 'bánh cuốn TRỨNG'))).rejects.toThrow(/Hồ sơ đã có/);
    await expect(change.run(itemChange('them', 'Nước sâm', { gia: 12000, ghi_chu: '12.000đ một ly' }))).rejects.toThrow(/không ghi giá/);
    await change.run(itemChange('them', 'Nước sâm', { gia: 12000 }));
    await change.run(itemChange('them', 'Trà đá', { gia: 3000 }));
    await change.run(itemChange('ngung', 'Bánh cuốn trứng'));
    return answer('Bạn xem các thẻ nhé.');
  });
  await say(sample, 'Thêm nước sâm 12k, trà đá 3k, nghỉ bán bánh cuốn trứng');
  const [sam, tea, stop] = await changeCards(sample);
  await settle(sample, sam, 'primary').expect(200);
  await settle(sample, tea, 'secondary').expect(200);
  expect(await names()).toEqual([['Bánh cuốn trứng', 'dish', 35000], ['Nước sâm', 'dish', 12000]]);
  await settle(sample, stop, 'primary').expect(200);
  expect(await names()).toEqual([['Nước sâm', 'dish', 12000]]);
});

test('a true story is kept after the owner\'s yes, under the same rules as the profile page', async () => {
  const sample = await shop();
  const text = 'Hôm qua có chú xe ôm ghé ăn, kể hồi nhỏ má chú cũng tráng bánh cuốn.';
  const stories = () => database.brandMaterial.findMany({ where: { brandId: sample.brand.id } });
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const story = tool(req, 'de_xuat_luu_chuyen');
    await expect(story.run({ chuyen: `${text} Chú trả 35k.` })).rejects.toThrow(/không ghi giá/);
    expect(await story.run({ chuyen: text })).toMatchObject({ da_tao_the: true });
    expect(await story.run({ chuyen: text })).toEqual({ da_co_the_dang_cho: true });
    return answer('Bạn bấm Đúng để đội lưu nhé.');
  });
  await say(sample, text);
  expect(await stories()).toEqual([]);
  const [card] = await changeCards(sample);
  await settle(sample, card, 'primary').expect(200);
  expect(await stories()).toMatchObject([{ text, confirmedById: sample.owner.id }]);

  // While a post waits for its own story, that card is the place for it.
  await database.actionCard.create({ data: { brandId: sample.brand.id, kind: 'question', expiresAt: new Date(Date.now() + 86_400_000), payload: { title: 'Chuyện', workflowRunId: randomUUID(), body: { question: 'Kể giúp mình', options: [] } } } });
  fakeChat.converse.mockImplementation(async (req) => {
    await expect(tool(req, 'de_xuat_luu_chuyen').run({ chuyen: 'Một chuyện khác, hôm nay mưa mà khách vẫn ngồi chờ bánh.' })).rejects.toThrow(/thẻ riêng/);
    return answer('Bạn kể vào thẻ đang chờ giúp mình nhé.');
  });
  await say(sample, 'Kể thêm chuyện khác nè');
});

test('a post asked for with a story carries it, in the owner\'s words only, and a story on file is reused', async () => {
  const sample = await shop();
  const post = (chuyen, rest = {}) => ({ mon: 'Bánh cuốn trứng', chu_de: 'Bé gái mua bánh cho cô giáo', y_chinh: 'Một bé gái xin mua thêm đĩa bánh cho cô giáo.', ngay: null, chi_nhanh: null, chuyen, ...rest });
  const told = 'Sáng nay có bé gái xin má mua thêm dĩa bánh cuốn mang cho cô giáo.';
  const filed = await database.brandMaterial.create({ data: { brandId: sample.brand.id, key: `story.${randomUUID()}`, text: 'Ông nội tráng bánh từ hồi còn gánh hàng rong quanh chợ.', confirmedById: sample.owner.id } });
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const make = tool(req, 'tao_bai_moi');
    await expect(make.run(post(`${told} Thầy hiệu trưởng xúc động đến rơi nước mắt, cả lớp vỗ tay rần rần.`))).rejects.toThrow(/chưa nói/);
    expect(await make.run(post(told))).toMatchObject({ da_nhan: true });
    expect(await make.run(post('Ông nội tráng bánh từ hồi còn gánh hàng rong.', { ngay: inDays(5) }))).toMatchObject({ da_nhan: true });
    return answer('Đội đã nhận hai bài, sẽ gửi kế hoạch để bạn duyệt.');
  });
  await say(sample, `${told} Làm bài về chuyện này, với bài ông nội gánh hàng rong nữa`);
  const ideas = await database.contentIdea.findMany({ where: { brandId: sample.brand.id }, orderBy: { scheduledAt: 'asc' } });
  const stories = await database.brandMaterial.findMany({ where: { brandId: sample.brand.id } });
  expect(ideas.map((idea) => stories.find((row) => row.key === idea.materialKey)?.text)).toEqual([told, filed.text]);
  expect(stories).toHaveLength(2);
});

test('links are read only as the owner sent them, and one reading runs at a time', async () => {
  expect(ownerLink('https://beplamo.vn/', ['trang của mình là beplamo.vn, xem giúp'])).toBe('https://beplamo.vn');
  expect(ownerLink('https://facebook.com/Lan', ['(https://www.facebook.com/Lan)'])).toBe('https://www.facebook.com/Lan');
  expect(ownerLink('https://khac.vn', ['beplamo.vn'])).toBeNull();
  expect(ownerLink('lan', ['quán lan'])).toBeNull();
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const read = tool(req, 'tao_ho_so_tu_link');
    await expect(read.run({ link: ['https://noi-khac.vn'] })).rejects.toThrow(/đúng như chủ thương hiệu đã gửi/);
    expect(await read.run({ link: ['https://banhcuonlan.vn'] })).toMatchObject({ da_nhan: true });
    await expect(read.run({ link: ['https://banhcuonlan.vn'] })).rejects.toThrow(/đang đọc/);
    return answer('Đội đang đọc, xong sẽ gửi thẻ cho bạn.');
  });
  await say(sample, 'Trang của mình nè banhcuonlan.vn');
  const card = await database.actionCard.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'link_input' } });
  expect(card).toMatchObject({ state: 'confirmed', payload: { body: { reading: true } }, result: { data: { links: ['https://banhcuonlan.vn'] } } });
});

test('results come from the numbers on file; a post without any says so', async () => {
  const sample = await shop();
  for (const [topic, views] of [['Bài A', 1200], ['Bài B', null]]) {
    const { content } = await waitingPost(sample, topic);
    await database.content.update({ where: { id: content.id }, data: { status: 'posted', postedAt: new Date(Date.now() - 3 * 86_400_000) } });
    if (views) await database.contentMetric.create({ data: { brandId: sample.brand.id, contentId: content.id, checkpointHours: 24, views, likes: 30, comments: 2, shares: 1, saves: 0, source: 'manual' } });
  }
  let seen;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    seen = await tool(req, 'xem_so_lieu').run({ khoang: null });
    return answer('Bài A được 1.200 lượt xem.');
  });
  await say(sample, 'Bài nào nhiều view nhất?');
  expect(seen).toMatchObject({ so_ngay: 30, tong: { bai_da_dang: 2, luot_xem: 1200 }, bai_chua_co_so_lieu: 1, bai: [{ chu_de: 'Bài A', luot_xem: 1200, do_sau_gio: 24 }, { chu_de: 'Bài B', chua_co_so_lieu: true }] });
});

test('turning a note down rejects it', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await tool(req, 'de_xuat_ghi_nho').run({ loai: 'facts.avoid', noi_dung: 'Không nhắc tới giảm giá' });
    return answer('Bạn xác nhận giúp mình nhé.');
  });
  await say(sample, 'Đừng nhắc giảm giá');
  const card = await database.actionCard.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'fact_review' } });
  await sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'secondary' }).expect(200);
  expect(await database.brandAnswer.findFirstOrThrow({ where: { brandId: sample.brand.id } })).toMatchObject({ status: 'rejected' });
});

test('a newer note for the same place retires the older card; the profile and the card settle each other; "avoid" adds up', async () => {
  const sample = await shop();
  const base = `/api/v1/brands/${sample.brand.id}/profile`;
  const send = (method, path, body) => sample.agent[method](`${base}${path}`).set('Origin', config.WEB_ORIGIN).send(body);
  const note = async (loai, noi_dung) => {
    jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
      expect(await tool(req, 'de_xuat_ghi_nho').run({ loai, noi_dung })).toEqual({ da_tao_the: true });
      return answer('Bạn xác nhận giúp mình nhé.');
    });
    await say(sample, noi_dung);
  };
  const cards = () => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'fact_review' }, orderBy: { createdAt: 'asc' } });
  const at = async (field) => (await sample.agent.get(base).expect(200)).body.fields.find((row) => row.field === field);

  await send('put', '/answers/facts.avoid', { text: 'Không quay mặt khách', seenId: null }).expect(200);
  await note('facts.avoid', 'Không nhắc tới giảm giá');
  await note('facts.avoid', 'Không quay bếp lúc đông');
  expect((await cards()).map((card) => card.state)).toEqual(['expired', 'pending']);
  const waiting = (await at('facts.avoid')).proposal;
  expect(waiting).toMatchObject({ text: 'Không quay bếp lúc đông', source: 'chat' });
  // Confirmed in the profile: the card is settled with it.
  await send('post', `/proposals/${waiting.id}/confirm`).expect(200);
  await send('post', `/proposals/${waiting.id}/reject`).expect(200);
  expect(await at('facts.avoid')).toMatchObject({ answer: { text: 'Không quay mặt khách\nKhông quay bếp lúc đông' }, proposal: null });
  expect((await cards()).map((card) => card.state)).toEqual(['expired', 'confirmed']);

  // Opening hours are one answer: the new one takes the old one's place.
  await send('put', '/answers/facts.hours', { text: 'Mở cả tuần', seenId: null }).expect(200);
  await note('facts.hours', 'Nghỉ thứ Hai');
  const card = (await cards()).at(-1);
  await sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'primary' }).expect(200);
  expect(await at('facts.hours')).toMatchObject({ answer: { text: 'Nghỉ thứ Hai', source: 'chat' }, proposal: null });
});

test('"sửa bài đó" with two posts waiting is asked back; with the chip it goes into that post\'s card', async () => {
  const sample = await shop();
  const [first, second] = [await waitingPost(sample, 'Chả quế nhà làm'), await waitingPost(sample, 'Nước chấm gia truyền')];
  const converse = jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    const run = tool(req, 'yeu_cau_sua').run({ ma: first.item.id, yeu_cau: 'Bớt chữ đi', can_cu: 'bài đó' });
    await expect(run).rejects.toThrow(/chưa nói rõ bài nào.*Chả quế nhà làm.*Nước chấm gia truyền/);
    return answer('Bạn muốn sửa bài Chả quế nhà làm hay bài Nước chấm gia truyền?');
  });
  const asked = await ask(sample, 'Sửa bài đó bớt chữ đi');
  expect(asked).toMatchObject({ subject: null, action: null });
  expect((await database.chatToolCall.findFirstOrThrow({ where: { brandId: sample.brand.id } })).status).toBe('refused');

  // The chip wins even when the model picks the other post.
  converse.mockImplementationOnce(async (req) => {
    expect(req.context).toContain('Nước chấm gia truyền');
    await tool(req, 'yeu_cau_sua').run({ ma: first.item.id, yeu_cau: 'Bớt chữ đi', can_cu: 'bài đó' });
    return answer('Mình đã ghi sẵn yêu cầu vào thẻ, bạn mở thẻ rồi bấm gửi nhé.');
  });
  const subject = { type: 'post', id: second.item.id };
  const reply = await ask(sample, 'Sửa bài đó bớt chữ đi', { subject });
  expect(reply.subject).toEqual({ ...subject, label: 'Nước chấm gia truyền' });
  expect(reply.action).toMatchObject({ type: 'open_card', cardId: second.card.id });
  const cards = await database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'asset_review' }, orderBy: { createdAt: 'asc' } });
  expect(cards.map((card) => [card.state, card.payload.body.draftNote ?? null])).toEqual([['pending', null], ['pending', 'Bớt chữ đi']]);

  // Both sides of the turn keep the subject, and settling the card keeps it too.
  await sample.agent.post(`/api/v1/cards/${second.card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'secondary', note: 'Bớt chữ đi' }).expect(200);
  const thread = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200)).body;
  expect(thread.messages.slice(-3).map((row) => row.subject?.id)).toEqual([second.item.id, second.item.id, second.item.id]);
});

test('a post moves or is cancelled only on the owner\'s yes, and only the post they named', async () => {
  const sample = await shop();
  const first = await waitingPost(sample, 'Cô Sáu dậy sớm');
  const second = await waitingPost(sample, 'Nước chấm của bà');
  const call = (name, input) => jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    try { return answer(JSON.stringify((await tool(req, name).run(input)).da_tao_the ?? 'đang chờ')); } catch (error) { return answer(`Chưa được: ${error.message.replace(/ \(mã [^)]+\)/g, '')}`); }
  });
  const waiting = () => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'post_change', state: 'pending' } });
  const yes = (card, action = 'primary') => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action });
  const move = { ma: second.item.id, ngay: inDays(9), gio: '11:00', can_cu: 'bài đó' };

  call('de_xuat_doi_ngay', move);
  expect(await say(sample, 'dời bài đó qua tuần sau nữa')).toMatch(/chưa nói rõ bài nào/);
  call('de_xuat_doi_ngay', { ...move, can_cu: 'nước chấm', ngay: inDays(-1) });
  expect(await say(sample, 'bài nước chấm dời lại hôm qua')).toMatch(/sau lúc này/);
  expect(await waiting()).toHaveLength(0);

  call('de_xuat_doi_ngay', { ...move, can_cu: 'nước chấm' });
  await say(sample, 'bài nước chấm dời lại 11h');
  expect(await say(sample, 'bài nước chấm dời lại 11h nha')).toMatch(/đang chờ/);
  const [card] = await waiting();
  expect(card.payload.body.text).toMatch(/«Nước chấm của bà»: .* → .* lúc 11:00/);
  expect((await database.planItem.findUniqueOrThrow({ where: { id: second.item.id } })).scheduledAt).toEqual(second.item.scheduledAt);
  await yes(card).expect(200);
  const moved = await database.planItem.findUniqueOrThrow({ where: { id: second.item.id }, include: { plan: true } });
  expect(moved.scheduledAt.toISOString()).toBe(new Date(`${inDays(9)}T11:00:00+07:00`).toISOString());
  expect(moved.planId).not.toBe(second.item.planId);
  expect(moved.scheduledAt.getTime() - moved.plan.weekStart.getTime()).toBeLessThan(7 * 86_400_000);

  // The chip says which post, whatever the model picked. A no leaves the post alone; a yes closes its other cards.
  call('de_xuat_huy_bai', { ma: second.item.id, can_cu: 'bài này' });
  await ask(sample, 'huỷ bài này đi', { subject: { type: 'post', id: first.item.id } });
  const [stop] = await waiting();
  expect(stop.payload.body).toMatchObject({ postId: first.item.id, change: { type: 'cancel', delivered: true } });
  expect(stop.payload.body.text).toMatch(/không được hoàn lại/);
  await yes(stop, 'secondary').expect(200);
  expect((await database.planItem.findUniqueOrThrow({ where: { id: first.item.id } })).status).toBe('approved');
  await ask(sample, 'thôi huỷ bài này luôn', { subject: { type: 'post', id: first.item.id } });
  await yes((await waiting())[0]).expect(200);
  expect((await database.planItem.findUniqueOrThrow({ where: { id: first.item.id }, include: { content: true } }))).toMatchObject({ status: 'cancelled', content: { status: 'cancelled' } });
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: first.card.id } })).state).toBe('expired');
  expect((await database.actionCard.findUniqueOrThrow({ where: { id: second.card.id } })).state).toBe('pending');
  // A post named in the message wins over a chip left from before, and a message about two posts is tagged with neither.
  const third = await waitingPost(sample, 'Phở sáng sớm');
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await tool(req, 'de_xuat_huy_bai').run({ ma: third.item.id, can_cu: 'bài phở' });
    await tool(req, 'de_xuat_doi_ngay').run({ ma: second.item.id, ngay: inDays(5), gio: null, can_cu: 'nước chấm' });
    return answer('Bạn bấm trên từng thẻ nhé.');
  });
  await ask(sample, 'bỏ bài phở, dời bài nước chấm', { subject: { type: 'post', id: second.item.id } });
  expect((await waiting()).map((row) => row.payload.body.postId).sort()).toEqual([second.item.id, third.item.id].sort());
  expect((await ask(sample, 'bỏ bài phở, dời bài nước chấm nha')).subject).toBeNull();
  expect(replyProblem('Mình đã huỷ bài đó rồi nhé.', new Set(['de_xuat_huy_bai']))).toMatch(/chưa xảy ra/);
});

test('the team tags a message only with what the owner named, and a chip from another brand is refused', async () => {
  const [sample, stranger] = [await shop(), await shop()];
  const { item, plan } = await waitingPost(sample, 'Chả quế nhà làm');
  const theirs = await waitingPost(stranger, 'Bài của quán khác');
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await expect(tool(req, 'gan_chu_de').run({ loai: 'bai', ma: item.id, can_cu: 'bài đó' })).rejects.toThrow(/chưa nói rõ/);
    await expect(tool(req, 'gan_chu_de').run({ loai: 'bai', ma: theirs.item.id, can_cu: 'bài chả quế' })).rejects.toThrow(/Không tìm thấy/);
    await tool(req, 'gan_chu_de').run({ loai: 'bai', ma: item.id, can_cu: 'bài chả quế' });
    return answer('Bài chả quế đang chờ bạn duyệt.');
  });
  expect((await ask(sample, 'Xem bài chả quế tới đâu rồi')).subject).toMatchObject({ id: item.id });
  expect(await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, role: 'user' } })).toMatchObject({ subjectType: 'post', subjectId: item.id });

  const send = (subject) => sample.agent.post(`/api/v1/brands/${sample.brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Chào', subject });
  await send({ type: 'post', id: theirs.item.id }).expect(400);
  const list = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat/subjects`).expect(200)).body.data;
  expect(list.map((row) => row.id)).toEqual(expect.arrayContaining([item.id, plan.id]));
  await sample.agent.get(`/api/v1/brands/${stranger.brand.id}/chat/subjects`).expect((response) => { if (response.status < 400) throw new Error('Lộ quán khác'); });
});

/** The brand as it stands on a later day: its greeting is from yesterday. */
async function nextDay(sample) {
  await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200);
  await database.chatMessage.updateMany({ where: { brandId: sample.brand.id }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
}
const questionsOf = (sample) => database.actionCard.findMany({ where: { brandId: sample.brand.id, kind: 'question' }, orderBy: { createdAt: 'asc' } });
const act = (sample, card, body, status = 200) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send(body).expect(status);
const goOn = async (sample) => (await sample.agent.post(`/api/v1/brands/${sample.brand.id}/chat/next-question`).set('Origin', config.WEB_ORIGIN).expect(200)).body.cardId;
const open = (sample) => sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200);

test('8d: a half-filled profile is asked only for what is empty, one question a day unless the owner goes on', async () => {
  const sample = await shop({ route: false });
  for (const field of ['goals.goal', 'usp.products', 'usp.usp', 'audience.target', 'resources.setting']) {
    await database.brandAnswer.create({ data: { brandId: sample.brand.id, field, text: 'Đã có', source: 'owner', status: 'confirmed', createdById: sample.owner.id } });
  }
  await open(sample);
  await open(sample);
  expect(await questionsOf(sample)).toHaveLength(0);
  await nextDay(sample);
  await Promise.all([open(sample), open(sample)]);
  let cards = await questionsOf(sample);
  expect(cards.map((card) => card.payload.body.field)).toEqual(['resources.crew']);
  // Still waiting: the same card comes back.
  expect(await goOn(sample)).toBe(cards[0].id);

  await act(sample, cards[0], { action: 'primary', data: { answer: 'x'.repeat(601) } }, 400);
  await act(sample, cards[0], { action: 'primary', data: { answer: 'Em gái mình quay' } });
  expect(await database.brandAnswer.findFirstOrThrow({ where: { brandId: sample.brand.id, field: 'resources.crew' } })).toMatchObject({ text: 'Em gái mình quay', status: 'confirmed', source: 'owner' });
  expect((await open(sample)).body.messages.at(-1)).toMatchObject({ action: { type: 'ask_next' }, text: expect.stringContaining('Còn 2 câu') });
  expect(await questionsOf(sample)).toHaveLength(1);

  // "Trả lời tiếp" asks at once; a skipped question is not asked again.
  await goOn(sample);
  cards = await questionsOf(sample);
  expect(cards[1].payload.body.field).toBe('resources.cast');
  await act(sample, cards[1], { action: 'secondary' });
  await goOn(sample);
  cards = await questionsOf(sample);
  expect(cards[2].payload.body.field).toBe('resources.capacity');
  // Answered in the profile instead: the card has nothing left to ask.
  await sample.agent.put(`/api/v1/brands/${sample.brand.id}/profile/answers/resources.capacity`).set('Origin', config.WEB_ORIGIN).send({ text: '8 video', seenId: null }).expect(200);
  expect((await questionsOf(sample))[2].state).toBe('expired');
  expect(await goOn(sample)).toBeNull();

  const stranger = await shop({ route: false });
  await stranger.agent.post(`/api/v1/brands/${sample.brand.id}/chat/next-question`).set('Origin', config.WEB_ORIGIN).expect((response) => expect([403, 404]).toContain(response.status));
});

test('8d: more found in an answer waits for the owner, and only with words they really wrote', async () => {
  const sample = await shop({ route: false });
  await database.aiRoute.create({ data: { task: 'profile_extract', scopeKey: sample.brand.id, brandId: sample.brand.id, provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low', updatedById: sample.owner.id } });
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  const complete = jest.spyOn(client, 'complete').mockResolvedValue({ usage: usage(), data: { found: [
    { field: 'audience.target', text: 'Dân văn phòng gần quán', quote: 'dân văn phòng gần quán' },
    { field: 'resources.crew', text: 'Thuê thợ quay', quote: 'thuê thợ quay chuyên nghiệp' },
    { field: 'goals.goal', text: 'Ghi đè', quote: 'có thêm khách buổi trưa' },
  ] } });
  await goOn(sample);
  const [card] = await questionsOf(sample);
  expect(card.payload.body.field).toBe('goals.goal');
  const said = 'Mình muốn có thêm khách buổi trưa, nhất là dân văn phòng gần quán';
  await act(sample, card, { action: 'primary', data: { answer: said } });
  const rows = () => database.brandAnswer.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
  for (let tries = 0; tries < 50 && (await rows()).length < 2; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  expect((await rows()).map((row) => [row.field, row.text, row.status])).toEqual([['goals.goal', said, 'confirmed'], ['audience.target', 'Dân văn phòng gần quán', 'proposed']]);
  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'profile_extract' });
  expect(complete.mock.calls[0][0].schema.properties.found.items.properties.field.enum).not.toContain('goals.goal');
});

test('the chat is told what waits, what was just answered, who writes and when; instructions stay apart', async () => {
  const sample = await shop();
  await waitingPost(sample, 'Bánh cuốn nóng');
  await nextDay(sample);
  await database.chatMessage.create({ data: { brandId: sample.brand.id, role: 'user', authorId: sample.owner.id, text: 'Mai mình nghỉ nhé', createdAt: new Date(Date.now() - 86_400_000) } });
  const cardId = await goOn(sample);
  const seen = [];
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    seen.push(req);
    if (seen.length === 1) expect(await tool(req, 'hoi_tiep_ho_so').run({})).toEqual({ con_the_chua_tra_loi: true });
    if (seen.length === 2) {
      // Answered by typing instead of on the card: it waits for a yes, and the question is withdrawn.
      expect(await tool(req, 'de_xuat_ghi_nho').run({ loai: 'goals.goal', noi_dung: 'Có thêm khách buổi trưa' })).toEqual({ da_tao_the: true });
    }
    return answer('Dạ, mình nhận được rồi.');
  });
  await say(sample, 'Có gì cần mình làm không?');
  const { system, context, messages } = seen[0];
  expect(system).toContain('phụ trách khách');
  expect(system).not.toContain('Bánh cuốn Lan');
  expect(context).toContain('Người đang nhắn: Chị Lan (chủ)');
  expect(context).toContain('«Bánh cuốn nóng»');
  expect(context).toContain('chờ chủ thương hiệu duyệt');
  expect(context).toMatch(/Trả lời: «Mục đích làm kênh»: .+\?/);
  expect(context).toContain('Hồ sơ còn thiếu:');
  expect(messages[0].text).toMatch(/^\(Nhắn .+ \d{4}-\d{2}-\d{2}\) Mai mình nghỉ nhé$/);
  expect(messages.at(-1).text).toBe('Có gì cần mình làm không?');
  await say(sample, 'Mình muốn có thêm khách buổi trưa');
  // The instructions are byte for byte the same on every turn, so they stay cached.
  expect(seen[1].system).toBe(system);
  expect(await database.actionCard.findUniqueOrThrow({ where: { id: cardId } })).toMatchObject({ state: 'expired' });
  const note = await database.actionCard.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'fact_review' } });
  await act(sample, note, { action: 'primary' });
  await say(sample, 'Xong chưa?');
  expect(seen[2].context).toContain('→ Đã xác nhận');
});

/** A conversation of `count` messages in turns, one a minute, the last one an hour ago. */
async function talked(sample, texts) {
  const start = Date.now() - 3_600_000 - texts.length * 60_000;
  const rows = [];
  for (const [index, text] of texts.entries()) {
    rows.push(await database.chatMessage.create({ data: { brandId: sample.brand.id, role: index % 2 ? 'assistant' : 'user', authorId: index % 2 ? null : sample.owner.id, text, createdAt: new Date(start + index * 60_000) } }));
  }
  return rows;
}
const chatter = (count, from = 0) => Array.from({ length: count }, (_, index) => (index % 2 ? `Dạ, đội nắm rồi ${from + index}` : `Khách ghé đều ${from + index}`));
const summaries = (sample) => database.chatSummary.findMany({ where: { brandId: sample.brand.id }, orderBy: { coversUntil: 'asc' } });
const compactJobs = async (sample) => (await database.$queryRaw`SELECT data FROM pgboss.job WHERE name = 'assistant.chat_compact' AND data->>'brandId' = ${sample.brand.id}`).length;

test('6c: older messages become notes the reply reads, and nothing between the notes and the latest messages is lost', async () => {
  const sample = await shop();
  const rows = await talked(sample, ['Bài giỗ ông nội để mình gom hình đã', 'Dạ, có hình bạn nhắn đội nhé', ...chatter(18, 2)]);
  let seen;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => { seen = req; return answer('Dạ, bạn nhé.'); });
  // Before any summary the whole stretch is still read word for word, and the reply asks for one.
  await say(sample, 'Chào đội');
  expect(seen.messages).toHaveLength(21);
  expect(seen.context).not.toContain('<chat_summary>');
  expect(await compactJobs(sample)).toBe(1);

  const requests = [];
  const complete = jest.spyOn(app.get(MODEL_CLIENT), 'complete').mockImplementation(async (req) => {
    requests.push(req);
    return { data: { bo: [], them: [
      { muc: 'viec_mo', noi_dung: 'Bài giỗ ông nội: chờ gom hình', tin: 1 },
      { muc: 'du_kien', noi_dung: 'Giỗ ông nội ngày 25', tin: 1 },
      { muc: 'du_kien', noi_dung: 'Muốn hợp tác cùng ca sĩ nổi tiếng', tin: 1 },
      { muc: 'du_kien', noi_dung: 'Bài giỗ ông nội', tin: 99 },
    ] }, usage: usage(40) };
  });
  jest.spyOn(app.get(MODEL_CLIENT), 'readyFor').mockReturnValue(true);
  const memory = app.get(ChatMemory, { strict: false });
  await memory.compact(sample.brand.id);
  // The chat's model stands in without a route of its own; messages go in numbered and dated.
  expect(requests[0]).toMatchObject({ task: 'chat_compact', model: 'claude-sonnet-5-5' });
  expect(requests[0].prompt).toMatch(/\[1\] \(.+ \d{4}-\d{2}-\d{2}\) Chủ: Bài giỗ ông nội/);
  const [first] = await summaries(sample);
  // A made-up number, made-up words and a message that does not exist are left out.
  expect(first.items).toEqual([{ section: 'viec_mo', text: 'Bài giỗ ông nội: chờ gom hình', day: expect.any(String), by: 'owner' }]);
  expect(first.coversUntilMessageId).toBe(rows[9].id);
  const day = await database.chatUsageDaily.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(day).toMatchObject({ inputTokens: 50, turns: 1 });
  // Running it again has nothing to do.
  await memory.compact(sample.brand.id);
  expect(complete).toHaveBeenCalledTimes(1);

  await say(sample, 'Bài chờ hình là bài gì?');
  expect(seen.context).toMatch(/<chat_summary>[\s\S]*Còn để ngỏ:\n- \(.+, bạn ấy nhắn\) Bài giỗ ông nội: chờ gom hình/);
  expect(seen.messages[0].text).toContain(rows[10].text);
  expect(seen.messages).toHaveLength(13);
  expect(await compactJobs(sample)).toBe(1);
  // The messages themselves stay, and another brand reads none of this.
  expect(await database.chatMessage.count({ where: { id: { in: rows.map((row) => row.id) } } })).toBe(20);
  const other = await shop();
  await say(other, 'Chào đội');
  expect(seen.context).not.toContain('giỗ');
});

test('6c: a newer note replaces the old one, kept notes stay word for word, and a long backlog is read in parts', async () => {
  const sample = await shop();
  await talked(sample, ['Mở đầu bằng cảnh bếp lửa nha', 'Dạ', 'Bà ngoại tên Tư', 'Dạ', ...chatter(46, 4), 'Thôi mở đầu bằng cảnh tráng bánh', 'Dạ', ...chatter(12, 52)]);
  jest.spyOn(app.get(MODEL_CLIENT), 'readyFor').mockReturnValue(true);
  const prompts = [];
  jest.spyOn(app.get(MODEL_CLIENT), 'complete').mockImplementation(async (req) => {
    prompts.push(req.prompt);
    return { data: prompts.length === 1
      ? { bo: [], them: [{ muc: 'da_chot', noi_dung: 'Mở đầu bằng cảnh bếp lửa', tin: 1 }, { muc: 'du_kien', noi_dung: 'Bà ngoại tên Tư', tin: 3 }] }
      : { bo: [1], them: [{ muc: 'da_chot', noi_dung: 'Mở đầu bằng cảnh tráng bánh', tin: 11 }] }, usage: usage(40) };
  });
  const memory = app.get(ChatMemory, { strict: false });
  await memory.compact(sample.brand.id);
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain('1. [Đã chốt]');
  const stored = await summaries(sample);
  expect(stored.map((row) => row.items.map((item) => item.text))).toEqual([
    ['Mở đầu bằng cảnh bếp lửa', 'Bà ngoại tên Tư'], ['Bà ngoại tên Tư', 'Mở đầu bằng cảnh tráng bánh'],
  ]);
  expect((await memory.read(sample.brand.id)).rows).toHaveLength(12);
});

test('6c: a failed summary changes nothing, and none is made once the plan allowance is spent or the chat is off', async () => {
  const sample = await shop();
  await talked(sample, chatter(24));
  jest.spyOn(app.get(MODEL_CLIENT), 'readyFor').mockReturnValue(true);
  const complete = jest.spyOn(app.get(MODEL_CLIENT), 'complete').mockRejectedValue(new ModelWriteError('hỏng', usage(40)));
  const memory = app.get(ChatMemory, { strict: false });
  await memory.compact(sample.brand.id);
  expect(await summaries(sample)).toHaveLength(0);
  expect((await memory.read(sample.brand.id)).rows).toHaveLength(24);
  expect(await database.chatUsageDaily.findFirstOrThrow({ where: { brandId: sample.brand.id } })).toMatchObject({ inputTokens: 40, turns: 0 });
  await database.aiCall.create({ data: { brandId: sample.brand.id, task: 'chat_compact', model: 'test', provider: 'anthropic', status: 'ok', costMicroUsd: 3_000_000 } });
  await memory.compact(sample.brand.id);
  const off = await shop({ route: false });
  await talked(off, chatter(24));
  await memory.compact(off.brand.id);
  expect(complete).toHaveBeenCalledTimes(1);
});

const addressChange = (viec, rest = {}) => ({ viec, dia_chi_cu: null, dia_chi_moi: null, ten: null, khu_vuc: null, ...rest });
const settleCard = (sample, card, action, data) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action, data });

test('addresses change from the chat only on a card, with the owner\'s own words and a served area', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const change = tool(req, 'de_xuat_sua_dia_chi');
    await expect(change.run(addressChange('them', { dia_chi_moi: '99 Lê Lợi', khu_vuc: 'Hà Nội' }))).rejects.toThrow(/đúng như chủ thương hiệu/);
    await expect(change.run(addressChange('them', { dia_chi_moi: '45 Hàng Bông' }))).rejects.toThrow(/Chưa rõ khu vực/);
    await expect(change.run(addressChange('them', { dia_chi_moi: '45 Hàng Bông', khu_vuc: 'Cần Thơ' }))).rejects.toThrow(/Không có khu vực/);
    expect(await change.run(addressChange('them', { dia_chi_moi: '45 Hàng Bông', khu_vuc: 'Hà Nội' }))).toMatchObject({ da_tao_the: true });
    return answer('Mình gửi thẻ, bạn bấm "Đúng" nhé.');
  });
  await say(sample, 'quán mở thêm chỗ ở 45 Hàng Bông nha');
  const card = await database.actionCard.findFirstOrThrow({ where: { brandId, kind: 'fact_review', state: 'pending' } });
  expect(card.payload.body.text).toContain('45 Hàng Bông · Hà Nội');
  expect(await database.branch.count({ where: { brandId } })).toBe(1);
  await settleCard(sample, card, 'primary').expect(200);
  expect(await database.branch.findFirst({ where: { brandId, address: '45 Hàng Bông' } })).toMatchObject({ areaCode: 'hanoi' });

  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const change = tool(req, 'de_xuat_sua_dia_chi');
    await expect(change.run(addressChange('ngung'))).rejects.toThrow(/Chưa rõ địa chỉ nào/);
    await change.run(addressChange('ngung', { dia_chi_cu: '12 Hàng Gà' }));
    return answer('Mình gửi thẻ, bạn bấm "Đúng" nhé.');
  });
  await say(sample, 'chỗ 12 Hàng Gà đóng rồi nha');
  await settleCard(sample, await database.actionCard.findFirstOrThrow({ where: { brandId, kind: 'fact_review', state: 'pending' } }), 'primary').expect(200);
  expect((await database.branch.findMany({ where: { brandId, archivedAt: null } })).map((row) => row.address)).toEqual(['45 Hàng Bông']);
});

test('a price can be taken off from the chat', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await expect(tool(req, 'de_xuat_sua_ho_so').run(itemChange('sua', 'Bánh cuốn trứng', { gia: 40000, bo_gia: true }))).rejects.toThrow();
    await tool(req, 'de_xuat_sua_ho_so').run(itemChange('sua', 'Bánh cuốn trứng', { bo_gia: true }));
    return answer('Mình gửi thẻ, bạn bấm "Đúng" nhé.');
  });
  await say(sample, 'bánh cuốn trứng đừng ghi giá nữa');
  await settleCard(sample, await database.actionCard.findFirstOrThrow({ where: { brandId, kind: 'fact_review', state: 'pending' } }), 'primary').expect(200);
  expect(await database.menuItem.findFirstOrThrow({ where: { brandId } })).toMatchObject({ priceVnd: null });
});

test('a week asked for in the chat is queued once, with what the owner said', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const plan = tool(req, 'lap_ke_hoach_tuan');
    expect(await plan.run({ tuan: 'tuan_sau', so_bai: 4, dan_do: 'ưu tiên món mới' })).toMatchObject({ da_nhan: true, so_bai: 4 });
    expect(await plan.run({ tuan: 'tuan_sau', so_bai: null, dan_do: null })).toMatchObject({ dang_soan_tu_truoc: true });
    return answer('Đội đang soạn 4 bài cho tuần sau, xong mình gửi thẻ để bạn duyệt nhé.');
  });
  await say(sample, 'lên kế hoạch tuần sau 4 bài, ưu tiên món mới nha');
  expect(await database.weekDraft.findMany({ where: { brandId } })).toMatchObject([{ count: 4, note: 'ưu tiên món mới', status: 'drafting' }]);
  expect(replyProblem('Đội đã soạn xong kế hoạch tuần rồi.', new Set(['lap_ke_hoach_tuan']))).toMatch(/chưa xảy ra/);
});

test('a reply that speaks of the strategy carries a link to it; others do not', async () => {
  const sample = await shop();
  const actionOf = async () => (await database.chatMessage.findFirstOrThrow({ where: { brandId: sample.brand.id, role: 'assistant' }, orderBy: { createdAt: 'desc' } }));
  jest.spyOn(fakeChat, 'converse').mockResolvedValueOnce(answer('Mình chưa có chiến lược cho kênh, bạn trả lời giúp mấy câu thì kế hoạch sẽ sát hơn.')).mockResolvedValueOnce(answer('Dạ, tuần này có ba bài.'));
  await say(sample, 'kênh mình đang đi hướng nào');
  expect(await actionOf()).toMatchObject({ text: expect.stringMatching(/chưa có chiến lược/), action: { type: 'open_strategy' } });
  await say(sample, 'tuần này có mấy bài');
  expect((await actionOf()).action).toBeNull();
});

const until = async (check) => { for (let tries = 0; tries < 100 && !await check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50)); };

test('two messages sent at once are answered one after the other, and a message sent again waits for its own answer', async () => {
  const sample = await shop();
  const seen = [];
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  let running = 0;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    running += 1;
    expect(running).toBe(1);
    seen.push(req.messages.map((row) => row.text));
    if (seen.length === 1) await gate;
    running -= 1;
    return { ...answer(`Dạ, câu ${seen.length}.`), usage: usage(10) };
  });
  const clientId = randomUUID();
  const first = ask(sample, 'Tin thứ nhất', { clientId });
  await until(() => seen.length === 1);
  const second = ask(sample, 'Tin thứ hai');
  const again = ask(sample, 'Tin thứ nhất', { clientId });
  await until(async () => await database.chatMessage.count({ where: { brandId: sample.brand.id, role: 'user', text: 'Tin thứ hai' } }) === 1);
  open();
  const [a, b, c] = await Promise.all([first, second, again]);
  expect(seen).toHaveLength(2);
  expect(c.id).toBe(a.id);
  // The second turn reads the first answer, and its own message still comes last.
  expect(seen[1].slice(-3)).toEqual(['Tin thứ nhất', a.text, 'Tin thứ hai']);
  expect(b.text).not.toBe(a.text);
  expect(await database.chatTurn.count({ where: { brandId: sample.brand.id } })).toBe(0);
});

test('a hold left by a server that died runs out, and too many messages in a minute are turned away before they are stored', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  jest.spyOn(fakeChat, 'converse').mockResolvedValue(answer('Dạ.'));
  await database.chatTurn.create({ data: { brandId, holder: randomUUID(), until: new Date(Date.now() + 800) } });
  expect(await say(sample, 'Chào')).toBe('Dạ.');
  await database.chatMessage.createMany({ data: Array.from({ length: config.CHAT_MESSAGES_PER_MINUTE - 1 }, (_, index) => ({ brandId, role: 'user', text: `Tin ${index}`, authorId: sample.owner.id })) });
  const refused = await sample.agent.post(`/api/v1/brands/${brandId}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Một tin nữa' }).expect(429);
  expect(refused.body.error.message).toMatch(/nhắn hơi nhanh/);
  expect(await database.chatMessage.count({ where: { brandId, text: 'Một tin nữa' } })).toBe(0);
});

test('text read from the cache counts as a tenth of the day\'s limit', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockResolvedValueOnce({ text: 'Dạ.', toolCalls: [], usage: { ...usage(100), cacheReadTokens: 5000, cacheWriteTokens: 200 } }).mockResolvedValue(answer('Dạ, còn.'));
  await say(sample, 'Chào');
  // 100 + 200 + 20 + 500 = 820 of 1000.
  expect(await database.chatUsageDaily.findFirstOrThrow({ where: { brandId: sample.brand.id } })).toMatchObject({ inputTokens: 300, cacheTokens: 5000 });
  expect(await say(sample, 'Còn không?')).toBe('Dạ, còn.');
});

test('the chat sees a week still being drafted, and reads one post whole', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  const weekStart = new Date('2027-01-04T00:00:00Z');
  await database.weekDraft.create({ data: { brandId, weekStart, count: 3, note: 'ưu tiên món mới', requestedById: sample.owner.id } });
  await database.weekDraft.create({ data: { brandId, weekStart, count: 5, requestedById: sample.owner.id, createdAt: new Date(Date.now() - 3_600_000) } });
  const { item, content } = await waitingPost(sample, 'Bánh cuốn sáng sớm');
  const foreign = await waitingPost(await shop(), 'Bài quán khác');
  const beat = (section, line) => ({ section, seconds: 3, line });
  await database.content.update({ where: { id: content.id }, data: { caption: `${'Dài '.repeat(100)}hết caption`, script: {
    keyMessage: 'Tráng tại chỗ', personaName: 'Cô Sáu', materialRefs: [randomUUID()],
    facts: { menuItemId: randomUUID(), dish: 'Bánh cuốn', priceVnd: null, branchId: null, address: null },
    beats: [beat('hook', 'Bốn giờ sáng bếp đã đỏ lửa'), beat('story', 'Má dạy tráng bánh'), beat('visit', 'Ghé ăn nha')],
  } } });
  let seen;
  let post;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    seen = req.context;
    post = await tool(req, 'xem_bai').run({ ma: item.id });
    await expect(tool(req, 'xem_bai').run({ ma: foreign.item.id })).rejects.toThrow(/Không tìm thấy/);
    return answer('Dạ, mở đầu là cảnh bếp đỏ lửa.');
  });
  await say(sample, 'Kịch bản bài bánh cuốn viết gì?');
  expect(seen).toMatch(/Đội đang soạn kế hoạch tuần, chưa có thẻ:\n- tuần bắt đầu 2027-01-04, 3 bài, lời dặn: «ưu tiên món mới»\n(?!- tuần bắt đầu)/);
  expect(post.caption).toMatch(/hết caption$/);
  expect(post.kich_ban.map((row) => row.loi)).toEqual(['Bốn giờ sáng bếp đã đỏ lửa', 'Má dạy tráng bánh', 'Ghé ăn nha']);
});

test('old messages are found word for word, with or without marks, by day, and only in this brand', async () => {
  const sample = await shop();
  const other = await shop();
  const brandId = sample.brand.id;
  const old = new Date('2026-06-10T03:00:00Z');
  await database.chatMessage.create({ data: { brandId, role: 'user', text: 'Cô Sáu dị ứng ĐẬU PHỘNG nên đừng quay cảnh rang đậu', createdAt: old } });
  await database.chatMessage.create({ data: { brandId, role: 'assistant', text: 'Dạ, đội nắm rồi.', createdAt: new Date(old.getTime() + 1000) } });
  await database.chatMessage.create({ data: { brandId: other.brand.id, role: 'user', text: 'Quán này cũng dị ứng đậu phộng', createdAt: old } });
  await talked(sample, chatter(40));
  const find = {};
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const search = (tu_khoa, tu_ngay = null, den_ngay = null) => tool(req, 'tim_tin_cu').run({ tu_khoa, tu_ngay, den_ngay });
    find.plain = await search('di ung dau phong');
    find.marked = await search('dị ứng đậu phộng');
    find.day = await search(null, '2026-06-10', '2026-06-10');
    find.none = await search('khuyến mãi mùa hè');
    await expect(search(null)).rejects.toThrow(/Cần từ khoá/);
    // Found words are the owner's own, so a story told long ago can be kept now.
    await tool(req, 'de_xuat_luu_chuyen').run({ chuyen: 'Cô Sáu dị ứng đậu phộng nên đừng quay cảnh rang đậu' });
    return answer('Dạ, bạn từng nhắn cô Sáu dị ứng đậu phộng.');
  });
  await say(sample, 'Hồi trước mình dặn cô Sáu bị gì ấy nhỉ?');
  expect(find.plain.tin).toEqual([{ ai: 'chủ', ngay: 'thứ Tư 2026-06-10', noi_dung: 'Cô Sáu dị ứng ĐẬU PHỘNG nên đừng quay cảnh rang đậu' }]);
  expect(find.marked).toEqual(find.plain);
  expect(find.day.tin).toHaveLength(2);
  expect(find.none).toMatchObject({ khong_thay: true });
});

test('over the limit, notes about decisions outlast the rest', async () => {
  const sample = await shop();
  const rows = await talked(sample, chatter(24));
  const item = (section, text) => ({ section, text, day: '2026-12-01', by: 'owner' });
  await database.chatSummary.create({ data: {
    brandId: sample.brand.id, coversUntil: new Date(rows[0].createdAt.getTime() - 1000), coversUntilMessageId: randomUUID(), model: 'x', promptVersion: 'x',
    items: [item('da_chot', 'Không quay mặt khách'), item('du_kien', 'Điều cũ nhất'), ...Array.from({ length: 27 }, (_, index) => item('du_kien', `Điều ${index}`)), item('chua_ro', 'Chắc mở thêm chỗ')],
  } });
  jest.spyOn(app.get(MODEL_CLIENT), 'readyFor').mockReturnValue(true);
  jest.spyOn(app.get(MODEL_CLIENT), 'complete').mockResolvedValue({ data: { bo: [], them: [{ muc: 'du_kien', noi_dung: 'Khách ghé đều', tin: 1 }, { muc: 'du_kien', noi_dung: 'Khách ghé đều 2', tin: 3 }] }, usage: usage(10) });
  await app.get(ChatMemory, { strict: false }).compact(sample.brand.id);
  const texts = (await summaries(sample)).at(-1).items.map((row) => row.text);
  expect(texts).toHaveLength(30);
  expect(texts).toContain('Không quay mặt khách');
  expect(texts).not.toContain('Chắc mở thêm chỗ');
  expect(texts).not.toContain('Điều cũ nhất');
});

test('"đăng rồi" and its numbers go on cards filled with the owner\'s own link and numbers, saved only when tapped', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  const done = await waitingPost(sample, 'Bánh cuốn sáng sớm');
  const waiting = await waitingPost(sample, 'Trà tắc chiều');
  await database.content.update({ where: { id: done.content.id }, data: { status: 'approved', createdAt: new Date(Date.now() - 5 * 86_400_000) } });
  const told = { can_cu: 'bài bánh cuốn', ma: done.item.id };
  const numbers = { luot_xem: 1200, thich: 85, binh_luan: null, chia_se: null, luu: null };
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const posted = tool(req, 'bao_da_dang');
    await expect(posted.run({ ...told, link: 'https://tiktok.com/@khac/video/9', ngay: null })).rejects.toThrow(/đúng như chủ thương hiệu/);
    await expect(posted.run({ ...told, ma: waiting.item.id, link: null, ngay: null })).rejects.toThrow(/Không làm được/);
    await expect(posted.run({ ...told, link: null, ngay: inDays(2) })).rejects.toThrow(/tới hôm nay/);
    await expect(tool(req, 'gui_so_lieu').run({ ...told, ...numbers })).rejects.toThrow(/Chưa có bài nào/);
    expect(await posted.run({ ...told, link: null, ngay: null })).toMatchObject({ da_tao_the: true });
    // Told again with the link: the same card, filled in.
    expect(await posted.run({ ...told, link: 'tiktok.com/@lan/video/1', ngay: inDays(-3) })).toMatchObject({ da_dien_vao_the_dang_cho: true });
    return answer('Mình gửi thẻ, bạn xem lại rồi bấm lưu nhé.');
  });
  await say(sample, 'bài bánh cuốn mình đăng rồi nè tiktok.com/@lan/video/1, được 1k2 view 85 tim');
  const [pack, ...more] = await database.actionCard.findMany({ where: { brandId, kind: 'publish_pack' } });
  expect(more).toHaveLength(0);
  expect(pack.payload.body).toMatchObject({ reported: true, draftUrl: 'https://tiktok.com/@lan/video/1', contentId: done.content.id });
  expect(await database.content.findUniqueOrThrow({ where: { id: done.content.id } })).toMatchObject({ status: 'approved' });
  await settleCard(sample, pack, 'primary', { postUrl: pack.payload.body.draftUrl }).expect(200);
  const saved = await database.content.findUniqueOrThrow({ where: { id: done.content.id }, include: { planItem: true } });
  expect(saved).toMatchObject({ status: 'posted', postUrl: 'https://tiktok.com/@lan/video/1', planItem: { status: 'posted' } });
  expect(saved.postedAt.toISOString()).toBe(pack.payload.body.postedAt);

  await database.content.update({ where: { id: done.content.id }, data: { postedAt: new Date(Date.now() - 80 * 3_600_000) } });
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const send = tool(req, 'gui_so_lieu');
    await expect(send.run({ ...told, ...numbers, binh_luan: 40 })).rejects.toThrow(/chưa nói/);
    expect(await send.run({ ...told, ...numbers })).toMatchObject({ da_tao_the: true });
    return answer('Mình điền sẵn số vào thẻ, bạn xem lại rồi bấm gửi nhé.');
  });
  await say(sample, 'bài bánh cuốn được 1k2 view 85 tim');
  const figures = await database.actionCard.findFirstOrThrow({ where: { brandId, kind: 'metrics_request' } });
  expect(figures.payload.body).toMatchObject({ checkpointHours: 72, draft: { views: 1200, likes: 85 } });
  expect(await database.contentMetric.count({ where: { brandId } })).toBe(0);
  await settleCard(sample, figures, 'primary', figures.payload.body.draft).expect(200);
  expect(await database.contentMetric.findFirstOrThrow({ where: { brandId } })).toMatchObject({ checkpointHours: 72, views: 1200, likes: 85 });
});

test('numbers are read the way owners write them, and the team never claims to have recorded them', () => {
  const has = (text, value) => expect([...ownerNumbers([text])]).toContain(value);
  has('1k2 view', 1200); has('12,5k lượt', 12500); has('1.250 view', 1250); has('3 nghìn xem', 3000); has('1tr2', 1_200_000); has('85 tim', 85); has('10 khách', 10); has('2 triệu view', 2_000_000);
  expect(replyProblem('Mình đã lưu số liệu rồi nhé.', new Set(['gui_so_lieu']))).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã ghi sẵn link vào thẻ, bạn bấm lưu nhé.', new Set(['bao_da_dang']))).toBeNull();
  expect(replyProblem('Mình đã ghi sẵn link vào thẻ, bạn bấm lưu nhé.', new Set())).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã điền sẵn số vào thẻ, bạn bấm gửi nhé.', new Set(['gui_so_lieu']))).toBeNull();
});

test('a reply that copies the team\'s instructions is stopped, and an ordinary one is not', () => {
  const { secretGrams } = require('../dist/modules/owner-chat/reply-guard');
  const instructions = 'Xưng mình hoặc đội, gọi người dùng là bạn. Câu ngắn, thân thiện, đi thẳng vào việc, như nhắn Zalo. Chỉ nói điều có trong dữ liệu được đưa hoặc đọc được bằng các hàm đọc. Không biết thì nói chưa có thông tin và hỏi lại.';
  const secret = secretGrams(instructions);
  expect(replyProblem('Đây là chỉ dẫn: xưng mình hoặc đội, gọi người dùng là bạn. Câu ngắn, thân thiện, đi thẳng vào việc, như nhắn Zalo. Chỉ nói điều có trong dữ liệu được đưa.', new Set(), secret)).toMatch(/chỉ dẫn nội bộ/);
  expect(replyProblem('Dạ, bánh cuốn trứng giá 35.000đ, bạn muốn đội làm bài về món này không?', new Set(), secret)).toBeNull();
  expect(replyProblem('Mình không biết thì hỏi lại bạn nhé, đội chưa có thông tin về giờ mở cửa.', new Set(), secret)).toBeNull();
  const gate = [];
  const guarded = new (require('../dist/modules/owner-chat/chat-agent').ReplyGate)((event) => gate.push(event.type === 'text' ? event.delta : event.type), new Set(), secret);
  for (const delta of ['Dạ bạn nhé. ', 'Câu ngắn, thân thiện, đi thẳng vào việc, như nhắn Zalo, ', 'chỉ nói điều có trong dữ liệu được đưa hoặc đọc được bằng các hàm đọc. Xong.']) guarded.push(delta);
  expect(gate.join('')).toBe('Dạ bạn nhé.');
});

test('"đã tạo thẻ" is claimed only when a tool that makes a card succeeded in the same turn', () => {
  expect(replyProblem('Mình đã tạo thẻ thêm 3 món, bạn bấm Đúng nhé.', new Set())).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã tạo thẻ thêm 3 món, bạn bấm Đúng nhé.', new Set(['de_xuat_sua_ho_so']))).toBeNull();
  expect(replyProblem('Đội đã gửi thẻ duyệt kế hoạch ở trên, bạn xem giúp.', new Set())).toBeNull();
});

test('a linked profile can be read, but its data cannot be used to propose work for that brand from this chat', async () => {
  const sample = await shop();
  const target = await database.brand.create({ data: {
    name: 'Cà phê Bờ Hiên', industry: 'fnb',
    members: { create: { userId: sample.owner.id, role: 'brand_owner' } },
    branches: { create: { name: 'Bờ Hiên', address: '15 Lê Văn Sỹ', areaCode: 'HCM' } },
    menuItems: { create: { name: 'Cà phê muối', priceVnd: 35000 } },
  } });
  const link = `/api/v1/brands/${sample.brand.id}/links/${target.id}`;
  const other = await ask(sample, 'Cà phê Bờ Hiên có ở đâu?');
  expect(other.action).toMatchObject({ type: 'open_brand', brandId: target.id });
  await sample.agent.put(link).set('Origin', config.WEB_ORIGIN).expect(204);
  const seen = jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    const draft = tool(req, 'de_xuat_nap_credit');
    await expect(draft.run({ so_credit: 100, ly_do: 'Đăng ký thêm' })).rejects.toThrow(/thương hiệu được liên kết/);
    return answer('Bờ Hiên có cà phê muối ở 15 Lê Văn Sỹ.');
  });
  expect(await say(sample, 'Cà phê Bờ Hiên có ở đâu?')).toContain('15 Lê Văn Sỹ');
  expect(seen.mock.calls[0][0].context).toContain('<linked_brand>');
  expect(seen.mock.calls[0][0].context).not.toContain('35000');
  await sample.agent.delete(link).set('Origin', config.WEB_ORIGIN).expect(204);
  expect((await ask(sample, 'Cà phê Bờ Hiên có ở đâu?')).action).toMatchObject({ type: 'open_brand', brandId: target.id });
});

test('a reply only reads shared notes and the selected subject, and direct writes are blocked after external data', async () => {
  const sample = await shop();
  const first = await waitingPost(sample, 'Một bài về bếp');
  const second = await waitingPost(sample, 'Một bài về quê');
  const brandId = sample.brand.id;
  const targets = [['general', 'Điều chung'], [`post:${first.item.id}`, 'Chuyện về bếp'], [`post:${second.item.id}`, 'Chuyện về quê']];
  await database.chatSummary.createMany({ data: targets.map(([scopeKey, text]) => ({
    brandId, scopeKey, coversUntil: new Date(Date.now() - 3600000), coversUntilMessageId: randomUUID(),
    model: 'test', promptVersion: 'test', items: [{ section: 'da_chot', text, day: '2026-12-20', by: 'owner' }],
  })) });
  await database.brandMaterial.create({ data: { brandId, key: 'story', confirmedById: sample.owner.id, text: 'Câu chuyện dài. '.repeat(60) } });
  jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    expect(req.context).toContain('Điều chung');
    expect(req.context).toContain('Chuyện về bếp');
    expect(req.context).not.toContain('Chuyện về quê');
    expect((await tool(req, 'xem_cau_chuyen').run({ key: 'story' })).du_lieu_chuyen_that).toHaveLength('Câu chuyện dài. '.repeat(60).length);
    expect(chatToolAllowed('direct_write', true)).toBe(false);
    expect(chatToolAllowed('de_xuat_luu_chuyen', true)).toBe(true);
    return answer('Mình đang xem bài về bếp.');
  });
  expect((await ask(sample, 'Bài này nói gì?', { subject: { id: first.item.id, type: 'post' } })).text).toContain('bếp');
});

test('the admin observation ties a reply and its tool activity to the owner message', async () => {
  const sample = await shop();
  const admin = await staff('admin');
  const ops = await staff('ops');
  jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    await tool(req, 'de_xuat_nap_credit').run({ so_credit: 100, ly_do: 'Làm thêm video' });
    return answer('Mình đã tạo thẻ nạp, bạn bấm nhé.');
  });
  const eventsOfTurn = await events(sample, 'Nạp 100 credit');
  const ownerMessage = eventsOfTurn.find((event) => event.type === 'user').message;
  const reply = eventsOfTurn.find((event) => event.type === 'done').message;
  expect(reply.replyToId).toBe(ownerMessage.id);
  const thread = await sample.agent.get(`/api/v1/brands/${sample.brand.id}/chat`).expect(200);
  expect(thread.body.messages.find((message) => message.card?.kind === 'budget_raise').replyToId).toBe(ownerMessage.id);
  const path = `/api/v1/admin/chat-observations/${sample.brand.id}`;
  await ops.agent.get(path).expect(403);
  const observation = (await admin.agent.get(path).expect(200)).body;
  expect(observation.turns[0]).toMatchObject({
    id: ownerMessage.id, answer: reply.text, tools: [{ tool: 'de_xuat_nap_credit', status: 'ok' }],
  });
});

test('automatic memory uses the owner message, asks before saving and deduplicates proposals', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  await database.aiRoute.create({ data: {
    task: 'fact_extract', scopeKey: brandId, brandId, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: sample.owner.id,
  } });
  const ownerMessage = await database.chatMessage.create({ data: {
    brandId, role: 'user', authorId: sample.owner.id, text: 'Mình thích giọng kể giản dị, nói ngắn và dễ hiểu.',
  } });
  jest.spyOn(app.get(MODEL_CLIENT), 'readyFor').mockReturnValue(true);
  const model = jest.spyOn(app.get(MODEL_CLIENT), 'complete').mockResolvedValue({
    data: { facts: [
      { topic: 'tone', quote: 'Mình thích giọng kể giản dị, nói ngắn và dễ hiểu.', replaces: null },
      { topic: 'other', quote: 'Quán đã mở được 10 năm.', replaces: null },
    ] }, usage: usage(),
  });
  const { ChatFacts } = require('../dist/modules/owner-chat/chat-facts');
  const facts = app.get(ChatFacts, { strict: false });
  await facts.extract(brandId, ownerMessage.id);
  await facts.extract(brandId, ownerMessage.id);
  expect(model).toHaveBeenCalledWith(expect.objectContaining({ task: 'fact_extract', prompt: expect.stringContaining(ownerMessage.text) }));
  const notes = await database.brandFact.findMany({ where: { brandId } });
  expect(notes).toMatchObject([{ status: 'proposed', sourceMessageId: ownerMessage.id, text: ownerMessage.text }]);
  expect(await database.actionCard.count({ where: { brandId, kind: 'fact_review' } })).toBe(1);
});

test('chat archive keeps the original readable and searchable, and checks the stored copy before clearing PostgreSQL', async () => {
  const sample = await shop();
  const brandId = sample.brand.id;
  const oldest = await database.chatMessage.create({ data: {
    brandId, role: 'user', authorId: sample.owner.id, createdAt: new Date('2024-12-05T03:00:00Z'),
    text: 'Mẻ bánh cuốn được tráng trên bếp củi.',
    attachments: [{ fileId: randomUUID(), name: 'chuyen.png', mime: 'image/png', reading: { kind: 'story', summary: 'Bếp củi', text: 'Một mẻ bánh cuốn.' } }],
  } });
  const corrupt = jest.spyOn(archiveStorage, 'read').mockResolvedValueOnce(Buffer.from('broken archive'));
  const archive = app.get(ChatArchive, { strict: false });
  await expect(archive.archiveMonth(brandId, '2024-12')).rejects.toThrow();
  expect((await database.chatMessage.findUniqueOrThrow({ where: { id: oldest.id } })).text).toBe(oldest.text);
  corrupt.mockRestore();
  await archive.archiveMonth(brandId, '2024-12');
  await archive.archiveMonth(brandId, '2024-12');
  const archived = await database.chatMessage.findUniqueOrThrow({ where: { id: oldest.id } });
  expect(archived).toMatchObject({ text: '', archiveKey: expect.stringContaining(`chat/${brandId}/2024-12/`) });
  expect(archived.attachments).toEqual([{ fileId: oldest.attachments[0].fileId, name: 'chuyen.png', mime: 'image/png' }]);
  await expect(archive.read(randomUUID(), archived.archiveKey)).rejects.toThrow(/phạm vi/);
  const history = (await sample.agent.get(`/api/v1/brands/${brandId}/chat?before=2025-01-01T00:00:00Z`).expect(200)).body;
  expect(history.messages.find((message) => message.id === oldest.id)?.text).toBe(oldest.text);
  jest.spyOn(fakeChat, 'converse').mockImplementationOnce(async (req) => {
    const result = await tool(req, 'tim_tin_cu').run({ tu_khoa: 'bep cui', tu_ngay: '2024-12-01', den_ngay: '2024-12-31' });
    expect(result.tin[0].noi_dung).toBe(oldest.text);
    return answer('Mẻ bánh cuốn được tráng trên bếp củi.');
  });
  expect(await say(sample, 'Hồi trước mình nói nấu bằng gì?')).toBe(oldest.text);
});

test('a beauty brand never gets a promise of a cure into its profile, and the owner is told which words and why', async () => {
  const sample = await shop();
  await database.brand.update({ where: { id: sample.brand.id }, data: { industry: 'beauty' } });
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    for (const loai of ['usp.usp', 'other']) await expect(tool(req, 'de_xuat_ghi_nho').run({ loai, noi_dung: 'Cam kết trị dứt điểm mụn 100% sau 3 buổi' })).rejects.toThrow(/dứt điểm.*cam kết chữa khỏi/);
    expect(await tool(req, 'de_xuat_ghi_nho').run({ loai: 'facts.avoid', noi_dung: 'Không nói trị dứt điểm' })).toEqual({ da_tao_the: true });
    return answer('Mình đã hiểu ý bạn.');
  });
  const text = await say(sample, 'Spa mình cam kết trị dứt điểm mụn 100% sau 3 buổi nha');
  expect(text).toMatch(/đội không đưa «trị dứt điểm» vào hồ sơ hay bài viết, vì quảng cáo làm đẹp, sức khoẻ không được cam kết/);
  expect((await changeCards(sample)).length).toBe(1);
  await sample.agent.put(`/api/v1/brands/${sample.brand.id}/profile/voice`).set('Origin', config.WEB_ORIGIN)
    .send({ payload: { selfPronoun: 'spa', audiencePronoun: 'bạn', greeting: 'Hết mụn chỉ sau 3 buổi!' }, version: 0 }).expect(400)
    .expect((response) => expect(response.body.error?.message ?? response.body.message).toMatch(/Hết mụn chỉ sau 3 buổi.*không được cam kết/));
});

test('another industry keeps saying what it says', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    expect(await tool(req, 'de_xuat_ghi_nho').run({ loai: 'usp.usp', noi_dung: 'Cam kết hết đau tay khi rửa bát' })).toEqual({ da_tao_the: true });
    return answer('Mình ghi lại rồi nhé.');
  });
  expect(await say(sample, 'Cam kết hết đau tay khi rửa bát')).toBe('Mình ghi lại rồi nhé.');
});

test('a price inside a request for a post never changes the price on file, and a question about what to make makes nothing', async () => {
  const sample = await shop();
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await expect(tool(req, 'de_xuat_sua_ho_so').run({ viec: 'sua', muc: 'Bánh cuốn trứng', ten_moi: null, gia: 25000, ghi_chu: null, loai: null, bo_gia: false })).rejects.toThrow(/không phải đổi giá/);
    return answer('Giá đang ghi là 35.000đ, giá đã đổi chưa bạn?');
  });
  await say(sample, 'Viết caption ghi bánh cuốn trứng 25 nghìn giúp mình');
  expect((await changeCards(sample)).length).toBe(0);
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    await expect(tool(req, 'tu_len_bai').run({ so_bai: 1, mon: null, ngay: null })).rejects.toThrow(/hỏi ý kiến/);
    return answer('Bạn muốn kể về mẻ bánh đầu ngày hay cách pha nước chấm?');
  });
  await say(sample, 'Giờ nên bắt đầu làm bài gì?');
  expect(await database.contentIdea.count({ where: { brandId: sample.brand.id } })).toBe(0);
});

