require('reflect-metadata');

const { createHash, randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { setup } = require('../dist/setup');

jest.setTimeout(30_000);

let app;
let config;
let database;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false, FEATURE_MCP: true })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
});
afterAll(async () => { await app?.close(); });

const http = () => app.getHttpAdapter().getInstance();

async function signIn(email) {
  const agent = request.agent(http());
  await agent.post('/api/v1/auth/otp/request').set('Origin', config.WEB_ORIGIN).send({ identifier: email }).expect(200);
  await agent.post('/api/v1/auth/otp/verify').set('Origin', config.WEB_ORIGIN).send({ identifier: email, code: config.DEV_OTP_CODE }).expect(200);
  return agent;
}

async function shop(name) {
  const email = `${randomUUID()}@mcp-brand.test`;
  const owner = await database.user.create({ data: { name: `Chủ ${name}`, email, role: 'brand_owner' } });
  const brand = await database.brand.create({ data: { name, industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
  const plan = await database.plan.create({ data: { brandId: brand.id, weekStart: new Date('2027-01-04') } });
  return { name, email, owner, brand, agent: await signIn(email), plan };
}

const script = (line) => ({
  keyMessage: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.', personaName: 'Chị Lan', materialRefs: [randomUUID()],
  facts: { menuItemId: randomUUID(), kind: 'dish', dish: 'Bánh cuốn', note: null, priceVnd: 35000, branchId: null, address: null },
  beats: [{ section: 'hook', seconds: 8, line: `Mở đầu ${line}` }, { section: 'story', seconds: 14, line: `Chuyện ${line}` }, { section: 'visit', seconds: 8, line: `Ghé quán ${line}` }],
});
const brief = { shots: [1, 2, 3].map((n) => ({ description: `Cảnh ${n}`, onScreen: 'Bánh cuốn', seconds: n === 2 ? 14 : 8 })) };

async function post(sample, status, topic) {
  const item = await database.planItem.create({ data: { brandId: sample.brand.id, planId: sample.plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: new Date('2027-01-05T03:00:00Z'), status: 'approved' } });
  return database.content.create({
    data: { brandId: sample.brand.id, planItemId: item.id, status, caption: `Caption ${topic}`, hashtags: ['#banhcuon'], script: script(topic), editSpec: brief, checks: ['Đúng giá'] },
  });
}

const connect = async (sample, name = 'Máy của mình') => {
  const made = await sample.agent.post('/api/v1/brand/mcp-connections').set('Origin', config.WEB_ORIGIN).send({ name }).expect(201);
  return made.body;
};
const rpc = (token, method, params = {}) => request(http()).post('/api/v1/mcp')
  .set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json').set('Authorization', `Bearer ${token}`)
  .send({ jsonrpc: '2.0', id: 1, method, params });
const call = async (token, name, args = {}) => {
  const response = await rpc(token, 'tools/call', { name, arguments: args });
  const result = response.body.result;
  return { status: response.status, error: response.body.error, isError: result?.isError ?? false, text: result?.content?.[0]?.text ?? '', data: result && !result.isError ? JSON.parse(result.content[0].text) : null };
};

test('a connection reads the posts delivered to its own brand, as the owner sees them, and nothing else', async () => {
  const mine = await shop('Bánh cuốn Lan');
  const other = await shop('Phở Hùng');
  const review = await post(mine, 'review', 'Tráng bánh');
  const posted = await post(mine, 'posted', 'Bánh đã đăng');
  const making = await post(mine, 'drafting', 'Đang làm');
  const theirs = await post(other, 'review', 'Phở bò');
  const { token } = await connect(mine);

  const tools = await rpc(token, 'tools/list');
  expect(tools.body.result.tools.map((tool) => tool.name).sort()).toEqual(['danh_sach_bai', 'xem_bai']);

  const list = await call(token, 'danh_sach_bai');
  expect(list.data.map((row) => row.ma_bai).sort()).toEqual([review.id, posted.id].sort());
  expect(list.data.find((row) => row.ma_bai === review.id)).toMatchObject({ chu_de: 'Tráng bánh', kenh: 'TikTok', trang_thai: 'cho_duyet' });
  expect((await call(token, 'danh_sach_bai', { trang_thai: 'da_dang' })).data.map((row) => row.ma_bai)).toEqual([posted.id]);

  const read = await call(token, 'xem_bai', { ma_bai: review.id });
  expect(read.data).toMatchObject({
    ma_bai: review.id, caption: 'Caption Tráng bánh', hashtag: ['#banhcuon'], dang_sua: false, thong_diep: 'Tráng từng mẻ nhỏ nên bánh luôn nóng.',
    kich_ban: [{ phan: 'hook', so_giay: 8, loi_noi: 'Mở đầu Tráng bánh' }, { phan: 'story' }, { phan: 'visit' }],
    brief_quay_dung: { shots: [{ description: 'Cảnh 1' }, {}, {}] },
  });
  // What the team keeps to itself is not in the answer: ids of the facts, the checks, the card, the instructions.
  const text = JSON.stringify(read.data);
  for (const hidden of ['materialRefs', 'menuItemId', 'Đúng giá', 'cardId', 'instructions']) expect(text).not.toContain(hidden);

  // A post still being made, and a post of another brand, are not found; neither is told apart from a post that never existed.
  for (const id of [making.id, theirs.id, randomUUID()]) {
    expect(await call(token, 'xem_bai', { ma_bai: id })).toMatchObject({ isError: true, text: 'Không tìm thấy bài này.' });
  }
  // The staff tools are not offered to it.
  expect((await call(token, 'lay_viec_tiep_theo', { ten_app: 'App' })).data).toBeNull();

  // The other brand's connection sees only its own post, and cannot read or revoke this one's.
  const otherToken = (await connect(other)).token;
  expect((await call(otherToken, 'danh_sach_bai')).data.map((row) => row.ma_bai)).toEqual([theirs.id]);
  expect(await call(otherToken, 'xem_bai', { ma_bai: review.id })).toMatchObject({ isError: true, text: 'Không tìm thấy bài này.' });
  const overview = await mine.agent.get('/api/v1/brand/mcp-connections').expect(200);
  expect(overview.body.tokens).toHaveLength(1);
  expect(JSON.stringify(overview.body)).not.toContain(token);
  await other.agent.post(`/api/v1/brand/mcp-connections/${overview.body.tokens[0].id}/revoke`).set('Origin', config.WEB_ORIGIN).expect(404);
  expect((await call(token, 'danh_sach_bai')).data).toHaveLength(2);

  // Every call is on the record.
  const calls = await database.auditEvent.findMany({ where: { entity: 'mcp_brand_call', actorId: mine.owner.id } });
  expect(calls.map((row) => row.to)).toEqual(expect.arrayContaining(['danh_sach_bai', 'xem_bai']));
});

test('a connection stops when it is revoked, or the owner is locked or no longer owns the brand', async () => {
  const sample = await shop('Quán thu hồi');
  const { id, token } = await connect(sample);
  expect((await rpc(token, 'tools/list')).status).toBe(200);

  expect((await rpc('mcp_khong-co-that', 'tools/list')).status).toBe(401);
  expect((await request(http()).post('/api/v1/mcp').set('Accept', 'application/json, text/event-stream').send({})).status).toBe(401);

  await database.user.update({ where: { id: sample.owner.id }, data: { status: 'locked' } });
  expect((await rpc(token, 'tools/list')).status).toBe(401);
  await database.user.update({ where: { id: sample.owner.id }, data: { status: 'active' } });
  expect((await rpc(token, 'tools/list')).status).toBe(200);

  // Only an owner of the brand keeps it: a member who is no longer the owner, or no longer a member, loses it.
  const key = { brandId_userId: { brandId: sample.brand.id, userId: sample.owner.id } };
  await database.brandMember.update({ where: key, data: { role: 'brand_member' } });
  expect((await rpc(token, 'tools/list')).status).toBe(401);
  await database.brandMember.update({ where: key, data: { role: 'brand_owner' } });
  expect((await rpc(token, 'tools/list')).status).toBe(200);
  await database.brandMember.delete({ where: key });
  expect((await rpc(token, 'tools/list')).status).toBe(401);
  await database.brandMember.create({ data: { brandId: sample.brand.id, userId: sample.owner.id, role: 'brand_owner' } });

  await sample.agent.post(`/api/v1/brand/mcp-connections/${id}/revoke`).set('Origin', config.WEB_ORIGIN).expect(201);
  expect((await rpc(token, 'tools/list')).status).toBe(401);
  expect((await database.mcpToken.findUniqueOrThrow({ where: { id } })).revokedAt).not.toBeNull();
});

test('only the owner of a brand makes connections, and a staff token does not read a brand', async () => {
  const sample = await shop('Quán chỉ chủ');
  const memberEmail = `${randomUUID()}@mcp-brand.test`;
  const member = await database.user.create({ data: { name: 'Thành viên', email: memberEmail, role: 'brand_member' } });
  await database.brandMember.create({ data: { brandId: sample.brand.id, userId: member.id, role: 'brand_member' } });
  const agent = await signIn(memberEmail);
  await agent.post('/api/v1/brand/mcp-connections').set('Origin', config.WEB_ORIGIN).send({ name: 'Máy của thành viên' }).expect(403);
  await agent.get('/api/v1/brand/mcp-connections').expect(403);
  await sample.agent.post('/api/v1/brand/mcp-connections').set('Origin', config.WEB_ORIGIN).send({ name: 'x' }).expect(400);

  const adminEmail = `${randomUUID()}@mcp-brand.test`;
  const admin = await database.user.create({ data: { name: 'Quản trị', email: adminEmail, role: 'admin' } });
  const staff = `mcp_${randomUUID().replace(/-/g, '')}abcdefghijklmnop`;
  await database.mcpToken.create({ data: { userId: admin.id, name: 'Nhân viên', tokenHash: createHash('sha256').update(staff).digest('hex'), prefix: staff.slice(0, 10) } });
  const staffTools = await rpc(staff, 'tools/list');
  expect(staffTools.body.result.tools.map((tool) => tool.name).sort()).toEqual(['bao_loi', 'lay_viec_tiep_theo', 'nop_ket_qua', 'xem_brief']);
  expect((await call(staff, 'danh_sach_bai')).data).toBeNull();
  // The staff panel lists its own tokens, not the owners' connections.
  const { token } = await connect(sample);
  const panel = await (await signIn(adminEmail)).get('/api/v1/admin/mcp').expect(200);
  const names = panel.body.tokens.map((row) => row.name);
  expect(names).toContain('Nhân viên');
  expect(names).not.toContain('Máy của mình');
  expect(JSON.stringify(panel.body)).not.toContain(token);
});

test('a connection is held to its calls per minute', async () => {
  const sample = await shop('Quán gọi nhiều');
  const { token } = await connect(sample);
  for (let at = 0; at < 30; at += 1) expect((await rpc(token, 'tools/list')).status).toBe(200);
  const refused = await rpc(token, 'tools/list');
  expect(refused.status).toBe(429);
  expect(refused.body.error.code).toBe('RATE_LIMITED');
  expect((await rpc((await connect(await shop('Quán khác'))).token, 'tools/list')).status).toBe(200);
});
