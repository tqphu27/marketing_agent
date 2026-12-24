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
    kich_ban: [{ phan: 'Mở đầu', so_giay: 8, loi_noi: 'Mở đầu Tráng bánh' }, { phan: 'Câu chuyện' }, { phan: 'Lời kết' }],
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

test('admin MCP reads scoped summaries, records the brand and context, and requires the owner to approve a proposal', async () => {
  const sample = await shop('Quán nghiệm thu MCP');
  const delivered = await post(sample, 'review', 'Một bài có brief');
  await database.brandMaterial.create({ data: {
    brandId: sample.brand.id, key: 'nguyen-van', confirmedById: sample.owner.id,
    text: 'Chuyện của quán. Liên hệ owner.private@example.test hoặc 0901 234 567. OTP: 123456.',
  } });
  await database.chatMessage.create({ data: {
    brandId: sample.brand.id, role: 'user', authorId: sample.owner.id, text: 'NGUYEN VAN CHAT RIENG',
  } });
  const admin = await database.user.create({ data: { name: 'Quản trị', email: `${randomUUID()}@mcp-brand.test`, role: 'admin' } });
  const ops = await database.user.create({ data: { name: 'Vận hành', email: `${randomUUID()}@mcp-brand.test`, role: 'ops' } });
  const adminAgent = await signIn(admin.email);
  const opsAgent = await signIn(ops.email);
  const create = (agent, scope) => agent.post('/api/v1/admin/mcp-tokens').set('Origin', config.WEB_ORIGIN).send({ name: 'Thử 9.11', scope });
  await create(opsAgent, 'admin').expect(403);
  const { id, token } = (await create(adminAgent, 'admin').expect(201)).body;
  const writer = (await create(adminAgent, 'writer').expect(201)).body.token;
  const ownerToken = (await connect(sample)).token;
  for (const limited of [writer, ownerToken]) expect((await call(limited, 'xem_quan', { ma_quan: sample.brand.id })).data).toBeNull();

  const args = { ma_quan: sample.brand.id };
  const names = (await rpc(token, 'tools/list')).body.result.tools.map((tool) => tool.name);
  expect(names).toEqual(expect.arrayContaining(['xem_quan', 'xem_brief_truoc', 'tao_bai_moi', 'de_xuat_ghi_nho']));
  const strategy = (section, status, body, data) => database.brandStrategySection.create({ data: { brandId: sample.brand.id, section, status, body, data, sources: [] } });
  await strategy('pillars', 'confirmed', 'Ba trụ cột', { pillars: [
    { name: 'Mẻ mới', percent: 50, purpose: 'Bánh nóng', angles: ['khói bếp'] }, { name: 'Người quán', percent: 30, purpose: 'Gọi 0901 234 567', angles: [] }, { name: 'Ghé sáng', percent: 20, purpose: 'Rủ ghé', angles: [] },
  ] });
  await strategy('goal', 'confirmed', 'Thêm khách sáng, hỏi owner.private@example.test');
  await strategy('position', 'proposed', 'CHUA DUYET');
  for (const tool of ['xem_quan', 'xem_ke_hoach']) {
    const { text } = await call(token, tool, args);
    expect(text).toMatch(/chien_luoc[\s\S]*Thêm khách sáng/);
    expect(text).toMatch(/Mẻ mới[^}]*50/);
    expect(text).not.toContain('CHUA DUYET');
  }
  const reads = [
    ['danh_sach_quan', { tu_khoa: sample.name }], ['xem_quan', args], ['xem_ke_hoach', { ...args, ngay_dau_tuan: '2027-01-04' }],
    ['xem_bai', { ...args, ma_bai: delivered.id }], ['xem_so_lieu', args], ['xem_chi_phi', args], ['xem_hang_doi', args],
  ];
  for (const [tool, input] of reads) {
    const result = await call(token, tool, input);
    expect(result.isError).toBe(false);
    expect(result.status).toBe(200);
    for (const secret of [sample.email, 'owner.private@example.test', '0901 234 567', '123456', 'NGUYEN VAN CHAT RIENG', 'tokenHash']) {
      expect(result.text).not.toContain(secret);
    }
  }
  const recorded = await database.auditEvent.findFirstOrThrow({ where: { entity: 'mcp_admin_call', entityId: id, to: 'xem_quan' } });
  expect(recorded.brandIds).toEqual([sample.brand.id]);
  expect((await database.mcpAdminContext.findUniqueOrThrow({ where: { auditId: recorded.id } })).response.content.kien_thuc).toContain('<du_lieu>');
  const proposal = { ...args, de_xuat: { loai: 'tone', noi_dung: 'Quán kể chuyện bằng câu ngắn.' } };
  const proposed = await call(token, 'de_xuat_ghi_nho', proposal);
  expect(proposed.data).toMatchObject({ pending: true, cardId: expect.any(String) });
  expect((await call(token, 'de_xuat_ghi_nho', proposal)).data.cardId).toBe(proposed.data.cardId);
  expect(await database.brandFact.count({ where: { brandId: sample.brand.id } })).toBe(0);
  expect(await database.creditLedger.count({ where: { accountId: sample.brand.id } })).toBe(0);
  expect((await database.content.findUniqueOrThrow({ where: { id: delivered.id } })).status).toBe('review');
  const approval = (agent) => agent.post(`/api/v1/cards/${proposed.data.cardId}/act`).set('Origin', config.WEB_ORIGIN)
    .set('Idempotency-Key', randomUUID()).send({ action: 'primary' });
  await approval(adminAgent).expect(403);
  await approval(sample.agent).expect(200);
  const { AssistantService } = require('../dist/modules/assistant/assistant.module');
  await app.get(AssistantService, { strict: false }).runMcpProposal(proposed.data.cardId);
  await app.get(AssistantService, { strict: false }).runMcpProposal(proposed.data.cardId);
  expect(await database.brandFact.findMany({ where: { brandId: sample.brand.id } })).toMatchObject([{ text: 'Quán kể chuyện bằng câu ngắn.', status: 'proposed' }]);
  // Cards say it in words, never the code of a value.
  const detailsOf = async (tool, de_xuat) => (await database.actionCard.findUniqueOrThrow({ where: { id: (await call(token, tool, { ...args, de_xuat })).data.cardId } })).payload.body.details;
  expect(await detailsOf('lap_ke_hoach_tuan', { tuan: 'tuan_sau', so_bai: 3, dan_do: null })).toEqual(['Tuần · Tuần sau', 'Số bài · 3']);
  expect(await detailsOf('de_xuat_sua_ho_so', { viec: 'them', muc: 'Trà đá', ten_moi: null, loai: 'dish', gia: 35000, ghi_chu: null, bo_gia: false }))
    .toEqual(['Thao tác · Thêm', 'Đối tượng · Trà đá', 'Mục · Món', 'Giá mới · 35.000đ']);
  expect(await detailsOf('de_xuat_ghi_nho', { loai: 'goals.goal', noi_dung: 'Thêm khách sáng' })).toEqual(['Mục · Mục đích làm kênh', 'Nội dung · Thêm khách sáng']);
  expect(await detailsOf('de_xuat_ghi_nho', { loai: 'promotion', noi_dung: 'Tặng trà đá' })).toEqual(['Mục · Khuyến mãi', 'Nội dung · Tặng trà đá']);
  await database.user.update({ where: { id: admin.id }, data: { role: 'ops' } });
  expect((await rpc(token, 'tools/list')).status).toBe(401);
  expect((await rpc(writer, 'tools/list')).status).toBe(401);
});
