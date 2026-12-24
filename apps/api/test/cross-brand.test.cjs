require('reflect-metadata');

const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');
const request = require('supertest');

/**
 * Nobody writes to a brand they are not a member of. Every request here is one its own owner can send: the last test sends the
 * same ones as the owner, so a refusal comes from the access check and not from a malformed body.
 */
jest.setTimeout(60_000);

let app;
let config;
let database;
let brandTables;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CONFIG).useValue({
    ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: true,
    ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, GOOGLE_GENERATIVE_AI_API_KEY: undefined, APIFY_TOKEN: undefined,
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  setup(app);
  await app.init();
  database = app.get(Database);
  brandTables = await database.$queryRaw`SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'brand_id' ORDER BY 1`;
});
afterAll(async () => {
  if (database) await database.$executeRaw`DELETE FROM pgboss.job WHERE name LIKE 'assistant.%' AND state = 'created'`;
  await app?.close();
});

async function signIn(role) {
  const email = `${randomUUID()}@cross-brand.test`;
  const user = await database.user.create({ data: { name: 'Người dùng', email, role } });
  const agent = request.agent(app.getHttpAdapter().getInstance());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return { user, agent };
}

/** An owner whose brand has one of everything the requests below name. */
async function shop() {
  const owner = await signIn('brand_owner');
  const soon = new Date(Date.now() + 5 * 86_400_000);
  const brand = await database.brand.create({ data: {
    name: 'Tiệm hoa Mây', industry: 'fnb', legalName: 'Công ty Mây', taxCode: '0312345678', members: { create: { userId: owner.user.id, role: 'brand_owner' } },
  } });
  const brandId = brand.id;
  const [dish, hidden] = await Promise.all([null, new Date()].map((archivedAt, at) => database.menuItem.create({ data: { brandId, name: `Bó hoa ${at}`, priceVnd: 90_000, archivedAt } })));
  const [branch, closed] = await Promise.all([null, new Date()].map((archivedAt, at) => database.branch.create({ data: { brandId, name: `Cửa hàng ${at}`, address: `${at + 1} Lê Lợi`, areaCode: 'hcm', archivedAt } })));
  const story = await database.brandMaterial.create({ data: { brandId, key: `story.${randomUUID()}`, text: 'Chị chủ học bó hoa từ bà ngoại, năm mười hai tuổi.', confirmedById: owner.user.id } });
  const lesson = await database.brandLesson.create({ data: { brandId, text: 'Mở đầu bằng cảnh bó hoa', basedOnPosts: 5, expiresAt: soon } });
  const bank = await database.ideaBankItem.create({ data: { brandId, menuItemId: dish.id, topic: 'Chọn hoa theo mùa', keyMessage: 'Hoa đúng mùa tươi lâu hơn hẳn.' } });
  const section = await database.brandStrategySection.create({ data: { brandId, section: 'goal', body: 'Có thêm khách đặt hoa cưới.' } });
  const research = await database.brandResearch.create({ data: { brandId, kind: 'audience', question: 'Khách cần gì', status: 'confirmed', requestedById: owner.user.id } });
  const plan = await database.plan.create({ data: { brandId, weekStart: new Date('2026-12-21T00:00:00Z'), status: 'approved' } });
  const post = async (status, topic) => {
    const item = await database.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: soon, status: 'approved' } });
    const content = await database.content.create({ data: { brandId, planItemId: item.id, status, caption: 'Bản hai', revisionCount: 1 } });
    await database.contentVersion.create({ data: { brandId, contentId: content.id, version: 1, state: 'ready', caption: 'Bản một', finishedAt: new Date() } });
    const current = await database.contentVersion.create({ data: { brandId, contentId: content.id, version: 2, state: 'ready', caption: 'Bản hai', finishedAt: new Date() } });
    await database.content.update({ where: { id: content.id }, data: { currentVersionId: current.id } });
    return { item, content };
  };
  const [review, approved] = [await post('review', 'Bài chờ duyệt'), await post('approved', 'Bài đã duyệt')];
  const card = await database.actionCard.create({ data: { brandId, kind: 'question', expiresAt: soon, payload: { title: 'Hỏi thêm', body: { field: 'usp.usp', question: 'Khách chọn bạn vì sao?', options: [] } } } });
  await database.actionCard.create({ data: { brandId, kind: 'asset_review', expiresAt: soon, payload: { title: 'Duyệt', body: { contentId: review.content.id, caption: 'Bản hai', checks: [], revisionsLeft: 1 } } } });
  const staff = await database.user.create({ data: { name: 'Nhân viên', email: `${randomUUID()}@cross-brand.test`, role: 'brand_member' } });
  const member = await database.brandMember.create({ data: { brandId, userId: staff.id, role: 'brand_member' } });
  const token = await database.mcpToken.create({ data: { brandId, userId: owner.user.id, name: 'Máy tính', scope: 'brand', tokenHash: randomUUID(), prefix: 'mcp_test' } });
  const files = {};
  for (const purpose of ['chat', 'brand_verification']) {
    files[purpose] = await database.file.create({ data: { ownerId: owner.user.id, purpose, size: 10, mime: 'image/png', storageKey: randomUUID(), status: 'ready' } });
  }
  const proposal = await database.brandAnswer.create({ data: { brandId, field: 'usp.praise', text: 'Hoa tươi lâu', source: 'chat', status: 'proposed' } });
  return { ...owner, proposal, brand, brandId, dish, hidden, branch, closed, story, lesson, bank, section, research, review, approved, card, member, token, files };
}

const dish = { name: 'Bó hoa mới', kind: 'product', priceVnd: 120_000 };
const address = { name: 'Cửa hàng mới', address: '9 Nguyễn Huệ', areaCode: 'hcm' };
const story = { text: 'Một hôm mưa to, khách vẫn chờ để lấy bó hoa cưới.' };
const idea = { topic: 'Bó hoa cho ngày mưa', keyMessage: 'Hoa vẫn tới tay khách đúng giờ, kể cả ngày mưa.' };
const move = { day: '2027-01-05', time: '09:30' };

/** [method, path, body]. `at` is the brand in the address, `of` the brand whose things are named. */
const profileWrites = [
  ['put', () => 'profile', () => ({ name: 'Tên mới', channelType: 'business', industry: 'fnb', subIndustry: null, version: 0 })],
  ['post', () => 'profile/dishes', () => dish],
  ['post', () => 'profile/main-item', () => dish],
  ['post', () => 'profile/links', () => ({ links: ['https://example.com/'] })],
  ['post', () => 'profile/addresses', () => address],
  ['put', () => 'profile/answers/usp.usp', () => ({ text: 'Bó hoa theo câu chuyện', seenId: null })],
  ['put', () => 'profile/voice', () => ({ payload: { selfPronoun: 'mình', audiencePronoun: 'bạn', greeting: 'Chào bạn' }, version: 0 })],
  ['post', () => 'profile/stories', () => story],
  ['put', () => 'auto-approve', () => ({ enabled: true })],
  ['put', () => 'auto-plan', () => ({ enabled: true })],
  ['post', () => 'ideas/auto', () => ({})],
  ['post', () => 'week-drafts', () => ({ count: 2 })],
  ['post', () => 'strategy/draft', () => ({})],
  ['post', () => 'research', () => ({ kinds: ['audience'] })],
  ['post', () => 'chat', () => ({ text: 'Chào đội' })],
  ['post', () => 'chat/next-question', () => ({})],
];
const itemWrites = [
  ['put', (of) => `profile/dishes/${of.dish.id}`, () => dish],
  ['delete', (of) => `profile/dishes/${of.dish.id}`],
  ['post', (of) => `profile/dishes/${of.hidden.id}/restore`, () => ({})],
  ['put', (of) => `profile/addresses/${of.branch.id}`, () => address],
  ['delete', (of) => `profile/addresses/${of.branch.id}`],
  ['post', (of) => `profile/addresses/${of.closed.id}/restore`, () => ({})],
  ['put', (of) => `profile/stories/${of.story.id}`, () => story],
  ['delete', (of) => `profile/stories/${of.story.id}`],
  ['post', (of) => `profile/proposals/${of.proposal.id}/confirm`, () => ({})],
  ['post', (of) => `profile/proposals/${of.proposal.id}/reject`, () => ({})],
  ['post', (of) => `idea-bank/${of.bank.id}`, () => ({ status: 'dropped' })],
  ['post', () => 'strategy/confirm', (of) => ({ ids: [of.section.id] })],
  ['post', () => 'ideas', (of) => ({ ...idea, menuItemId: of.dish.id })],
  ['post', () => 'ideas', (of, at) => ({ ...idea, menuItemId: at.dish.id, branchId: of.branch.id })],
  ['post', (of) => `contents/${of.review.content.id}/use-version`, () => ({ version: 1 })],
  ['post', (of) => `contents/${of.approved.content.id}/publish-pack`, () => ({})],
  ['post', (of) => `posts/${of.approved.item.id}/move`, () => move],
  ['post', (of) => `posts/${of.approved.item.id}/cancel`, () => ({ delivered: true })],
];
/** Addressed by the thing alone; the server has to find out whose it is. */
const looseWrites = [
  ['post', (of) => `/lessons/${of.lesson.id}/confirm`, () => ({})],
  ['delete', (of) => `/lessons/${of.lesson.id}`],
  ['delete', (of) => `/research/${of.research.id}`],
  ['post', (of) => `/cards/${of.card.id}/act`, () => ({ action: 'primary', data: { answer: 'Vì hoa tươi lâu' } })],
];
/** On the brand chosen in the app, sent in a header. */
const chosenBrandWrites = [
  ['put', () => '/brand/profile', () => ({ name: 'Tên mới', industry: 'fnb', version: 0 })],
  ['post', () => '/brand/branches', () => address],
  ['patch', (of) => `/brand/branches/${of.branch.id}`, () => address],
  ['delete', (of) => `/brand/branches/${of.closed.id}`],
  ['post', () => '/brand/members', () => ({ email: `${randomUUID()}@cross-brand.test` })],
  ['delete', (of) => `/brand/members/${of.member.id}`],
  ['post', () => '/brand/mcp-connections', () => ({ name: 'Máy của mình' })],
  ['post', (of) => `/brand/mcp-connections/${of.token.id}/revoke`, () => ({})],
  ['post', () => '/brand/verification', (of) => ({ version: 0, fileIds: [of.files.brand_verification.id] })],
];

const send = (agent, method, path, body, brandId) => {
  const call = agent[method](`/api/v1${path}`).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', randomUUID());
  if (brandId) call.set('X-Brand-Id', brandId);
  return body === undefined ? call : call.send(body);
};
const name = ([method, path], sample) => `${method} ${path(sample)}`;

/** A fingerprint of the brand and of every row that carries its id. */
async function snapshot({ brandId }) {
  const seen = { brand: await database.brand.findUnique({ where: { id: brandId } }) };
  for (const table of brandTables) {
    const [row] = await database.$queryRawUnsafe(`SELECT count(*)::int AS rows, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS hash FROM "${table.name}" t WHERE brand_id = $1::uuid`, brandId);
    seen[table.name] = row;
  }
  return seen;
}

let victim;
let stranger;
beforeAll(async () => { [victim, stranger] = [await shop(), await shop()]; });

test('chủ thương hiệu khác không ghi được gì, dù chọn thương hiệu nào trong header', async () => {
  const before = await snapshot(victim);
  for (const header of [undefined, stranger.brandId, victim.brandId]) {
    for (const write of [...profileWrites, ...itemWrites]) {
      const response = await send(stranger.agent, write[0], `/brands/${victim.brandId}/${write[1](victim)}`, write[2]?.(victim, victim), header);
      expect([name(write, victim), response.status]).toEqual([name(write, victim), 404]);
    }
    for (const write of looseWrites) {
      const response = await send(stranger.agent, write[0], write[1](victim), write[2]?.(victim), header);
      expect([name(write, victim), response.status]).toEqual([name(write, victim), 404]);
    }
  }
  for (const write of chosenBrandWrites) {
    const response = await send(stranger.agent, write[0], write[1](victim), write[2]?.(victim), victim.brandId);
    expect([name(write, victim), response.status]).toEqual([name(write, victim), 404]);
  }
  expect(await snapshot(victim)).toEqual(before);
});

test('đứng ở thương hiệu của mình mà gọi tên món, bài, tệp của thương hiệu khác cũng không được', async () => {
  const [before, own] = [await snapshot(victim), await snapshot(stranger)];
  for (const write of itemWrites) {
    const response = await send(stranger.agent, write[0], `/brands/${stranger.brandId}/${write[1](victim)}`, write[2]?.(victim, stranger));
    expect([name(write, victim), response.status, [404, 409, 422].includes(response.status)]).toEqual([name(write, victim), response.status, true]);
  }
  for (const write of chosenBrandWrites.filter(([, path]) => path(victim) !== path(stranger) || path(victim) === '/brand/verification')) {
    const response = await send(stranger.agent, write[0], write[1](victim), write[2]?.(victim), stranger.brandId);
    expect([name(write, victim), response.status]).toEqual([name(write, victim), 404]);
  }
  expect(await snapshot(stranger)).toEqual(own);
  const attached = await send(stranger.agent, 'post', `/brands/${stranger.brandId}/chat`, { text: 'Đọc giúp mình', attachments: [{ fileId: victim.files.chat.id, name: 'anh.png' }] });
  expect(attached.status).toBe(404);
  await send(stranger.agent, 'post', `/files/${victim.files.chat.id}/complete`, {}).expect(404);
  await send(stranger.agent, 'post', `/brands/${stranger.brandId}/chat`, { text: 'Bài này sao rồi', subject: { type: 'post', id: victim.review.content.id } }).expect(400);
  const notice = await database.notification.create({ data: { userId: victim.user.id, type: 'plan_ready', payload: {}, dedupeKey: randomUUID() } });
  await send(stranger.agent, 'post', `/notifications/${notice.id}/read`, {});
  expect((await database.notification.findUnique({ where: { id: notice.id } })).readAt).toBeNull();
  expect(await snapshot(victim)).toEqual(before);
});

test('nhân viên nội bộ xem được nhưng không ghi thay khách', async () => {
  const before = await snapshot(victim);
  for (const role of ['admin', 'ops']) {
    const staff = await signIn(role);
    for (const write of [...profileWrites, ...itemWrites]) {
      const response = await send(staff.agent, write[0], `/brands/${victim.brandId}/${write[1](victim)}`, write[2]?.(victim, victim));
      expect([role, name(write, victim), response.status]).toEqual([role, name(write, victim), 403]);
    }
    for (const write of looseWrites) {
      const response = await send(staff.agent, write[0], write[1](victim), write[2]?.(victim));
      expect([role, name(write, victim), [403, 404].includes(response.status)]).toEqual([role, name(write, victim), true]);
    }
  }
  expect(await snapshot(victim)).toEqual(before);
});

test('người vừa bị xoá khỏi thương hiệu mất quyền ngay ở phiên đang mở', async () => {
  const sample = await shop();
  const { user, agent } = await signIn('brand_member');
  const membership = await database.brandMember.create({ data: { brandId: sample.brandId, userId: user.id, role: 'brand_member' } });
  await send(agent, 'post', `/brands/${sample.brandId}/profile/dishes`, dish).expect(201);
  await send(sample.agent, 'delete', `/brand/members/${membership.id}`).expect(200);
  await send(agent, 'post', `/brands/${sample.brandId}/profile/dishes`, { ...dish, name: 'Bó khác' }).expect(404);
});

test('đối chứng: chính chủ gửi đúng các yêu cầu đó thì được nhận', async () => {
  const refused = [];
  const check = async (write, path, header) => {
    // A fresh brand each time, so one request cannot spoil the next.
    const sample = await shop();
    const response = await send(sample.agent, write[0], path(sample), write[2]?.(sample, sample), header ? sample.brandId : undefined);
    if (response.status >= 300) refused.push([name(write, sample).replace(/[0-9a-f-]{36}/g, ':id'), response.status, response.body?.error?.code]);
  };
  for (const write of [...profileWrites, ...itemWrites]) await check(write, (sample) => `/brands/${sample.brandId}/${write[1](sample)}`);
  for (const write of looseWrites) await check(write, write[1]);
  for (const write of chosenBrandWrites) await check(write, write[1], true);
  // These two need a model, which the tests do not have. The outsider was refused before getting that far.
  expect(refused).toEqual([['post strategy/draft', 422, 'STRATEGY_UNAVAILABLE'], ['post research', 422, 'RESEARCH_OFF']]);
});
