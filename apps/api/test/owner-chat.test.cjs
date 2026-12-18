require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { CHAT_MODEL, MODEL_CLIENT, ModelWriteError } = require('../dist/modules/knowledge/model-client');
const { capReply, failReply, replyProblem, ReplyGate } = require('../dist/modules/owner-chat/chat-agent');
const { ownerNamedIt, wrongBrandOf } = require('../dist/modules/owner-chat/owner-words');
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
afterAll(async () => {
  // Posts these tests start without waiting for them would hold up the next file: the worker takes one job every two seconds.
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state = 'created'`;
  await app?.close();
});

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
  const weekStart = new Date('2026-12-14T00:00:00Z');
  const plan = await database.plan.upsert({ where: { brandId_weekStart: { brandId, weekStart } }, update: {}, create: { brandId, weekStart, status: 'review' } });
  const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: new Date(Date.now() + 86_400_000), status: 'approved' } });
  const content = await database.content.create({ data: { brandId, planItemId: item.id, status: 'review', caption: `Caption ${topic}` } });
  const card = await database.actionCard.create({ data: { brandId, kind: 'asset_review', expiresAt: new Date(Date.now() + 86_400_000), payload: { title: 'Duyệt', body: { contentId: content.id, caption: 'x', checks: [], revisionsLeft: 1 } } } });
  return { plan, item, content, card };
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
    const post = { mon: 'bánh cuốn trứng', chu_de: 'Bánh cuốn tráng tại chỗ', y_chinh: 'Bánh cuốn tráng tại chỗ, ăn nóng', ngay: day, chi_nhanh: null };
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
