require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { sharePercents } = require('@campaign/shared');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { StrategyPlans } = require('../dist/modules/assistant/strategy');
const { pickWeek, pillarTurns } = require('../dist/modules/assistant/idea-bank');
const { WeekPlans } = require('../dist/modules/assistant/week-plans');
const { IdeaSuggester } = require('../dist/modules/knowledge/idea-suggester');
const { KnowledgeService, videoStream } = require('../dist/modules/knowledge/knowledge.service');
const { CHAT_MODEL, MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { captionPrompt, scriptPrompt } = require('../dist/modules/knowledge/video-writer');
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
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.strategy_draft', 'assistant.week_draft', 'assistant.chat_compact') AND state = 'created'`;
  await app?.close();
});

const profile = {
  'goals.goal': 'Có thêm khách buổi sáng', 'usp.products': 'Bánh cuốn nóng', 'usp.usp': 'Tráng bánh theo mẻ nhỏ', 'audience.target': 'Dân văn phòng quanh quán',
  'resources.setting': 'Bếp', 'resources.crew': 'Lan tự quay', 'resources.cast': 'Lan', 'resources.capacity': '4 video mỗi tháng',
};
async function shop({ routes = [], skip = [] } = {}) {
  const email = `${randomUUID()}@strategy.test`;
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
async function nextDay(sample) {
  await open(sample);
  await database.chatMessage.updateMany({ where: { brandId: sample.brand.id }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
}

/** The model's draft: fits the profile above unless a test changes it. `codeOf` finds the code of a piece of evidence in the prompt. */
const codeOf = (prompt, text) => prompt.match(new RegExp(`\\[([A-Z]\\d+)\\][^\\n]*${text}`))?.[1];
function draftReply(prompt) {
  const goal = codeOf(prompt, 'Có thêm khách buổi sáng');
  const who = codeOf(prompt, 'Dân văn phòng quanh quán');
  const usp = codeOf(prompt, 'Tráng bánh theo mẻ nhỏ');
  return {
    sections: [
      { section: 'goal', body: 'Ba tháng tới buổi sáng đông hơn, đếm số khách mỗi sáng.', sources: [goal], perWeek: 0 },
      { section: 'audience', body: 'Dân văn phòng quanh quán, cần bữa sáng nhanh.', sources: [who], perWeek: 0 },
      { section: 'position', body: 'Bánh tráng theo mẻ nhỏ nên luôn nóng.', sources: [usp], perWeek: 0 },
      { section: 'rhythm', body: 'Mỗi tuần 1 bài trên TikTok.', sources: [codeOf(prompt, '4 video mỗi tháng')], perWeek: 1 },
      // No source: never kept.
      { section: 'tried', body: 'Video tráng bánh từng được xem nhiều.', sources: ['Z9'], perWeek: 0 },
    ],
    pillars: [
      { name: 'Bếp sáng', percent: 50, purpose: 'Cho thấy bánh nóng', angles: ['tay tráng bánh'] },
      { name: 'Người trong quán', percent: 30, purpose: 'Để khách nhớ mặt', angles: [] },
      { name: 'Trước giờ làm', percent: 30, purpose: 'Rủ dân văn phòng ghé', angles: [] },
    ],
    pillarSources: [usp, who],
    assumptions: [{ kind: 'guess', section: 'audience', text: 'Khách chính làm việc quanh quán.', question: 'Khách chính của mình làm việc quanh quán đúng không bạn?' }],
  };
}
function fakeModel(reply = draftReply) {
  const client = app.get(MODEL_CLIENT);
  jest.spyOn(client, 'readyFor').mockReturnValue(true);
  return jest.spyOn(client, 'complete').mockImplementation(async (req) => ({ usage, data: typeof reply === 'function' ? reply(req.prompt, req) : reply }));
}
async function runDraft(sample) {
  const run = await database.brandStrategyRun.findFirstOrThrow({ where: { brandId: sample.brand.id, status: 'drafting' } });
  await app.get(StrategyPlans).run(run.id);
}

test('a complete profile gets a draft with real sources; what has none stays empty and becomes a question', async () => {
  const sample = await shop({ routes: ['strategy_draft'] });
  const complete = fakeModel();
  await open(sample);
  await open(sample);
  expect(await database.brandStrategyRun.count({ where: { brandId: sample.brand.id } })).toBe(1);
  expect(await strategy(sample)).toMatchObject({ drafting: true, canDraft: false, missing: 0 });
  await runDraft(sample);

  expect(complete.mock.calls[0][0]).toMatchObject({ task: 'strategy_draft', brandId: sample.brand.id });
  const rows = await rowsOf(sample);
  expect(rows.every((row) => row.status === 'proposed')).toBe(true);
  expect(rows.map((row) => row.section).sort()).toEqual(['assumptions', 'audience', 'goal', 'pillars', 'position', 'rhythm']);
  const answers = await database.brandAnswer.findMany({ where: { brandId: sample.brand.id } });
  const goal = rows.find((row) => row.section === 'goal');
  expect(goal.sources).toEqual([expect.objectContaining({ type: 'owner', ref: answers.find((row) => row.field === 'goals.goal').id, quote: expect.stringContaining('Có thêm khách buổi sáng') })]);
  // 50/30/30 is not a split of a whole: code makes it one.
  expect(rows.find((row) => row.section === 'pillars').data.pillars.map((row) => row.percent).reduce((sum, value) => sum + value, 0)).toBe(100);
  expect(rows.find((row) => row.section === 'assumptions').data.assumptions.map((row) => [row.kind, row.section])).toEqual([['gap', 'tried'], ['guess', 'audience']]);

  const view = await strategy(sample);
  expect(view.sections.find((row) => row.section === 'tried')).toEqual({ section: 'tried', confirmed: null, proposed: null });
  const [card] = await cardsOf(sample, 'strategy_review');
  expect(view.cardId).toBe(card.id);
  expect(card.payload.body.sections).toHaveLength(6);
  // Nothing is in use before the owner says yes.
  expect((await app.get(KnowledgeService).resolveFor(database, sample.brand.id, videoStream)).strategy).toEqual([]);

  const [pillars, position] = ['pillars', 'position'].map((section) => rows.find((row) => row.section === section));
  const keep = rows.filter((row) => row.id !== position.id).map((row) => row.id);
  await act(sample, card, { action: 'primary', data: { keep, percents: [60, 30, 20] } }, 400);
  await act(sample, card, { action: 'primary', data: { keep, percents: [60, 20, 20] } });
  const after = new Map((await rowsOf(sample)).map((row) => [row.id, row]));
  expect(after.get(position.id).status).toBe('rejected');
  expect(after.get(pillars.id)).toMatchObject({ status: 'confirmed', confirmedById: sample.owner.id, body: expect.stringContaining('Bếp sáng (60%)') });
});

test('a profile with a gap is not drafted, and a draft with a number nobody gave drops that section', async () => {
  const gap = await shop({ routes: ['strategy_draft'], skip: ['audience.target'] });
  const complete = fakeModel((prompt) => {
    const reply = draftReply(prompt);
    reply.sections[0].body = 'Tăng 250 khách mỗi sáng.';
    reply.sections[1].body = 'Dân văn phòng, gọi 0901234567.';
    return reply;
  });
  await open(gap);
  expect(await database.brandStrategyRun.count({ where: { brandId: gap.brand.id } })).toBe(0);
  await post(gap, '/strategy/draft', {}, 422);
  expect(complete).not.toHaveBeenCalled();

  const full = await shop({ routes: ['strategy_draft'] });
  await post(full, '/strategy/draft');
  await post(full, '/strategy/draft');
  expect(await database.brandStrategyRun.count({ where: { brandId: full.brand.id } })).toBe(1);
  await runDraft(full);
  expect((await rowsOf(full)).map((row) => row.section)).not.toEqual(expect.arrayContaining(['goal']));
  expect((await rowsOf(full)).map((row) => row.section)).not.toEqual(expect.arrayContaining(['audience']));
});

test('what the owner confirmed is never written over: a draft leaves it, a change waits beside it', async () => {
  const sample = await shop({ routes: ['strategy_draft', 'chat_reply'] });
  const goal = await confirmed(sample, 'goal', 'Đầu tuần đông hơn.');
  fakeModel();
  await post(sample, '/strategy/draft');
  // Answered while the draft was being written.
  const tried = await confirmed(sample, 'audience', 'Gia đình trong khu.');
  await runDraft(sample);
  expect(await database.brandStrategySection.findUniqueOrThrow({ where: { id: goal.id } })).toMatchObject({ status: 'confirmed', body: 'Đầu tuần đông hơn.' });
  expect(await rowsOf(sample, { section: { in: ['goal', 'audience'] } })).toHaveLength(2);
  expect((await database.brandStrategySection.findUniqueOrThrow({ where: { id: tried.id } })).status).toBe('confirmed');

  let context;
  jest.spyOn(fakeChat, 'converse').mockImplementation(async (req) => {
    context = req.context;
    const run = req.tools.find((item) => item.name === 'de_xuat_sua_chien_luoc').run;
    const input = { muc: 'goal', noi_dung: 'Cuối tuần đông hơn, đếm số bàn.', tru_cot: null, so_bai_moi_tuan: null, ly_do: 'Bạn muốn đổi sang cuối tuần', can_cu: 'đổi mục tiêu sang cuối tuần đông hơn' };
    await expect(run({ ...input, can_cu: 'mình muốn mở thêm chi nhánh' })).rejects.toThrow(/nguyên văn/);
    await expect(run({ ...input, noi_dung: 'Gọi 0901234567 để đặt bàn.' })).rejects.toThrow(/không ghi giá/);
    expect(await run(input)).toMatchObject({ da_tao_the: true });
    return { text: 'Mình ghi lại rồi, bạn xem thẻ rồi bấm duyệt nhé.', usage, toolCalls: [] };
  });
  await sample.agent.post(`${base(sample)}/chat`).set('Origin', config.WEB_ORIGIN).send({ text: 'Mình muốn đổi mục tiêu sang cuối tuần đông hơn' }).expect(200);
  expect(context).toContain('Đầu tuần đông hơn.');
  expect((await database.brandStrategySection.findUniqueOrThrow({ where: { id: goal.id } })).status).toBe('confirmed');
  const card = (await cardsOf(sample, 'strategy_review')).at(-1);
  expect(card.payload.body.sections).toEqual([expect.objectContaining({ section: 'goal', before: 'Đầu tuần đông hơn.', body: 'Cuối tuần đông hơn, đếm số bàn.' })]);
  await act(sample, card, { action: 'primary', data: { keep: [card.payload.body.sections[0].id] } });
  expect((await rowsOf(sample, { section: 'goal' })).map((row) => row.status)).toEqual(['superseded', 'confirmed']);
});

test('planning, scripts, captions and the chat read the confirmed sections meant for them, and nothing changes without any', async () => {
  const [plain, planned] = [await shop({ routes: ['idea_suggest', 'script_write', 'caption_write'] }), await shop({ routes: ['idea_suggest', 'script_write', 'caption_write'] })];
  for (const [section, body, data] of [
    ['goal', 'MUC_TIEU rõ'], ['audience', 'KHACH_NHAM tới'], ['position', 'DINH_VI riêng'], ['tried', 'DA_THU rồi'], ['rhythm', 'NHIP_DANG đều', { perWeek: 2 }],
  ]) await confirmed(planned, section, body, data);
  await database.brandStrategySection.create({ data: { brandId: planned.brand.id, section: 'pillars', body: 'CHUA_DUYET', sources: [] } });
  const complete = fakeModel({});
  const seen = {};
  for (const [name, sample] of [['plain', plain], ['planned', planned]]) {
    const knowledge = await app.get(KnowledgeService).resolveFor(database, sample.brand.id, videoStream);
    await app.get(IdeaSuggester).pick({ brand: { ...sample.brand, subIndustry: null }, dishes: [], posts: [], stories: [] }, knowledge).catch(() => null);
    const beats = [['hook', 5], ['story', 20], ['visit', 5]].map(([section, seconds]) => ({ section, seconds, line: 'Lời mẫu.' }));
    const context = {
      plan: { topic: 'Bánh cuốn', keyMessage: 'Bánh nóng', personaName: 'Lan' }, facts: { kind: 'dish', dish: 'Bánh cuốn trứng', note: null, priceVnd: 35000, address: '12 Hàng Gà' },
      material: { id: 'x', text: 'Bà ngoại dạy tráng bánh.' }, script: { beats },
      knowledge: { ...knowledge, template: { duration: { min: 20, max: 40 }, beats, hashtags: [], caption: 'Caption mẫu.' } },
    };
    seen[name] = { idea: complete.mock.calls.at(-1)[0], script: scriptPrompt(context), caption: captionPrompt(context) };
  }
  expect(seen.plain.idea.contextReads).not.toContain('brand_strategy');
  expect(seen.planned.idea.contextReads).toContain('brand_strategy');
  expect(seen.planned.idea.prompt).toMatch(/MUC_TIEU[\s\S]*NHIP_DANG[\s\S]*DA_THU/);
  expect(seen.planned.idea.prompt).not.toMatch(/KHACH_NHAM|DINH_VI|CHUA_DUYET/);

  for (const step of ['script', 'caption']) {
    expect(seen.plain[step].reads).not.toContain('brand_strategy');
    expect(seen.planned[step].reads).toContain('brand_strategy');
    expect(seen.planned[step].prompt).toMatch(/KHACH_NHAM[\s\S]*DINH_VI[\s\S]*DA_THU/);
    expect(seen.planned[step].prompt).not.toMatch(/MUC_TIEU|NHIP_DANG|CHUA_DUYET/);
    // Without a strategy the prompt is word for word what it was.
    expect(seen.plain[step].prompt).not.toMatch(/Chiến lược/);
  }

  // The owner did not say how many: the confirmed rhythm does.
  const drafts = [];
  for (const sample of [plain, planned]) {
    await app.get(WeekPlans).ask(sample.brand.id, {}, { ...sample.owner }, { fromChat: true });
    drafts.push((await database.weekDraft.findFirstOrThrow({ where: { brandId: sample.brand.id } })).count);
  }
  expect(drafts[1]).toBeLessThanOrEqual(2);
  expect(drafts[0]).toBeGreaterThanOrEqual(drafts[1]);
});

const mix = [
  { name: 'Mẻ bánh mới', percent: 50, purpose: 'Cho thấy bánh nóng', angles: ['tay tráng bánh', 'khói bếp'] },
  { name: 'Chuyện của Mai', percent: 30, purpose: 'Biết ai đứng bếp', angles: ['dậy sớm'] },
  { name: 'Ghé trước giờ làm', percent: 20, purpose: 'Rủ ghé thử', angles: [] },
];

test('shares hold over weeks of one post, and a kept idea still goes first', () => {
  const past = [];
  for (let at = 0; at < 10; at += 1) past.push(...pillarTurns({ pillars: mix, past }, 1));
  expect(mix.map((row) => past.filter((name) => name === row.name).length)).toEqual([5, 3, 2]);
  const row = (id, pillar, kept = false) => ({ id, menuItemId: 'a', topic: id, keyMessage: id, angle: null, materialKey: null, kept, pillar });
  const picked = pickWeek([row('1', null, true), row('2', mix[0].name), row('3', mix[0].name), row('4', mix[1].name), row('5', 'Trụ cột cũ')], 4, { pillars: mix, past: [] });
  expect(picked.map((item) => item.id)).toEqual(['1', '2', '4', '3']);
  expect(pillarTurns({ pillars: [], past: [] }, 3)).toEqual([]);
});

test('a model names the pillar of each idea only when there are pillars, and an unknown name is dropped', async () => {
  const [plain, planned] = [await shop({ routes: ['idea_suggest'] }), await shop({ routes: ['idea_suggest'] })];
  await confirmed(planned, 'pillars', 'Ba trụ cột', { pillars: mix });
  const idea = (pillar) => ({ dish: 1, topic: `Bánh nóng ${pillar}`, keyMessage: 'Bánh nóng vì làm mẻ nhỏ.', story: 0, angle: 'craft', pillar });
  const complete = fakeModel(() => ({ ideas: [idea('Mẻ bánh mới'), idea('Không có')] }));
  const pick = async (sample) => app.get(IdeaSuggester).pick({ brand: sample.brand, dishes: ['Bánh cuốn trứng'], posts: [], stories: [] }, await app.get(KnowledgeService).resolveFor(database, sample.brand.id, videoStream));
  expect((await pick(planned)).map((row) => row.pillar)).toEqual(['Mẻ bánh mới', null]);
  expect(complete.mock.calls.at(-1)[0].schema.properties.ideas.items.required).toContain('pillar');
  await pick(plain);
  expect(complete.mock.calls.at(-1)[0].schema.properties.ideas.items.required).not.toContain('pillar');
});

test('goal and what was tried are asked only on a complete profile, one a day, then the open guesses', async () => {
  const sample = await shop();
  const guess = (text, status) => ({ id: randomUUID(), kind: 'guess', section: 'audience', text, question: `${text} đúng không bạn?`, status });
  const items = [guess('Khách là dân văn phòng', 'answered'), guess('Khách ghé trước giờ làm', 'open')];
  await confirmed(sample, 'assumptions', 'Điều đội đang đoán', { assumptions: items });
  await nextDay(sample);
  await Promise.all([open(sample), open(sample)]);
  await open(sample);
  let cards = await cardsOf(sample, 'question');
  expect(cards.map((card) => card.payload.body.section)).toEqual(['goal']);
  await act(sample, cards[0], { action: 'primary', data: { answer: 'Buổi sáng kín bàn, đếm số bàn' } });
  expect(await rowsOf(sample, { section: 'goal' })).toEqual([expect.objectContaining({ status: 'confirmed', body: 'Buổi sáng kín bàn, đếm số bàn' })]);
  await open(sample);
  expect(await cardsOf(sample, 'question')).toHaveLength(1);

  await post(sample, '/chat/next-question');
  cards = await cardsOf(sample, 'question');
  expect(cards[1].payload.body.section).toBe('tried');
  await act(sample, cards[1], { action: 'secondary' });
  await post(sample, '/chat/next-question');
  cards = await cardsOf(sample, 'question');
  expect(cards[2].payload.body.assumptionId).toBe(items[1].id);
  await act(sample, cards[2], { action: 'primary', data: { answer: 'Đúng, trước 8 giờ' } });
  expect((await rowsOf(sample, { section: 'assumptions' }))[0].data.assumptions.map((row) => row.status)).toEqual(['answered', 'answered']);
  expect(await database.brandFact.findFirstOrThrow({ where: { brandId: sample.brand.id } })).toMatchObject({ topic: 'other', status: 'confirmed', text: expect.stringContaining('Đúng, trước 8 giờ') });
  expect((await post(sample, '/chat/next-question')).body.cardId).toBeNull();
});

test('after the numbers of a post the team asks once how customers took it, within the same one a day', async () => {
  const sample = await shop();
  await confirmed(sample, 'goal', 'Đông hơn.');
  await confirmed(sample, 'tried', 'Chưa đăng gì.');
  const brandId = sample.brand.id;
  const plan = await database.plan.create({ data: { brandId, weekStart: new Date('2026-12-14T00:00:00Z'), status: 'approved' } });
  const figures = async (topic) => {
    const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: new Date(), status: 'approved' } });
    const content = await database.content.create({ data: { brandId, planItemId: item.id, status: 'posted', postedAt: new Date(), caption: 'x' } });
    const card = await database.actionCard.create({ data: { brandId, kind: 'metrics_request', expiresAt: new Date(Date.now() + 86_400_000), payload: { title: 'Số liệu', contentId: content.id, body: { contentId: content.id, checkpointHours: 24 } } } });
    await act(sample, card, { action: 'primary', data: { views: 900 } });
    return content;
  };
  const first = await figures('Tráng bánh');
  await figures('Nước chấm');
  const cards = await cardsOf(sample, 'question');
  expect(cards.map((card) => card.payload.body.reactionTo)).toEqual([first.id]);
  await act(sample, cards[0], { action: 'primary', data: { answer: 'Khách quen nhắc suốt' } });
  expect(await database.brandFact.findFirstOrThrow({ where: { brandId } })).toMatchObject({ topic: 'reaction', status: 'confirmed', text: 'Bài «Tráng bánh»: Khách quen nhắc suốt' });
});

test('the page confirms what waits, old proposals are not offered, and only members change a strategy', async () => {
  const [sample, stranger] = [await shop(), await shop()];
  const propose = (section, days = 0) => database.brandStrategySection.create({ data: { brandId: sample.brand.id, section, body: 'Một mục', sources: [], proposedAt: new Date(Date.now() - days * 86_400_000) } });
  const [fresh, old] = [await propose('position'), await propose('audience', 15)];
  const view = await strategy(sample);
  expect(view.sections.filter((row) => row.proposed).map((row) => row.section)).toEqual(['position']);
  await stranger.agent.get(`${base(sample)}/strategy`).expect((response) => expect([403, 404]).toContain(response.status));
  await stranger.agent.post(`${base(sample)}/strategy/confirm`).set('Origin', config.WEB_ORIGIN).send({ ids: [fresh.id] }).expect((response) => expect([403, 404]).toContain(response.status));
  await post(stranger, '/strategy/confirm', { ids: [fresh.id] }, 404);
  await post(sample, '/strategy/confirm', { ids: [old.id] }, 409);
  const after = (await post(sample, '/strategy/confirm', { ids: [fresh.id] })).body;
  expect(after.sections.find((row) => row.section === 'position')).toMatchObject({ proposed: null, confirmed: { id: fresh.id, byName: 'Chị Lan' } });
  await post(sample, '/strategy/confirm', { ids: [fresh.id] }, 409);
});

test('percents always make a whole', () => {
  for (const shares of [[50, 30, 30], [1, 1, 1], [200, 1, 1, 1], [33, 33, 33]]) {
    const whole = sharePercents(shares);
    expect(whole.reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(Math.min(...whole)).toBeGreaterThanOrEqual(1);
  }
});
