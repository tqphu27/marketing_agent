require('reflect-metadata');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { VideoGenerator, checkVideoOutput, briefOf } = require('../dist/modules/assistant/video-generation');
const { VideoWorkflow } = require('../dist/modules/assistant/video-workflow');
const { MODEL_CLIENT } = require('../dist/modules/knowledge/model-client');
const { closestFew, principlesFor } = require('../dist/modules/knowledge/guidance');
const { neutralWording, NeutralWording } = require('../dist/modules/knowledge/neutral-wording');
const { KnowledgeService, videoStream } = require('../dist/modules/knowledge/knowledge.service');
const { scriptPrompt, captionPrompt, VideoWriter } = require('../dist/modules/knowledge/video-writer');
const { videoScriptSchema } = require('@campaign/shared');
const { setup } = require('../dist/setup');

/** Posts in any trade, in the format the writer picks (24/12/2026). The model is always a fake. */
jest.setTimeout(60_000);

let app; let config; let database; let workflow;
const usage = { model: 'claude-opus-5-5', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costMicroUsd: 1, latencyMs: 1 };
const fakeModel = { readyFor: () => true, complete: async () => { throw new Error('Test này không được gọi mô hình.'); } };
const brands = [];

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: true, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: true })
    .overrideProvider(MODEL_CLIENT).useValue(fakeModel).compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  workflow = app.get(VideoWorkflow);
  await database.jobRun.updateMany({ where: { state: { in: ['queued', 'waiting_user'] } }, data: { state: 'cancelled_no_charge' } });
  await database.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state IN ('created', 'retry')`;
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await database.aiRoute.deleteMany({ where: { brandId: { in: brands } } });
  await database.jobRun.updateMany({ where: { brandId: { in: brands }, state: { in: ['queued', 'waiting_user'] } }, data: { state: 'cancelled_no_charge' } });
  await app?.close();
});

async function until(read, label) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(75);
  }
  throw new Error(`Không quan sát được ${label}.`);
}
const cardFor = (sample, kind) => until(() => database.actionCard.findFirst({ where: { brandId: sample.brand.id, kind, state: 'pending' } }), `thẻ ${kind}`);
const act = (sample, card, action, data) => sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action, data });

/** A brand with one idea about one thing it offers, no branch, no price unless given, and nothing told yet; every step goes to the fake model. */
async function shop({ industry, channelType = 'business', kind, name, topic, keyMessage, priceVnd = null }) {
  const email = `${randomUUID()}@free-format.test`;
  const owner = await database.user.create({ data: { name: 'Chị Linh', email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name: `Thử ${name}`, industry, channelType, members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  brands.push(brand.id);
  const item = await database.menuItem.create({ data: { brandId: brand.id, kind, name, priceVnd } });
  const idea = await database.contentIdea.create({ data: {
    brandId: brand.id, menuItemId: item.id, personaName: owner.name, materialKey: `free.${randomUUID().slice(0, 8)}`, topic, keyMessage, scheduledAt: new Date(), credits: 10,
  } });
  await database.creditLedger.create({ data: { accountId: brand.id, type: 'topup', credits: 100, balanceAfter: 100 } });
  for (const task of ['script_write', 'caption_write', 'edit_spec_write']) {
    await database.aiRoute.create({ data: { task, scopeKey: brand.id, brandId: brand.id, provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium', enabled: true, updatedById: owner.id } });
  }
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  await database.$transaction((tx) => workflow.enqueue(tx, brand.id, idea.id, 'plan_draft'));
  return { brand, idea, owner, agent };
}
/** The fake writer: `script` answers the script step; the caption names the thing, the brief films each part with two shots where it fits. */
function writes(sample, name, script) {
  const calls = [];
  jest.spyOn(fakeModel, 'complete').mockImplementation(async (ask) => {
    if (ask.brandId !== sample.brand.id) throw new Error('Việc của thương hiệu khác.');
    calls.push(ask);
    if (ask.task === 'script_write') return { data: script(ask, calls), usage };
    if (ask.task === 'caption_write') return { data: { caption: `${name}: lưu lại để dùng khi cần nhé.`, hashtags: ['#meohay'] }, usage };
    const seconds = [...ask.prompt.matchAll(/^Đoạn \d+, .* \((\d+) giây\):/gm)].map((row) => Number(row[1]));
    return { data: {
      shots: seconds.flatMap((length, index) => (length > 5 ? [1, 2] : [1]).map((part) => ({ beat: index + 1, seconds: Math.ceil(length / 2), description: `Quay cận tay làm việc, góc ${part === 1 ? 'trái' : 'phải'}.`, camera: 'Cận cảnh, giữ yên', onScreen: 'Nhớ nhé' }))),
      music: 'Nhạc nhẹ', extras: [], needs: ['Khăn sạch'],
    }, usage };
  });
  return calls;
}
const part = (section, seconds, line) => ({ section, seconds, line });

const trades = [
  { it: 'a spa', shop: { industry: 'beauty', kind: 'service', name: 'Chăm sóc da mặt', topic: 'Rửa mặt sao cho đúng', keyMessage: 'Rửa mặt nhẹ tay thì da đỡ khô.' },
    script: { needs: '', format: 'howto', formatName: '', beats: [
      part('Mở đầu', 4, 'Rửa mặt xong thấy da căng rít là chưa đúng đâu bạn.'), part('Bước 1', 8, 'Bước 1, làm ướt mặt bằng nước mát, đừng dùng nước nóng.'),
      part('Bước 2', 8, 'Bước 2, tạo bọt trên tay rồi mới xoa nhẹ lên mặt.'), part('Bước 3', 8, 'Bước 3, thấm khô bằng khăn mềm, không chà.'), part('Lời mời', 5, 'Bạn lưu lại, tối nay thử nhé.')] } },
  { it: 'a fashion shop', shop: { industry: 'fashion', kind: 'product', name: 'Áo sơ mi linen', topic: 'Linen hay cotton cho mùa nóng', keyMessage: 'Linen thoáng hơn, cotton ít nhăn hơn.', priceVnd: 450000 },
    script: { needs: '', format: 'comparison', formatName: '', beats: [
      part('Mở đầu', 3, 'Trời nóng, mặc linen hay cotton?'), part('Khác nhau ở đâu', 12, 'Linen thoáng và mau khô, đổi lại dễ nhăn. Cotton mềm, ít nhăn, nhưng giữ mồ hôi lâu hơn.'),
      part('Chọn sao', 7, 'Đi biển thì linen, đi làm cả ngày thì cotton.')] } },
  { it: 'a personal channel', shop: { industry: 'education', channelType: 'personal', kind: 'topic', name: 'Tự học tiếng Anh', topic: 'Có cần học ngữ pháp trước không', keyMessage: 'Nghe và nói trước, ngữ pháp tra khi cần.' },
    script: { needs: '', format: 'other', formatName: 'Đính chính', beats: [
      part('Câu hỏi', 4, 'Có cần xong ngữ pháp rồi mới tập nói không?'), part('Trả lời', 14, 'Không cần đâu. Bạn cứ nghe và nói trước, vướng chỗ nào thì tra ngữ pháp chỗ đó, sẽ nhớ lâu hơn.')] } },
];
test.each(trades)('$it gets a post in the format the writer picked, with no story asked for', async ({ shop: input, script }) => {
  const sample = await shop(input);
  const calls = writes(sample, input.name, () => script);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'asset_review');
  expect(await database.actionCard.count({ where: { brandId: sample.brand.id, kind: 'question' } })).toBe(0);
  // The judge follows the writer's model and marks the script once.
  expect(calls.map((call) => call.task).sort()).toEqual(['caption_write', 'edit_spec_write', 'script_judge', 'script_write']);
  const [content] = (await sample.agent.get(`/api/v1/brands/${sample.brand.id}/contents`).expect(200)).body.data;
  expect(content.script.format).toEqual({ kind: script.format, ...(script.formatName ? { name: script.formatName } : {}) });
  expect(content.script.beats).toEqual(script.beats);
  expect(content.script.materialRefs).toEqual([]);
  expect(content.hashtags).toEqual(['#meohay']);
  // Every part is filmed for exactly as long as it runs, and its line is said once.
  script.beats.forEach((beat, index) => {
    const shots = content.editSpec.shots.filter((shot) => shot.beat === index + 1);
    expect(shots).toHaveLength(beat.seconds > 5 ? 2 : 1);
    expect(shots.reduce((sum, shot) => sum + shot.seconds, 0)).toBe(beat.seconds);
    expect(shots.map((shot) => shot.voice).filter(Boolean)).toEqual([beat.line]);
  });
  const run = await database.jobRun.findFirstOrThrow({ where: { brandId: sample.brand.id, kind: 'script_write' } });
  expect(run.playbookVersion).toBe('free@1');
  // The three-beat template and its question were never read, so the run does not say so.
  expect(run.knowledgeRefs.map((ref) => ref.key).filter((key) => key.startsWith('story_video.'))).toEqual([]);
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id, type: 'charge' } })).toBe(1);

  // A rewrite is given the format, the parts and the frames it has.
  await sample.agent.post(`/api/v1/cards/${card.id}/act`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID()).send({ action: 'secondary', note: 'Mở đầu ngắn hơn' }).expect(200);
  const again = await until(() => calls.find((call) => call.task === 'script_write' && call.prompt.includes('<revision>')), 'lần sửa');
  expect(again.prompt).toContain(`Kiểu bài: ${script.format}`);
  expect(again.prompt).toContain(`${script.beats[1].section} (${script.beats[1].seconds} giây): ${script.beats[1].line}`);
  await cardFor(sample, 'asset_review');
});

test('typing @ offers posts, plans and what the brand has; a waiting post comes with the card /edit opens, and an item can be what a message is about', async () => {
  const input = trades[1].shop;
  const sample = await shop(input);
  writes(sample, input.name, () => trades[1].script);
  const url = `/api/v1/brands/${sample.brand.id}/chat`;
  const list = async () => (await sample.agent.get(`${url}/subjects`).expect(200)).body.data;
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'asset_review');
  const rows = await list();
  expect(rows.map((row) => row.type)).toEqual(['post', 'plan', 'item']);
  expect(rows[0]).toMatchObject({ label: input.topic, reviewCardId: card.id });
  const item = rows[2];
  expect(item).toMatchObject({ label: input.name, itemKind: 'product' });
  // With no model for the chat the message still keeps what it is about.
  await sample.agent.post(url).set('Origin', config.WEB_ORIGIN).send({ text: 'Cái này bán chạy lắm', clientId: randomUUID(), subject: { type: 'item', id: item.id } }).expect(200);
  const thread = (await sample.agent.get(url).expect(200)).body;
  expect(thread.messages.find((row) => row.text === 'Cái này bán chạy lắm').subject).toMatchObject({ type: 'item', id: item.id, label: input.name });
  // Something of another brand cannot be pointed at; nor is it listed once the card is answered.
  const other = await database.menuItem.create({ data: { brandId: (await database.brand.create({ data: { name: 'Bên khác', industry: 'fashion' } })).id, name: 'Đồ của bên khác' } });
  await sample.agent.post(url).set('Origin', config.WEB_ORIGIN).send({ text: 'Thử', clientId: randomUUID(), subject: { type: 'item', id: other.id } }).expect(400);
  await act(sample, card, 'primary').expect(200);
  expect((await list()).find((row) => row.reviewCardId)).toBeUndefined();
});

test('a format that needs something nobody has told asks for exactly that, then writes with the answer', async () => {
  const sample = await shop({ ...trades[0].shop, topic: 'Vì sao mình mở spa' });
  const asked = 'Điều gì khiến bạn quyết định mở spa?';
  const told = 'Ngày trước mình làm lễ tân khách sạn, tan ca hay sang phụ dì gội đầu cho khách rồi mê nghề lúc nào không hay.';
  const calls = writes(sample, trades[0].shop.name, (ask) => (ask.prompt.includes('lễ tân') ? {
    needs: '', format: 'story', formatName: '', beats: [part('Mở đầu', 4, 'Mình từng là lễ tân khách sạn.'), part('Chuyện nghề', 14, 'Tan ca mình sang phụ dì gội đầu cho khách, rồi mê nghề lúc nào không hay.')],
  } : { needs: asked, format: 'story', formatName: '', beats: [] }));
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  const card = await cardFor(sample, 'question');
  expect(card.payload).toMatchObject({ title: 'Cho đội biết thêm một điều', body: { question: asked, long: true } });
  await act(sample, card, 'primary', { answer: told }).expect(200);
  await cardFor(sample, 'asset_review');
  expect(calls.filter((call) => call.task === 'script_write')).toHaveLength(2);
  const content = await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(content.script).toMatchObject({ format: { kind: 'story' }, materialRefs: [expect.any(String)] });
});

const context = (overrides = {}) => ({
  plan: { ideaId: randomUUID(), topic: 'Rửa mặt sao cho đúng', keyMessage: 'Rửa nhẹ tay thì da đỡ khô.', personaName: 'Chị Linh', scheduledAt: '2026-01-05T01:30:00.000Z', channel: 'tiktok', type: 'video' },
  facts: { menuItemId: randomUUID(), kind: 'service', note: null, dish: 'Chăm sóc da mặt', priceVnd: null, address: null, branchId: null },
  material: null, script: null, knowledge: { template: null, question: null, bannedPhrases: ['tốt nhất'], refs: [] }, ...overrides,
});
const scriptOf = (base, beats, format = { kind: 'howto' }) => ({
  keyMessage: base.plan.keyMessage, personaName: base.plan.personaName, materialRefs: [], facts: base.facts, format, beats,
});

test('free scripts are held to what may be said and to sensible lengths, not to a frame', () => {
  const base = context();
  const opening = part('Mở đầu', 4, 'Da căng rít sau khi rửa mặt?');
  const check = (beats, format) => checkVideoOutput('script_write', scriptOf(base, beats, format), base, 'mcp');
  expect(check([opening, part('Cách làm', 10, 'Có 3 bước, bạn làm theo nhé. Bước 1 là làm ướt mặt.')])).toMatchObject({ status: 'passed' });
  for (const [beats, rule] of [
    [[opening, part('Kết', 3, 'Vậy thôi.')], 'hard_rule'],
    [[opening, part('Dài', 90, 'Từ từ nhé.')], 'hard_rule'],
    [[part('Mở đầu', 8, 'Chào bạn.'), part('Kết', 8, 'Vậy thôi.')], 'hard_rule'],
    [[opening, part('Nhanh', 8, 'nói rất nhanh '.repeat(40))], 'hard_rule'],
    [[opening, part('Giá', 10, 'Chỉ 199.000 đồng một lần.')], 'hard_rule'],
    [[opening, part('Tốt nhất', 10, 'Làm ướt mặt trước.')], 'hard_rule'],
    [[opening, part('Số liệu', 10, 'Đã có 500 khách làm theo.')], 'fact_match'],
    [[opening, part('Số liệu', 10, 'Da đẹp lên sau 3 ngày.')], 'fact_match'],
    [[opening], 'schema'],
  ]) expect(check(beats)).toMatchObject({ status: 'failed', rule });
  // A story nobody told is asked for, never made up.
  expect(check([opening, part('Chuyện', 10, 'Hồi đó mình hay chà mạnh.')], { kind: 'story' })).toMatchObject({ status: 'needs_input' });
  const question = (text) => checkVideoOutput('script_write', { insufficient_material: { missing: ['story'], reason: 'Thiếu.', question: text } }, base, 'mcp');
  expect(question('Bạn học nghề ở đâu?')).toMatchObject({ status: 'needs_input', question: 'Bạn học nghề ở đâu?' });
  expect(question('Có phải giá 199.000 đồng không?').question).toBeUndefined();
});

test('a caption need not name the service or product; prices, addresses, numbers and banned phrases are still stopped', () => {
  const caption = (base, text, writer = 'mcp') => checkVideoOutput('caption_write', { caption: text, hashtags: ['#meohay'] }, base, writer);
  const spa = context();
  const shirt = context({ facts: { ...spa.facts, kind: 'product', dish: 'Áo sơ mi', priceVnd: 450000 } });
  for (const writer of ['mcp', 'model']) {
    expect(caption(spa, 'Rửa mặt xong mà da căng rít thì thử nhẹ tay lại nhé.', writer)).toMatchObject({ status: 'passed' });
    expect(caption(shirt, 'Trời nóng bạn chọn linen hay cotton?', writer)).toMatchObject({ status: 'passed' });
  }
  for (const [text, rule] of [['Linen hay cotton, chỉ 199.000 đồng.', 'hard_rule'], ['Ghé 99 đường Lê Lợi thử linen nhé.', 'hard_rule'], ['Gọi 0905123456 để hỏi thêm.', 'hard_rule'],
    ['Đã có 500 người chọn linen.', 'fact_match'], ['Linen tốt nhất cho mùa nóng.', 'hard_rule']]) expect(caption(shirt, text)).toMatchObject({ status: 'failed', rule });
  // The template still says its own words exactly.
  expect(caption(shirt, 'Trời nóng bạn chọn linen hay cotton?', 'template')).toMatchObject({ status: 'failed', rule: 'fact_match' });
  // Nor do the script and the brief have to name it.
  const script = scriptOf(shirt, [part('Mở đầu', 4, 'Trời nóng mặc gì?'), part('So sánh', 10, 'Linen thoáng, cotton ít nhăn.')], { kind: 'comparison' });
  expect(checkVideoOutput('script_write', script, shirt, 'mcp')).toMatchObject({ status: 'passed' });
  const brief = briefOf(shirt, script, [{ description: 'Cận cảnh vải.', onScreen: 'Mặc gì?' }, { description: 'Đặt hai tấm vải cạnh nhau.', onScreen: 'Linen hay cotton' }], { needs: ['Hai tấm vải'] });
  expect(checkVideoOutput('edit_spec_write', brief, { ...shirt, script }, 'mcp')).toMatchObject({ status: 'passed' });
});

test('a brief must film every part in order; the code makes the shots of a part add up', () => {
  const base = context();
  const script = scriptOf(base, [part('Mở đầu', 4, 'Da căng rít?'), part('Bước 1', 7, 'Làm ướt mặt.'), part('Bước 2', 5, 'Xoa nhẹ.')]);
  const shot = (beat, seconds) => ({ beat, seconds, description: 'Cận cảnh tay.' });
  const brief = briefOf(base, script, [shot(1, 4), shot(2, 9), shot(2, 1), shot(2, 1), shot(3, 5)]);
  expect(brief.shots.map((row) => row.seconds)).toEqual([4, 4, 2, 1, 5]);
  // Lengths that already add up are kept as given.
  expect(briefOf(base, script, [shot(1, 4), shot(2, 5), shot(2, 1), shot(2, 1), shot(3, 5)]).shots.map((row) => row.seconds)).toEqual([4, 5, 1, 1, 5]);
  expect(brief.format.seconds).toBe(16);
  const check = (output) => checkVideoOutput('edit_spec_write', output, { ...base, script }, 'mcp');
  expect(check(brief)).toMatchObject({ status: 'passed' });
  expect(check({ ...brief, shots: brief.shots.slice(0, 4) })).toMatchObject({ status: 'failed', rule: 'hard_rule' });
  for (const wrong of [[shot(1, 4), shot(3, 5)], [shot(2, 4), shot(1, 4), shot(3, 5)], [shot(1, 4), shot(2, 4)], Array.from({ length: 5 }, () => shot(1, 1)).concat(shot(2, 7), shot(3, 5))]) {
    expect(briefOf(base, script, wrong)).toBeNull();
  }
  // With no model for the brief, the template films a free script too, one shot for each part.
  const plain = new VideoGenerator().generate('edit_spec_write', { ...base, script });
  expect(checkVideoOutput('edit_spec_write', plain, { ...base, script }, 'template')).toMatchObject({ status: 'passed' });
  expect(plain.shots).toHaveLength(3);
});

test('a trade with no template of its own still gets a post from the open one; posts written before still read', () => {
  const base = context({ material: { id: randomUUID(), text: 'Ngày đầu mình run tới mức làm đổ cả chậu nước.' } });
  const script = new VideoGenerator().generate('script_write', base);
  expect(checkVideoOutput('script_write', script, base, 'template')).toMatchObject({ status: 'passed' });
  expect(videoScriptSchema.safeParse(script).success).toBe(true);
  expect(script.format).toBeUndefined();
});

test('each task is given the few principles that suit it, narrower ones first, and none is fine', () => {
  const item = (key, group, text, level = 'system', extra = {}) => ({ text, group, ref: { id: key, key, version: 1, level, title: key }, forChannel: false, forStream: false, ...extra });
  const store = [
    item('a.strategy', 'strategy', 'Mục tiêu trước, ý tưởng sau.'), item('b.script', 'script', 'Mỗi câu một ý.'), item('c.mind', 'mindset', 'Hook phải nói tới người xem.'),
    item('d.mind', 'mindset', 'Kiên nhẫn.'), item('e.brand', 'script', 'Nói chậm.', 'brand'), item('f.back', 'feedback', 'Quay thiếu bối cảnh thì khó dựng.'),
  ];
  const keys = (task) => principlesFor(task, store).map((row) => row.ref.key);
  expect(keys('script')).toEqual(['e.brand', 'b.script', 'c.mind']);
  expect(keys('shoot')).toEqual(['f.back']);
  expect(keys('idea')).toEqual(['a.strategy']);
  expect(principlesFor('script', Array.from({ length: 30 }, (_, index) => item(`p${index}`, 'script', 'Một ý.')))).toHaveLength(8);
  expect(principlesFor('strategy', [])).toEqual([]);
  expect(closestFew([item('a', 'script', 'x'), item('b', 'script', 'y', 'industry')], 1).map((row) => row.ref.key)).toEqual(['b']);
});

test('the prompts carry the rules and suggestions they were given, and none of them is needed', () => {
  const ref = (key) => ({ id: randomUUID(), key, version: 2, level: 'system', title: key });
  const bare = context();
  expect(scriptPrompt(bare).reads).toEqual(['rules', 'knowledge:script', 'brand_profile', 'post']);
  const writing = { principles: [{ text: 'NGUYEN_TAC', ref: ref('p') }], concepts: [], exemplars: [], formulas: [{ text: 'CONG_THUC', ref: ref('f') }], caption: [{ text: 'CHO_CAPTION', ref: ref('c') }], shoot: [] };
  const full = { ...bare, knowledge: { ...bare.knowledge, ruleTexts: ['LUAT_DOI'], writing }, script: scriptOf(bare, [part('Mở đầu', 4, 'A.'), part('Kết', 8, 'B.')]) };
  const prompt = scriptPrompt(full);
  expect(prompt.reads).toEqual(expect.arrayContaining(['knowledge:formulas', 'knowledge:principles']));
  for (const text of ['LUAT_DOI', 'NGUYEN_TAC', 'CONG_THUC']) expect(prompt.system).toContain(text);
  expect(captionPrompt(full).system).toContain('CHO_CAPTION');
  expect(captionPrompt(full).system).not.toContain('NGUYEN_TAC');
});

test('an outside app reads the confirmed lessons in the brief of every writing step, and they are recorded as read', async () => {
  const lesson = { text: 'Caption ngắn, một ý.', ref: { id: randomUUID(), key: 'brand.lesson', version: 1, level: 'brand', title: 'Caption ngắn' } };
  const bare = context();
  const script = scriptOf(bare, [part('Mở đầu', 4, 'Da căng rít sau khi rửa?'), part('Kết', 8, 'Thử nhẹ tay lại nhé.')]);
  const taught = { ...bare, knowledge: { ...bare.knowledge, lessons: [lesson] }, script };
  // Snapshots from before lessons were kept have none.
  const { lessons: _none, ...oldKnowledge } = bare.knowledge;
  const answers = {
    script_write: { needs: '', format: 'howto', formatName: '', beats: script.beats }, caption_write: { caption: 'Rửa mặt nhẹ tay.', hashtags: ['#chamda'] },
    edit_spec_write: { shots: [1, 2].map((beat) => ({ beat, seconds: script.beats[beat - 1].seconds, description: 'Cận cảnh bồn rửa.', camera: 'Cận cảnh', onScreen: 'Nhẹ tay' })), music: 'Nhạc nhẹ', extras: [], needs: [] },
  };
  const writer = app.get(VideoWriter, { strict: false });
  for (const [step, answer] of Object.entries(answers)) {
    const brief = writer.brief(step, taught);
    expect(brief.reads).toContain('brand_lessons');
    expect(brief.prompt).toContain(lesson.text);
    const written = await writer.fromApp(null, step, taught, answer);
    expect(written.writer).toBe('mcp');
    expect(written.refs.filter((ref) => ref.key === 'brand.lesson')).toEqual([lesson.ref]);
    expect(writer.brief(step, { ...taught, knowledge: oldKnowledge }).reads).not.toContain('brand_lessons');
    expect((await writer.fromApp(null, step, { ...taught, knowledge: oldKnowledge }, answer)).refs.some((ref) => ref.key === 'brand.lesson')).toBe(false);
  }
});

test('questions that speak of a restaurant are reworded once on every database, and on import', async () => {
  const key = 'cos.04.realtime.questions';
  const old = { questions: [{ id: 'what', text: 'Chuyện gì đang diễn ra?' }, { id: 'before', text: 'Quán đã từng gặp chuyện này chưa?' }] };
  const reworded = neutralWording({ level: 'system', key, payload: old });
  expect(reworded.questions).toEqual([old.questions[0], { id: 'before', text: 'Bạn đã từng gặp chuyện này chưa?' }]);
  expect(neutralWording({ level: 'system', key, payload: reworded })).toBe(reworded);
  expect(neutralWording({ level: 'industry', key, payload: old })).toBe(old);

  // The test database has no such item; whatever is made here goes away again.
  expect(await database.knowledgeItem.count({ where: { scope: 'system', key } })).toBe(0);
  try {
    await database.knowledgeItem.create({ data: { scope: 'system', level: 'system', kind: 'question_set', key, version: 1, title: 'Câu hỏi thử', payload: old, status: 'published', publishedAt: new Date() } });
    const loader = new NeutralWording(database);
    await loader.onModuleInit();
    await loader.onModuleInit();
    const rows = await database.knowledgeItem.findMany({ where: { scope: 'system', key }, orderBy: { version: 'asc' } });
    expect(rows.map((row) => [row.version, row.status])).toEqual([[1, 'archived'], [2, 'published']]);
    expect(rows[1].payload).toEqual(reworded);
    // Staff put a trade's word back: it stays theirs.
    await database.knowledgeItem.update({ where: { id: rows[1].id }, data: { payload: old } });
    await loader.onModuleInit();
    expect(await database.knowledgeItem.count({ where: { scope: 'system', key } })).toBe(2);
  } finally {
    await database.knowledgeItem.deleteMany({ where: { scope: 'system', key } });
  }
});

test('knowledge resolves for a trade nobody has written for', async () => {
  const brand = await database.brand.create({ data: { name: 'Thử ngành lạ', industry: `nganh-${randomUUID().slice(0, 6)}` } });
  brands.push(brand.id);
  const knowledge = await app.get(KnowledgeService).resolveFor(database, brand.id, videoStream);
  expect(knowledge.template).toBeNull();
  expect(knowledge.ruleTexts).toEqual(expect.any(Array));
  expect(knowledge.guidance).toMatchObject({ idea: expect.any(Array), strategy: expect.any(Array) });
});

test('the start of the brand address may be said on its own; another address is still stopped', () => {
  const plain = context();
  const base = context({ facts: { ...plain.facts, address: '12 Võ Văn Ngân, Linh Chiểu, Thủ Đức' } });
  const caption = (text) => checkVideoOutput('caption_write', { caption: text, hashtags: ['#meohay'] }, base, 'mcp');
  for (const text of ['Địa chỉ 12 Võ Văn Ngân, Linh Chiểu, Thủ Đức nha.', 'Địa chỉ 12 Võ Văn Ngân, Linh Chiểu. Ghé nhé.', 'Ghé số nhà 12 Võ Văn Ngân.']) {
    expect(caption(text)).toMatchObject({ status: 'passed' });
  }
  for (const text of ['Địa chỉ 14 Võ Văn Ngân nha.', 'Địa chỉ 112 Võ Văn Ngân nha.']) expect(caption(text)).toMatchObject({ status: 'failed' });
});

test('numbers in the brand, teller and item names are no claim; a blank on-screen line never falls back to the teller', () => {
  const plain = context();
  const teller = 'Anh Phú, chủ T1 Tiệm Vải Mộc';
  const base = context({
    brandName: 'T1 Tiệm Vải Mộc', plan: { ...plain.plan, personaName: teller },
    facts: { ...plain.facts, kind: 'product', dish: 'Váy 2 lớp' },
  });
  const script = scriptOf(base, [part('Mở đầu', 4, 'Ở T1 có gì?'), part('Giới thiệu', 10, 'Váy 2 lớp nhà Tiệm Vải Mộc.'), part('Kết', 4, 'Ghé xem nhé.')]);
  expect(checkVideoOutput('script_write', script, base, 'mcp')).toMatchObject({ status: 'passed' });
  const shots = [1, 2, 3].map((beat) => ({ beat, seconds: script.beats[beat - 1].seconds, description: 'Cận cảnh vải.' }));
  const brief = briefOf(base, script, shots);
  expect(brief.shots.map((shot) => shot.onScreen)).toEqual(['Váy 2 lớp', 'Váy 2 lớp', 'Váy 2 lớp']);
  const check = (output, use = base) => checkVideoOutput('edit_spec_write', output, { ...use, script }, 'mcp');
  expect(check(brief)).toMatchObject({ status: 'passed' });
  const written = (onScreen) => ({ ...brief, shots: brief.shots.map((shot) => ({ ...shot, onScreen })) });
  expect(check(written(teller))).toMatchObject({ status: 'passed' });
  expect(check(written('Giảm 50%'))).toMatchObject({ status: 'failed', rule: 'fact_match' });
  // On a personal channel the teller is just the person, so the brand's name has to count by itself.
  const personal = { ...base, brandName: 'Spa 24h', plan: { ...base.plan, personaName: 'Chị Linh' } };
  const caption = (text) => checkVideoOutput('caption_write', { caption: text, hashtags: ['#meohay'] }, { ...personal, script }, 'mcp');
  expect(caption('Một góc nhỏ ở Spa 24h.')).toMatchObject({ status: 'passed' });
  expect(caption('Đã có 500 khách.')).toMatchObject({ status: 'failed', rule: 'fact_match' });
  // The template's own brief still shows the teller where the template says so.
  const template = new VideoGenerator().generate('edit_spec_write', { ...base, script });
  expect(template.shots.map((shot) => shot.onScreen)).toContain(teller);
  expect(checkVideoOutput('edit_spec_write', template, { ...base, script }, 'template')).toMatchObject({ status: 'passed' });
});

test('the pipeline reads the brand name, so a caption may name a brand with a number in it', async () => {
  const input = { ...trades[2].shop, name: 'Góc học 24h' };
  const sample = await shop(input);
  writes(sample, input.name, () => trades[2].script);
  await act(sample, await cardFor(sample, 'plan_review'), 'primary').expect(200);
  await cardFor(sample, 'asset_review');
  const content = await database.content.findFirstOrThrow({ where: { brandId: sample.brand.id } });
  expect(content.caption).toContain('24h');
});
