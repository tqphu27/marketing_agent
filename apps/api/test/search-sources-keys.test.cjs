require('reflect-metadata');

const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { BrandResearchService } = require('../dist/modules/assistant/research');
const { BrandKeys, withoutKeys } = require('../dist/modules/knowledge/brand-keys');
const { LinkReader } = require('../dist/modules/knowledge/link-reader');
const { remainingModelAllowance } = require('../dist/modules/knowledge/model-allowance');
const { CHAT_MODEL, ModelWriteError } = require('../dist/modules/knowledge/model-client');
const { AnthropicAdapter, ModelGateway } = require('../dist/modules/knowledge/model-gateway');
const { jsonIn } = require('../dist/modules/knowledge/web-search');
const { ApifyProvider } = require('../dist/modules/sources/apify');
const { actorInput, limitsOf, readItem, sourceQuerySchema } = require('../dist/modules/sources/actors');
const { SourceRunner } = require('../dist/modules/sources/sources.module');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

/** Made up for these tests; nothing accepts them. */
const secretOf = (id) => `${id}:${randomBytes(32).toString('base64')}`;
const first = secretOf('k1');
const systemKey = 'system-key-for-tests-only';
const brandKey = 'brand-key-for-tests-only-7788';

let app;
let config;
let database;
let gateway;
let server;
let site;
const quote = 'Khách văn phòng ghé đông nhất từ bảy giờ đến tám giờ sáng.';
const fakeChat = { readyFor: () => true, converse: async () => { throw new Error('Test này chưa đặt câu trả lời.'); } };
const noNetwork = async () => { throw new Error('Test không được gọi mạng.'); };

const start = async (extra) => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, ...extra }).overrideProvider(CHAT_MODEL).useValue(fakeChat).compile();
  const made = moduleRef.createNestApplication();
  setup(made);
  await made.init();
  return made;
};

beforeAll(async () => {
  const loaded = loadConfig();
  if (!loaded.TEST_DATABASE_URL || loaded.TEST_DATABASE_URL === loaded.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  // Whatever keys this machine has are left out, so nothing here can reach a provider.
  config = {
    ...loaded, DATABASE_URL: loaded.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: false, FEATURE_WEB_SEARCH: false,
    ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, GOOGLE_GENERATIVE_AI_API_KEY: undefined, APIFY_TOKEN: undefined, KEY_ENCRYPTION_SECRET: undefined,
  };
  app = await start({ FEATURE_WEB_SEARCH: true });
  database = app.get(Database);
  gateway = app.get(ModelGateway);
  app.get(LinkReader).allow = () => true;
  server = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<html><body><p>${quote}</p></body></html>`));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.research', 'assistant.chat_compact', 'assistant.fact_extract') AND state = 'created'`;
  await app?.close();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
});

async function shop({ allowance = 5_000_000, target = app } = {}) {
  const email = `${randomUUID()}@search.test`;
  const owner = await database.user.create({ data: { name: 'Chị Lan', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: 'Bánh cuốn Lan', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  await database.branch.create({ data: { brandId: brand.id, name: 'Lan', address: '12 Hàng Gà', areaCode: 'HN' } });
  if (allowance) await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: brand.id, microUsd: allowance } });
  const agent = request.agent(target.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { brand, owner, agent };
}
const route = (sample, task) => database.aiRoute.create({ data: { task, scopeKey: sample.brand.id, brandId: sample.brand.id, provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', updatedById: sample.owner.id } });
const tokens = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };
const ask = (brandId, extra = {}) => ({
  task: 'research', brandId, provider: 'anthropic', model: 'claude-sonnet-5-5', system: 'Luật', prompt: 'Câu hỏi', schema: { type: 'object' }, maxTokens: 100, effort: 'low', search: { maxUses: 3 }, ...extra,
});
/** Puts a stub in for a provider until the test ends. */
const stub = (complete, provider = 'anthropic') => {
  const spy = jest.fn(complete);
  jest.replaceProperty(gateway.adapters, provider, { ready: true, complete: spy });
  return spy;
};
const left = (sample) => remainingModelAllowance(database, sample.brand.id);

test('Claude: the search tool is capped, a paused turn goes on, and sources, searches and tokens add up', async () => {
  const sent = [];
  const usage = (searches) => ({ input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } });
  const result = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://bao.test/a', title: 'Báo A', page_age: null, encrypted_content: 'x' }] };
  const failed = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } };
  const answers = [
    { stop_reason: 'pause_turn', usage: usage(2), content: [{ type: 'text', text: 'Để mình tìm {thử}.', citations: null }, result] },
    { stop_reason: 'end_turn', usage: usage(1), content: [failed, { type: 'text', text: '{"ok":true}', citations: [{ type: 'web_search_result_location', url: 'https://bao.test/a', title: 'Báo A', cited_text: 'Câu gốc', encrypted_index: 'y' }] }] },
  ];
  const adapter = new AnthropicAdapter(systemKey, async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', ...answers[sent.length - 1] }), { headers: { 'content-type': 'application/json' } });
  });
  const reply = await adapter.complete(ask(null, { search: { maxUses: 3, blockedDomains: ['xau.test'] } }));
  expect(reply).toEqual({
    model: 'claude-sonnet-5-5', data: { ok: true }, searches: 3, sources: [{ url: 'https://bao.test/a', title: 'Báo A', quote: 'Câu gốc' }],
    tokens: { inputTokens: 200, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 0 },
  });
  expect(sent[0].tools).toEqual([{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, blocked_domains: ['xau.test'] }]);
  // A strict format is refused together with citations, so the shape is asked for in words.
  expect(sent[0].output_config).toEqual({ effort: 'low' });
  expect(sent[1].messages[1]).toEqual({ role: 'assistant', content: answers[0].content });
});

test('Claude without a search sends what it always did', async () => {
  let sent;
  const adapter = new AnthropicAdapter(systemKey, async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }], usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { 'content-type': 'application/json' } });
  });
  const reply = await adapter.complete(ask(null, { search: undefined }));
  expect(reply).toEqual({ model: 'claude-sonnet-5-5', data: { ok: 1 }, tokens: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } });
  expect(sent.tools).toBeUndefined();
  expect(sent.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Câu hỏi' }] }]);
  expect(sent.output_config.format).toEqual({ type: 'json_schema', schema: { type: 'object' } });
});

/** The AI SDK is ES modules, which jest cannot load here, so the real adapter runs in a plain node process on a fake fetch. */
const throughSdk = (provider, model, body) => JSON.parse(execFileSync(process.execPath, ['-e', `
  const { AiSdkAdapter } = require('./dist/modules/knowledge/model-gateway');
  let sent;
  const adapter = new AiSdkAdapter(${JSON.stringify(provider)}, 'key-for-tests', async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(${JSON.stringify(JSON.stringify(body))}, { headers: { 'content-type': 'application/json' } });
  });
  adapter.complete(${JSON.stringify(ask(null, { provider, model, search: { maxUses: 4, blockedDomains: ['xau.test'] } }))})
    .then((reply) => process.stdout.write(JSON.stringify({ reply, sent })));
`], { cwd: `${__dirname}/..`, encoding: 'utf8' }));

test('OpenAI: only searches are counted, not pages opened, and the addresses come back', () => {
  const { reply, sent } = throughSdk('openai', 'gpt-6.1-terra', {
    id: 'resp_1', created_at: 1, model: 'gpt-6.1-terra', usage: { input_tokens: 50, output_tokens: 5 },
    output: [
      { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', queries: ['a'], sources: [{ type: 'url', url: 'https://bao.test/a' }] } },
      { type: 'web_search_call', id: 'ws_2', status: 'completed', action: { type: 'open_page', url: 'https://bao.test/a' } },
      { type: 'message', role: 'assistant', id: 'msg_1', content: [{ type: 'output_text', text: '{"ok":true}', annotations: [{ type: 'url_citation', url: 'https://bao.test/a', title: 'Báo A', start_index: 0, end_index: 5 }] }] },
    ],
  });
  expect(reply).toMatchObject({ data: { ok: true }, searches: 1, sources: [{ url: 'https://bao.test/a', title: null, quote: null }], tokens: { inputTokens: 50, outputTokens: 5 } });
  expect(sent).toMatchObject({ store: false, max_tool_calls: 4, tools: [{ type: 'web_search', filters: { blocked_domains: ['xau.test'] } }] });
});

test('Gemini: the queries it ran are counted and its pages come back', () => {
  const { reply, sent } = throughSdk('google', 'gemini-3.8-flash', {
    candidates: [{
      content: { role: 'model', parts: [{ text: '```json\n{"ok":true}\n```' }] }, finishReason: 'STOP',
      groundingMetadata: { webSearchQueries: ['a', 'b'], groundingChunks: [{ web: { uri: 'https://chuyen-huong.test/1', title: 'bao.test' } }] },
    }],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5, totalTokenCount: 55 },
  });
  expect(reply).toMatchObject({ data: { ok: true }, searches: 2, sources: [{ url: 'https://chuyen-huong.test/1', title: 'bao.test', quote: null }] });
  expect(sent.tools).toEqual([{ googleSearch: {} }]);
  expect(jsonIn('không có gì')).toBeUndefined();
});

test('searches are priced, logged and taken from the allowance; a run the allowance cannot cover does not start', async () => {
  const sample = await shop({ allowance: 1_000_000 });
  const complete = stub(async () => ({ model: 'claude-sonnet-5-5', tokens, searches: 3, sources: [], data: { ok: true } }));
  const { usage } = await gateway.complete(ask(sample.brand.id));
  // 1000 × 2 + 100 × 10, and three searches at 10,000.
  expect(usage).toMatchObject({ costMicroUsd: 33_000, searchCalls: 3 });
  expect(await database.aiCall.findFirst({ where: { brandId: sample.brand.id } })).toMatchObject({ searchCalls: 3, costMicroUsd: 33_000, paidBy: 'system' });
  expect(await left(sample)).toBe(967_000);
  // An answer nobody can use still cost its searches.
  complete.mockResolvedValueOnce({ model: 'claude-sonnet-5-5', tokens, searches: 1, failure: 'Mô hình trả về JSON không hợp lệ.' });
  await expect(gateway.complete(ask(sample.brand.id))).rejects.toMatchObject({ usage: { costMicroUsd: 13_000 } });

  const poor = await shop({ allowance: 20_000 });
  complete.mockClear();
  await expect(gateway.complete(ask(poor.brand.id))).rejects.toThrow(/không đủ cho một lần tìm web/);
  expect(complete).not.toHaveBeenCalled();
});

const look = async (sample) => {
  await sample.agent.post(`/api/v1/brands/${sample.brand.id}/research`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ kinds: ['audience'] }).expect(200);
  const row = await database.brandResearch.findFirstOrThrow({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'desc' } });
  await app.get(BrandResearchService).search(row.id);
  return database.brandResearch.findUniqueOrThrow({ where: { id: row.id } });
};
const finding = (extra = {}) => ({ claim: 'Khách văn phòng hay ghé vào đầu buổi sáng.', url: `${site}/bai`, quote, ...extra });

test('research through the API ends on the same card, with every quote checked on its page', async () => {
  const sample = await shop();
  await route(sample, 'research');
  const complete = stub(async () => ({ model: 'claude-sonnet-5-5', tokens, searches: 2, sources: [], data: { findings: [finding(), finding({ quote: 'Câu này không hề có trong trang đã nêu.' })], profile: [] } }));
  const row = await look(sample);
  // In use at once; nobody has answered the card yet.
  expect(row).toMatchObject({ status: 'confirmed', confirmedById: null, costMicroUsd: 23_000 });
  expect(row.findings).toHaveLength(1);
  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'research', search: { maxUses: 10 } });
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'research_review' } })).toBe(1);
  expect(await database.appTask.count({ where: { brandId: sample.brand.id } })).toBe(0);
  // The job delivered twice finds the work done.
  await app.get(BrandResearchService).search(row.id);
  expect(complete).toHaveBeenCalledTimes(1);
});

test('research that finds nothing that holds, or fails, stops there and says so once', async () => {
  const sample = await shop();
  await route(sample, 'research');
  const complete = stub(async () => ({ model: 'claude-sonnet-5-5', tokens, searches: 1, sources: [], data: { findings: [finding({ quote: 'Câu này không hề có trong trang đã nêu.' })], profile: [] } }));
  expect(await look(sample)).toMatchObject({ status: 'failed', costMicroUsd: 13_000 });
  complete.mockRejectedValue(new Error('mạng lỗi'));
  expect(await look(sample)).toMatchObject({ status: 'failed', costMicroUsd: 0 });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'research_review' } })).toBe(0);
});

const chat = async (sample, text) => {
  const { text: raw } = await sample.agent.post(`/api/v1/brands/${sample.brand.id}/chat`).set('Origin', config.WEB_ORIGIN).send({ text }).expect(200);
  return raw.trim().split('\n\n').map((line) => JSON.parse(line.replace(/^data: /, ''))).filter((event) => event.type === 'text').map((event) => event.delta).join('');
};
const chatUsage = { model: 'claude-sonnet-5-5', ...tokens, costMicroUsd: 300, latencyMs: 1 };

test('the chat looks a question up at most three times a message, and shows the pages it used', async () => {
  const sample = await shop();
  await route(sample, 'chat_reply');
  const complete = stub(async () => ({ model: 'claude-sonnet-5-5', tokens, searches: 1, sources: [{ url: 'https://bao.test/gia', title: 'Giá', quote: null }], data: { answer: 'Khoảng 40.000đ.', urls: ['https://bao.test/gia', 'https://bia-ra.test/'] } }));
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    const look = req.tools.find((item) => item.name === 'tra_cuu_web');
    expect(await look.run({ cau_hoi: 'Giá bánh cuốn trung bình ở Hà Nội' })).toEqual({ du_lieu_tu_web: 'Khoảng 40.000đ.', nguon: ['https://bao.test/gia'] });
    await expect(look.run({ cau_hoi: 'Số 0912 345 678 là của ai' })).rejects.toThrow(/chưa tra được/);
    await look.run({ cau_hoi: 'Giá bánh cuốn ở Hải Phòng' });
    await expect(look.run({ cau_hoi: 'Giá bánh cuốn ở Nam Định' })).rejects.toThrow(/đủ số lần/);
    return { text: 'Ở Hà Nội khoảng 40.000đ một đĩa.', usage: chatUsage, toolCalls: [] };
  });
  expect(await chat(sample, 'Bánh cuốn chỗ khác bán bao nhiêu?')).toBe('Ở Hà Nội khoảng 40.000đ một đĩa.\n\nNguồn:\nhttps://bao.test/gia');
  expect(complete).toHaveBeenCalledTimes(2);
  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'chat_search', search: { maxUses: 1 } });
  expect(await database.aiCall.count({ where: { brandId: sample.brand.id, task: 'chat_search', searchCalls: 1 } })).toBe(2);
  expect(await left(sample)).toBe(5_000_000 - 2 * 13_000);
});

test('switched off, nothing is offered: no chat tool, no research, no API route for it', async () => {
  const off = await start({});
  try {
    const sample = await shop({ target: off });
    await route(sample, 'chat_reply');
    await route(sample, 'research');
    off.get(ModelGateway).adapters.anthropic = { ready: true, complete: noNetwork };
    let names;
    jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => { names = req.tools.map((item) => item.name); return { text: 'Chào bạn.', usage: chatUsage, toolCalls: [] }; });
    expect(await chat(sample, 'Chào đội')).toBe('Chào bạn.');
    expect(names).toContain('xem_thuong_hieu');
    expect(names).not.toContain('tra_cuu_web');
    expect((await sample.agent.get(`/api/v1/brands/${sample.brand.id}/research`).expect(200)).body.kinds).toEqual([]);
    expect(off.get(SourceRunner).ready).toBe(false);
    expect(off.get(BrandKeys).ready).toBe(false);
  } finally {
    await off.close();
  }
});

test('a brand key is encrypted, kept to its brand, and read again after the secret changes', async () => {
  const sample = await shop();
  const other = await shop();
  const keys = new BrandKeys({ ...config, KEY_ENCRYPTION_SECRET: first }, database);
  const shown = await keys.save(sample.brand.id, 'anthropic', brandKey, sample.owner.id);
  expect(shown).toEqual({ id: expect.any(String), provider: 'anthropic', last4: '7788', createdAt: expect.any(Date) });
  const row = await database.brandProviderKey.findUniqueOrThrow({ where: { id: shown.id } });
  expect(JSON.stringify(row)).not.toContain(brandKey);
  expect(Buffer.from(row.ciphertext, 'base64').toString('latin1')).not.toContain(brandKey);
  expect(await keys.find(sample.brand.id, 'anthropic')).toEqual({ id: shown.id, key: brandKey });
  expect(await keys.find(sample.brand.id, 'openai')).toBeNull();

  // Copied to another brand's row, or changed, it does not open.
  await database.brandProviderKey.create({ data: { brandId: other.brand.id, provider: 'anthropic', ciphertext: row.ciphertext, keyId: 'k1', last4: '7788', createdById: other.owner.id } });
  await expect(keys.find(other.brand.id, 'anthropic')).rejects.toThrow(/Không giải mã được/);

  const second = secretOf('k2');
  const both = new BrandKeys({ ...config, KEY_ENCRYPTION_SECRET: `${second},${first}` }, database);
  expect((await both.find(sample.brand.id, 'anthropic')).key).toBe(brandKey);
  // Only this brand's row is left for the change; the copied one above would stop it.
  await database.brandProviderKey.deleteMany({ where: { brandId: other.brand.id } });
  await both.rotate();
  const after = new BrandKeys({ ...config, KEY_ENCRYPTION_SECRET: second }, database);
  expect((await after.find(sample.brand.id, 'anthropic')).key).toBe(brandKey);
  await expect(keys.find(sample.brand.id, 'anthropic')).rejects.toThrow(/không còn khoá mã hoá/);
  await after.revoke(sample.brand.id, 'anthropic');
  expect(await after.find(sample.brand.id, 'anthropic')).toBeNull();
  await expect(new BrandKeys(config, database).save(sample.brand.id, 'anthropic', brandKey, sample.owner.id)).rejects.toThrow(/KEY_ENCRYPTION_SECRET/);
});

test('calls go on the brand key first, off the allowance; when it fails the system key does not step in', async () => {
  const sample = await shop({ allowance: 0 });
  const keys = new BrandKeys({ ...config, KEY_ENCRYPTION_SECRET: first }, database);
  const own = new ModelGateway({ ...config, ANTHROPIC_API_KEY: systemKey }, database, keys);
  const system = jest.fn(async () => ({ model: 'claude-sonnet-5-5', tokens, data: 'system' }));
  own.adapters.anthropic = { ready: true, complete: system };
  const { id } = await keys.save(sample.brand.id, 'anthropic', brandKey, sample.owner.id);
  const used = [];
  let answer = async () => ({ model: 'claude-sonnet-5-5', tokens, data: 'brand' });
  own.adapterWith = (_provider, key) => { used.push(key); return { ready: true, complete: () => answer() }; };
  const writing = ask(sample.brand.id, { task: 'script_write', search: undefined });

  // No allowance at all, and it still runs: the brand pays its provider.
  expect((await own.complete(writing)).data).toBe('brand');
  expect(used).toEqual([brandKey]);
  await database.brandModelGrant.create({ data: { id: randomUUID(), brandId: sample.brand.id, microUsd: 1000, createdAt: new Date(Date.now() - 60_000) } });
  expect(await left(sample)).toBe(1000);
  expect((await database.brandProviderKey.findUniqueOrThrow({ where: { id } })).lastUsedAt).not.toBeNull();

  answer = async () => { throw new Error(`401 Incorrect API key provided: ${brandKey}, or sk-abc12***xyz9`); };
  const error = await own.complete(writing).catch((caught) => caught);
  expect(error).toBeInstanceOf(ModelWriteError);
  expect(error.message).toMatch(/khoá riêng của thương hiệu/);
  expect(system).not.toHaveBeenCalled();
  const calls = await database.aiCall.findMany({ where: { brandId: sample.brand.id }, orderBy: { createdAt: 'asc' } });
  expect(calls.map((row) => [row.paidBy, row.status])).toEqual([['brand_key', 'ok'], ['brand_key', 'error']]);
  const saved = await database.brandProviderKey.findUniqueOrThrow({ where: { id } });
  expect(saved.lastError).toMatch(/401/);
  for (const text of [error.message, JSON.stringify(calls), JSON.stringify(saved)]) {
    expect(text).not.toContain(brandKey);
    expect(text).not.toContain('sk-abc12');
  }

  // A key the server can no longer read stops the call too.
  const blind = new ModelGateway({ ...config, ANTHROPIC_API_KEY: systemKey }, database);
  blind.adapters.anthropic = { ready: true, complete: system };
  await expect(blind.complete(writing)).rejects.toThrow(/không còn khoá mã hoá/);
  expect(system).not.toHaveBeenCalled();
  await keys.revoke(sample.brand.id, 'anthropic');
  expect((await own.complete({ ...writing, prompt: 'x' })).data).toBe('system');
  expect(withoutKeys('a apify_api_ABCDEFGH b')).toBe('a [khoá] b');
});

const query = { source: 'facebook_pages', pages: ['https://www.facebook.com/quanthu'] };
const post = { url: 'https://www.facebook.com/quanthu/posts/1', text: 'Khai trương, gọi 0912 345 678 gặp @lan', time: '2026-12-20T01:00:00.000Z', likes: 12, user: { name: 'Nguyễn Văn Thử', profilePic: 'https://anh.test/x' } };
/** Answers as Apify's API reference describes; `calls` keeps what was asked. */
function apify(run, items = [post]) {
  const calls = [];
  const provider = new ApifyProvider({ ...config, APIFY_TOKEN: 'token-for-tests' }, async (url, init) => {
    calls.push({ url: String(url), method: init.method, auth: init.headers.Authorization, body: init.body && JSON.parse(init.body) });
    const body = String(url).includes('/datasets/') ? items : { data: { id: 'run1', defaultDatasetId: 'data1', ...run(calls.length, String(url)) } };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  return { calls, provider };
}
const external = (sample) => database.externalCall.findMany({ where: { brandId: sample.brand.id } });

test('a paid source runs once for a research, inside its limits, and its bill comes off the allowance once', async () => {
  const sample = await shop();
  const { calls, provider } = apify((count) => (count === 1 ? { status: 'RUNNING' } : { status: 'SUCCEEDED', usageTotalUsd: 0.0123 }));
  const runner = new SourceRunner(database, provider);
  const researchId = randomUUID();
  const [one, two] = await Promise.all([runner.run(sample.brand.id, researchId, query, 20), runner.run(sample.brand.id, researchId, query, 20)]);
  expect([one.status, two.status].sort()).toEqual(['already', 'ok']);
  const found = [one, two].find((row) => row.status === 'ok');
  // Nobody's name, picture or phone comes along.
  expect(found.items).toEqual([{ url: post.url, text: 'Khai trương, gọi [ẩn] gặp [ẩn]', at: post.time, figures: { likes: 12 } }]);
  expect(calls).toHaveLength(3);
  const begin = new URL(calls[0].url);
  expect(`${begin.origin}${begin.pathname}`).toBe('https://api.apify.com/v2/actors/apify~facebook-posts-scraper/runs');
  expect(Object.fromEntries(begin.searchParams)).toEqual({ maxItems: '20', maxTotalChargeUsd: '0.101', timeout: '300' });
  expect(calls[0].body).toEqual({ startUrls: [{ url: query.pages[0] }], resultsLimit: 20, captionText: false });
  expect(calls.every((call) => call.auth === 'Bearer token-for-tests' && !call.url.includes('token'))).toBe(true);
  expect(await external(sample)).toEqual([expect.objectContaining({ researchId, provider: 'apify', status: 'ok', items: 1, costMicroUsd: 12_300, charged: true, runId: 'run1' })]);
  expect(await left(sample)).toBe(5_000_000 - 12_300);
});

test('a source that brings nothing is not charged to the brand; one stopped at a limit keeps what it has', async () => {
  const sample = await shop();
  const empty = apify(() => ({ status: 'FAILED', usageTotalUsd: 0.05 }), []);
  expect(await new SourceRunner(database, empty.provider).run(sample.brand.id, randomUUID(), query)).toEqual({ status: 'error', items: [] });
  expect(await external(sample)).toEqual([expect.objectContaining({ status: 'error', costMicroUsd: 50_000, charged: false })]);
  expect(await left(sample)).toBe(5_000_000);
  // The operator still sees what it cost.
  const email = `${randomUUID()}@search.test`;
  await database.user.create({ data: { name: 'Admin', email, role: 'admin' } });
  const admin = request.agent(app.getHttpAdapter().getInstance());
  await admin.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await admin.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  const { body } = await admin.get('/api/v1/admin/ai-usage?days=7').expect(200);
  expect(body.brands.find((row) => row.brandId === sample.brand.id)).toMatchObject({ calls: 1, failedCalls: 1, costMicroUsd: 50_000 });

  const cut = apify(() => ({ status: 'TIMED-OUT', usageTotalUsd: null }));
  expect((await new SourceRunner(database, cut.provider).run(sample.brand.id, randomUUID(), query, 10)).status).toBe('partial');
  // No figure from Apify: the ceiling is written down, never less than was spent.
  expect(await left(sample)).toBe(5_000_000 - limitsOf(query, 10).maxChargeMicroUsd);
});

test('a run past its time is aborted, and a start that fails is not tried again', async () => {
  const limits = { maxItems: 5, maxChargeMicroUsd: 10_000, timeoutMs: 50 };
  const source = (provider) => provider.run({ actor: 'apify/facebook-posts-scraper', input: {}, limits, read: (row) => readItem('facebook_pages', row) });
  const slow = apify((_count, url) => ({ status: url.includes('waitForFinish=20') ? 'ABORTED' : 'RUNNING', usageTotalUsd: 0.001 }));
  const inner = slow.provider.fetcher;
  slow.provider.fetcher = async (url, init) => {
    if (!String(url).endsWith('waitForFinish=60')) return inner(url, init);
    return new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('hết giờ'))); });
  };
  expect(await source(slow.provider)).toMatchObject({ status: 'partial', costMicroUsd: 1000, runId: 'run1' });
  expect(slow.calls.some((call) => call.method === 'POST' && call.url.endsWith('/actor-runs/run1/abort'))).toBe(true);

  let tries = 0;
  const broken = new ApifyProvider({ ...config, APIFY_TOKEN: 'token-for-tests' }, async () => { tries += 1; throw new Error('mất mạng token-for-tests'); });
  const failed = await source(broken);
  expect(failed).toMatchObject({ status: 'error', items: [], costMicroUsd: 0 });
  expect(failed.detail).not.toContain('token-for-tests');
  expect(tries).toBe(1);
});

test('no source runs without a token, over the allowance, or outside the list', async () => {
  const poor = await shop({ allowance: 1_000 });
  const { calls, provider } = apify(() => ({ status: 'SUCCEEDED' }));
  expect((await new SourceRunner(database, provider).run(poor.brand.id, randomUUID(), query)).status).toBe('no_allowance');
  expect((await new SourceRunner(database, new ApifyProvider(config, noNetwork)).run(poor.brand.id, randomUUID(), query)).status).toBe('no_key');
  expect(calls).toEqual([]);
  expect(await external(poor)).toEqual([]);
  expect(sourceQuerySchema.safeParse({ source: 'facebook_pages', pages: ['https://facebook.com.xau.test/a'] }).success).toBe(false);
  expect(sourceQuerySchema.safeParse({ source: 'instagram', pages: [] }).success).toBe(false);
  expect(limitsOf({ source: 'tiktok', searches: ['a b'] }, 9999)).toMatchObject({ maxItems: 300, maxChargeMicroUsd: 1_111_000 });
  expect(actorInput({ source: 'google_maps', searches: ['bánh cuốn', 'phở'], area: 'Hà Nội' }, 100)).toMatchObject({ maxCrawledPlacesPerSearch: 50, maxReviews: 0, scrapeContacts: false });
  expect(readItem('google_maps', { url: 'https://www.google.com/maps/x', title: 'Phở Thử', phone: '0912345678', totalScore: 4.5 })).toEqual({ url: 'https://www.google.com/maps/x', text: 'Phở Thử', at: null, figures: { rating: 4.5 } });
});
