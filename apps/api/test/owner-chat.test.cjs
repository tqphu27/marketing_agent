require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { CHAT_MODEL, ModelWriteError } = require('../dist/modules/knowledge/model-client');
const { capReply, failReply, replyProblem } = require('../dist/modules/owner-chat/chat-agent');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;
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
    .overrideProvider(CHAT_MODEL).useValue(fakeChat)
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});

afterEach(() => jest.restoreAllMocks());
afterAll(async () => { await app?.close(); });

async function shop({ route = true, credits = 120 } = {}) {
  const email = `${randomUUID()}@owner-chat.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  await database.menuItem.create({ data: { brandId: brand.id, name: 'Bánh cuốn trứng', priceVnd: 35000 } });
  if (credits) await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits, balanceAfter: credits } });
  if (route) await database.aiRoute.create({ data: { task: 'chat_reply', scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: owner.id } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}

async function say(sample, text) {
  const response = await sample.agent.post(`/api/v1/brands/${sample.brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text }).expect(200);
  const events = response.text.trim().split('\n\n').map((raw) => JSON.parse(raw.replace(/^data: /, '')));
  return events.find((event) => event.type === 'done').message.text;
}

const tool = (request, name) => request.tools.find((item) => item.name === name);

test('the reply checks block internal words, ids and claims of what only the owner can do', () => {
  expect(replyProblem('Dạ, bánh cuốn trứng giá 35.000đ bạn nhé.', new Set())).toBeNull();
  expect(replyProblem('Mình là trợ lý AI của bạn.', new Set())).toMatch(/nội bộ/);
  expect(replyProblem('Mình đã gọi xem_ke_hoach rồi.', new Set())).toMatch(/tên hàm/);
  expect(replyProblem(`Mã bài 3f1c2a4e-1b2c-4d5e-8f90-1234567890ab`, new Set())).toMatch(/mã nội bộ/);
  expect(replyProblem('Mình đã nạp 100 credit cho bạn.', new Set(['de_xuat_nap_credit']))).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã tạo thẻ nạp, bạn bấm nhé.', new Set())).toMatch(/chưa xảy ra/);
  expect(replyProblem('Mình đã tạo thẻ nạp, bạn bấm nhé.', new Set(['de_xuat_nap_credit']))).toBeNull();
  expect(replyProblem('Bạn đã duyệt kế hoạch tuần này rồi.', new Set())).toBeNull();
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
  expect(seen.system).toContain('Bánh cuốn Lan');
  expect(seen.system).toContain('Số dư: 120 credit');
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

test('a failed model call still counts its tokens, and the day cap stops the chat until tomorrow', async () => {
  const sample = await shop();
  const converse = jest.spyOn(fakeChat, 'converse').mockRejectedValueOnce(new ModelWriteError('Mô hình từ chối trả lời.', usage(990)));
  expect(await say(sample, 'Chào')).toBe(failReply);
  // 990 + 20 tokens is past the test cap of 1000: the next message does not reach the model.
  expect(await say(sample, 'Còn đó không?')).toBe(capReply);
  expect(converse).toHaveBeenCalledTimes(1);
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
  expect(audit).toMatchObject({ from: 'inherit', to: '5000 token/ngày · 3 bước' });

  let steps;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => { steps = req.maxSteps; return { text: 'Dạ.', usage: usage(4000), toolCalls: [] }; });
  await say(sample, 'Chào');
  expect(steps).toBe(3);
  // 4000 + 20 tokens is under this brand's 5000; a second turn goes past it.
  await say(sample, 'Còn đó không?');
  expect(await say(sample, 'Alo')).toBe(capReply);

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
    .mockImplementationOnce(async (req) => { await tool(req, 'xem_ke_hoach').run({}); return { text: 'Mình là agent.', usage: usage(), toolCalls: [] }; })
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
