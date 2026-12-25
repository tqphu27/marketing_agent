require('reflect-metadata');

const { Controller, Get, Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { healthResponseSchema, errorResponseSchema } = require('@campaign/shared');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { Roles } = require('../dist/modules/auth/access.guard');
const { setup } = require('../dist/setup');

class AccessProbe {
  index() {
    return { success: true };
  }
}
const descriptor = Object.getOwnPropertyDescriptor(AccessProbe.prototype, 'index');
Get()(AccessProbe.prototype, 'index', descriptor);
Roles('ops')(AccessProbe.prototype, 'index', descriptor);
Controller('access-probe')(AccessProbe);
class AccessProbeModule {}
Module({ imports: [AppModule], controllers: [AccessProbe] })(AccessProbeModule);

let app;
let database;
let config;
let api;
let storage;

beforeAll(async () => {
  config = loadConfig();
  if (!config.TEST_DATABASE_URL || config.TEST_DATABASE_URL === config.DATABASE_URL) {
    throw new Error('TEST_DATABASE_URL phải trỏ tới PostgreSQL kiểm thử riêng đã migrate.');
  }
  storage = await mkdtemp(join(tmpdir(), 'campaign-test-files-'));
  const moduleRef = await Test.createTestingModule({ imports: [AccessProbeModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, STORAGE_LOCAL_DIR: storage, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: true })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  database = app.get(Database);
  api = request(app.getHttpAdapter().getInstance());
});

afterAll(async () => {
  await app?.close();
  if (storage) await rm(storage, { recursive: true, force: true });
});

function post(path, body) {
  return api.post('/api/v1/auth/' + path).set('Origin', config.WEB_ORIGIN).send(body);
}

function testEmail() {
  return `${crypto.randomUUID()}@auth-test.example`;
}

async function login(role) {
  const identifier = testEmail();
  await database.user.create({ data: { name: 'Tài khoản kiểm thử', email: identifier, role } });
  await post('otp/request', { identifier }).expect(200);
  return post('otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(200);
}

test('health reads PostgreSQL and missing sessions receive a structured 401', async () => {
  const health = await api.get('/health').expect(200);
  expect(healthResponseSchema.parse(health.body).status).toBe('ok');

  const response = await api.get('/api/v1/auth/me').expect(401);
  expect(errorResponseSchema.parse(response.body).error).toMatchObject({
    code: 'UNAUTHENTICATED',
    requestId: response.headers['x-request-id'],
  });
});

test('role restrictions return 403 and permit ops', async () => {
  const creator = await login('creator');
  const ops = await login('ops');
  await api.get('/api/v1/access-probe').set('Cookie', creator.headers['set-cookie']).expect(403);
  await api.get('/api/v1/access-probe').set('Cookie', ops.headers['set-cookie']).expect(200);
});

test('write requests require the web origin', async () => {
  await api.post('/api/v1/auth/otp/request').send({ identifier: testEmail() }).expect(403);
});

test('OTP is consumed once, sessions are hashed and logout revokes them', async () => {
  const identifier = testEmail();
  const user = await database.user.create({ data: { name: 'Thử đăng nhập', email: identifier, role: 'brand_owner' } });
  await post('otp/request', { identifier }).expect(200);
  const payload = { identifier, code: config.DEV_OTP_CODE };
  const responses = await Promise.all([post('otp/verify', payload), post('otp/verify', payload)]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);

  const cookie = responses.find((response) => response.status === 200).headers['set-cookie'][0];
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Lax');
  const [session] = await database.session.findMany({ where: { userId: user.id } });
  expect(cookie).not.toContain(session.tokenHash);
  await api.get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
  await post('logout', {}).set('Cookie', cookie).expect(200);
  await api.get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
});

test('wrong attempts persist and exhaust the OTP', async () => {
  const identifier = testEmail();
  const wrong = config.DEV_OTP_CODE === '999999' ? '000000' : '999999';
  await post('otp/request', { identifier }).expect(200);
  for (let attempt = 1; attempt <= config.OTP_MAX_ATTEMPTS; attempt++) {
    await post('otp/verify', { identifier, code: wrong }).expect(attempt === config.OTP_MAX_ATTEMPTS ? 429 : 401);
  }
  await post('otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(429);
});

test('signup creates a brand membership and consumes signup proof', async () => {
  const identifier = testEmail();
  await post('otp/request', { identifier }).expect(200);
  const verified = await post('otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(200);
  const input = { signupToken: verified.body.signupToken, name: 'Phú Trần', role: 'brand_owner', brandName: 'Bếp Nhà', channelType: 'personal', industry: 'education' };
  // A brand is not made without what it is, and an industry off the list is refused.
  await post('signup', { ...input, industry: undefined }).expect(400);
  await post('signup', { ...input, channelType: 'shop' }).expect(400);
  await post('signup', { ...input, industry: 'khong-co' }).expect(422);
  const created = await post('signup', input).expect(201);
  const member = await database.brandMember.findFirst({ where: { userId: created.body.user.id }, include: { brand: true } });
  expect(member.brand).toMatchObject({ name: 'Bếp Nhà', channelType: 'personal', industry: 'education' });
  await post('signup', input).expect(401);
});

test('a locked user immediately loses access through an existing session', async () => {
  const signedIn = await login('creator');
  await database.user.update({ where: { id: signedIn.body.user.id }, data: { status: 'locked' } });
  await api.get('/api/v1/auth/me').set('Cookie', signedIn.headers['set-cookie']).expect(401);
});

function authenticated(verb, path, signedIn) {
  const cookie = signedIn.headers['set-cookie'][0].split(';', 1)[0];
  return api[verb]('/api/v1' + path).set('Origin', config.WEB_ORIGIN).set('Cookie', cookie);
}

async function brandOwner() {
  const signedIn = await login('brand_owner');
  const brand = await database.brand.create({
    data: {
      name: 'Thương hiệu kiểm thử', industry: 'fnb', verificationStatus: 'approved',
      members: { create: { userId: signedIn.body.user.id, role: 'brand_owner' } },
    },
  });
  const branch = await database.branch.create({
    data: { brandId: brand.id, name: 'Chi nhánh thử nghiệm', address: 'Địa chỉ mẫu', areaCode: 'hcm' },
  });
  return { signedIn, brand, branch };
}

test('brand drafts are scoped, versioned, reviewed and funded exactly once', async () => {
  const { signedIn: owner, branch } = await brandOwner();
  const { signedIn: outsider, branch: otherBranch } = await brandOwner();
  const ops = await login('ops');
  const future = (hours) => new Date(Date.now() + 3_600_000 * hours).toISOString();
  const input = {
    name: 'Thử món mới', branchId: branch.id, startAt: future(12), endAt: future(60),
    template: 'new_dish', areaCode: 'hcm', brief: 'Chia sẻ trải nghiệm thử món.',
    packages: [{ channel: 'tiktok', contentType: 'short_video', slots: 3, fee: 500000, keepDays: 7, dueAt: future(48) }],
  };
  await authenticated('post', '/brand/campaigns', owner).send({ ...input, branchId: otherBranch.id }).expect(404);
  const created = await authenticated('post', '/brand/campaigns', owner).send(input).expect(201);
  const path = '/brand/campaigns/' + created.body.id;
  const adminPath = '/admin/campaigns/' + created.body.id;

  const quote = await authenticated('get', path + '/quote', owner).expect(200);
  expect(quote.body).toEqual({ subtotal: 1500000, feeRate: 0, fee: 0, total: 1500000 });
  await authenticated('get', path, outsider).expect(404);
  await authenticated('patch', path, outsider).send({ name: 'Sai thương hiệu', version: 0 }).expect(404);

  const edited = await authenticated('patch', path, owner).send({ name: 'Thử món cuối tuần', version: 0 }).expect(200);
  expect(edited.body.version).toBe(1);
  await authenticated('patch', path, owner).send({ name: 'Phiên cũ', version: 0 }).expect(409);
  const submitted = await authenticated('post', path + '/submit', owner).send({ version: 1 }).expect(200);
  expect(submitted.body.status).toBe('pending_review');

  await authenticated('post', adminPath + '/approve', owner).send({ version: 2 }).expect(403);
  const approved = await authenticated('post', adminPath + '/approve', ops).send({ version: 2 }).expect(200);
  expect(approved.body.status).toBe('pending_payment');

  const key = crypto.randomUUID();
  const pay = () => authenticated('post', path + '/pay', owner).set('Idempotency-Key', key).send({ version: 3 }).expect(200);
  const payments = await Promise.all([pay(), pay()]);
  expect(payments[0].body).toEqual(payments[1].body);
  expect(payments[0].body).toMatchObject({ amount: 1500000, simulated: true });
  const funded = await authenticated('get', path, owner).expect(200);
  expect(funded.body.status).toBe('recruiting');
  const ledger = await database.ledgerEntry.findMany({ where: { campaignId: created.body.id } });
  expect(ledger).toHaveLength(1);
  expect(ledger[0].amount).toBe(1500000n);
  const history = await authenticated('get', path + '/history', owner).expect(200);
  expect(history.body.map((event) => event.to)).toEqual(['draft', 'pending_review', 'pending_payment', 'recruiting']);
});

test('signed local storage only issues ready-file URLs to owners', async () => {
  const { signedIn: owner } = await brandOwner();
  const { signedIn: outsider } = await brandOwner();
  const file = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const issued = await authenticated('post', '/files/upload-url', owner)
    .send({ purpose: 'brand_verification', mime: 'image/png', size: file.length }).expect(201);

  const path = '/api/v1/files/' + issued.body.id;
  await authenticated('post', '/files/' + issued.body.id + '/complete', owner).expect(422);
  const upload = new URL(issued.body.url);
  await api.put(upload.pathname + upload.search).set('Origin', config.WEB_ORIGIN)
    .set('Content-Type', 'image/png').send(file).expect(200);
  await authenticated('post', '/files/' + issued.body.id + '/complete', owner).expect(200);
  await authenticated('get', '/files/' + issued.body.id + '/url', outsider).expect(404);
  const read = await authenticated('get', '/files/' + issued.body.id + '/url', owner).expect(200);
  const download = new URL(read.body.url);
  await api.get(path + '/download?expires=' + download.searchParams.get('expires') + '&signature=' + '0'.repeat(64)).expect(404);
  const downloaded = await api.get(download.pathname + download.search).expect(200);
  expect(downloaded.headers['content-type']).toBe('image/png');
  expect(downloaded.body.equals(file)).toBe(true);
});

async function uploadEvidence(actor, purpose) {
  const file = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const issued = await authenticated('post', '/files/upload-url', actor)
    .send({ purpose, mime: 'image/png', size: file.length }).expect(201);
  const signed = new URL(issued.body.url);
  await api.put(signed.pathname + signed.search).set('Origin', config.WEB_ORIGIN).set('Content-Type', 'image/png').send(file).expect(200);
  await authenticated('post', '/files/' + issued.body.id + '/complete', actor).expect(200);
  return issued.body.id;
}

test('one slot survives concurrent acceptance, and the full draft-to-payout lifecycle records one charge', async () => {
  const { PayoutsService } = require('../dist/modules/payouts/payouts.service');
  const { TasksService } = require('../dist/modules/tasks/tasks.service');
  const { MatchingService } = require('../dist/modules/matching/matching.service');
  const { signedIn: owner, branch } = await brandOwner();
  const ops = await login('ops');
  const finance = await login('finance');
  // Keep fixture creators ahead of rows left by earlier test runs.
  await database.creatorProfile.updateMany({ where: { areaCode: 'danang', user: { email: { endsWith: '@auth-test.example' } } },
    data: { onTimeRate: 0, passRate: 0 } });
  const creators = await Promise.all([login('creator'), login('creator')]);
  for (const creator of creators) {
    await database.creatorProfile.create({
      data: {
        userId: creator.body.user.id, areaCode: 'danang', verificationStatus: 'approved', tier: 'priority',
        onTimeRate: 1, passRate: 1,
        socialAccounts: { create: { channel: 'tiktok', url: 'https://www.tiktok.com/@demo' } },
      },
    });
  }

  const future = (hours) => new Date(Date.now() + 3_600_000 * hours).toISOString();
  const created = await authenticated('post', '/brand/campaigns', owner).send({
    name: 'Chiến dịch thử một suất', branchId: branch.id, startAt: future(-2), endAt: future(36),
    template: 'new_dish', areaCode: 'danang', minTier: 'priority', brief: 'Quay trải nghiệm tại quán.',
    checklist: ['Nêu tên món'],
    packages: [{ channel: 'tiktok', contentType: 'short_video', slots: 1, fee: 550000, keepDays: 7, dueAt: future(24) }],
  }).expect(201);
  const campaignId = created.body.id;
  const packageId = created.body.packages[0].id;
  await authenticated('post', '/brand/campaigns/' + campaignId + '/submit', owner).send({ version: 0 }).expect(200);
  await authenticated('post', '/admin/campaigns/' + campaignId + '/approve', ops).send({ version: 1 }).expect(200);
  await authenticated('post', '/brand/campaigns/' + campaignId + '/pay', owner)
    .set('Idempotency-Key', crypto.randomUUID()).send({ version: 2 }).expect(200);

  // Remove timing from worker assertions while exercising the actual job handlers.
  const matching = app.get(MatchingService);
  await matching.wave(packageId);
  const tasks = await database.task.findMany({ where: { packageId }, include: { creator: true } });
  const ours = creators.map((creator) => {
    const invited = tasks.find((task) => task.creator.userId === creator.body.user.id);
    if (!invited) throw new Error('Matching did not invite both test creators.');
    return invited;
  });
  expect(tasks.length).toBeGreaterThanOrEqual(2);
  await authenticated('get', '/creator/tasks/' + ours[0].id, creators[1]).expect(404);
  const accepted = await Promise.all(ours.map((task, idx) =>
    authenticated('post', '/creator/tasks/' + task.id + '/accept', creators[idx]).send({ version: 0 }).expect(200)));
  expect(accepted.map(({ body }) => body.status).sort()).toEqual(['accepted', 'waitlisted']);
  const winner = accepted.findIndex(({ body }) => body.status === 'accepted');
  const creator = creators[winner];
  const taskId = ours[winner].id;
  const base = '/creator/tasks/' + taskId;

  await authenticated('post', base + '/start', creator).send({ version: 1, experiencedConfirmed: true }).expect(200);
  const draftFile = await uploadEvidence(creator, 'draft');
  await authenticated('post', base + '/drafts', creator).send({
    version: 2, caption: '#quangcao Món mới', fileId: draftFile, experiencedConfirmed: false,
  }).expect(400);
  await authenticated('post', base + '/drafts', creator).send({
    version: 2, caption: 'Ở cuối #quangcao', fileId: draftFile, experiencedConfirmed: true,
  }).expect(422);
  const first = await authenticated('post', base + '/drafts', creator).send({
    version: 2, caption: '#quangcao Món mới', fileId: draftFile, experiencedConfirmed: true,
  }).expect(201);

  await authenticated('post', '/brand/submissions/' + first.body.id + '/request-changes', owner).send({
    version: 3, reason: 'Thêm tên món ở phần mở đầu.', failedItems: ['Nêu tên món'],
  }).expect(200);
  const second = await authenticated('post', base + '/drafts', creator).send({
    version: 4, caption: '#quangcao Bún cuốn tại quán', fileId: draftFile, experiencedConfirmed: true,
  }).expect(201);
  await authenticated('post', '/brand/submissions/' + second.body.id + '/approve', owner).send({ version: 5 }).expect(200);
  await authenticated('post', base + '/post-link', creator).send({
    version: 6, url: 'https://www.tiktok.com/@demo/video/' + Date.now(),
  }).expect(201);

  const payout = app.get(PayoutsService);
  await payout.sync(taskId);
  const evidence = await uploadEvidence(creator, 'metrics');
  await authenticated('post', base + '/metrics', creator).send({
    version: 7, checkpointHours: 0, views: 1230, likes: 50, comments: 9, shares: 2, fileId: evidence,
  }).expect(201);

  const opened = await authenticated('post', base + '/disputes', creator).send({
    version: 7, reason: 'Nhờ kiểm tra tình trạng bài.',
  }).expect(201);
  await payout.sync(taskId);
  expect((await database.payout.findUnique({ where: { taskId } })).status).toBe('held');
  await authenticated('post', '/admin/disputes/' + opened.body.id + '/resolve', ops).send({
    version: 0, target: 'posted', reason: 'Đã xác nhận bài còn hiển thị.',
  }).expect(200);

  await authenticated('post', '/admin/tasks/' + taskId + '/approve', ops).send({
    version: 9, reason: 'Đã kiểm tra nội dung và bằng chứng.',
  }).expect(200);
  await payout.sync(taskId);
  const ready = await database.payout.findUnique({ where: { taskId } });
  expect(ready.status).toBe('ready');
  const preview = await authenticated('post', '/admin/payouts/preview', finance).send({ ids: [ready.id] }).expect(200);
  const key = crypto.randomUUID();
  const confirm = () => authenticated('post', '/admin/payouts/confirm', finance).set('Idempotency-Key', key)
    .send({ confirmation: preview.body.confirmation, reference: 'demo-01' }).expect(200);
  const paid = await Promise.all([confirm(), confirm()]);
  expect(paid[0].body).toEqual(paid[1].body);
  expect(await database.ledgerEntry.count({ where: { payoutId: ready.id } })).toBe(1);
  expect((await database.task.findUnique({ where: { id: taskId } })).status).toBe('paid');

  // Verify invite expiration through the background handler.
  const waitlisted = ours[1 - winner];
  const expiredAt = new Date(Date.now() - 60_000);
  const unused = await database.user.create({ data: { name: 'Hết hạn', role: 'creator' } });
  const unusedProfile = await database.creatorProfile.create({ data: { userId: unused.id } });
  const expiring = await database.task.create({
    data: { creatorId: unusedProfile.id, packageId: waitlisted.packageId, inviteExpiresAt: expiredAt, dueAt: new Date(future(24)) },
  });
  await app.get(TasksService).timer({ id: expiring.id, type: 'expire' });
  expect((await database.task.findUnique({ where: { id: expiring.id } })).status).toBe('expired');
});

test('overdue work can be replaced and the first eligible reserve promoted', async () => {
  const { TasksService } = require('../dist/modules/tasks/tasks.service');
  const { MatchingService } = require('../dist/modules/matching/matching.service');
  const { brand } = await brandOwner();
  const ops = await login('ops');
  const work = await database.workPackage.create({
    data: {
      channel: 'tiktok', contentType: 'short_video', slots: 1, fee: 500000n, keepDays: 7,
      dueAt: new Date(Date.now() + 3_600_000),
      campaign: { create: { brandId: brand.id, name: 'Chờ thay người', status: 'running', areaCode: 'hcm' } },
    },
  });
  const candidate = async (name) => database.creatorProfile.create({
    data: {
      user: { create: { name, role: 'creator' } }, areaCode: 'hcm', verificationStatus: 'approved',
      socialAccounts: { create: { channel: 'tiktok', url: 'https://www.tiktok.com/@demo' } },
    },
  });
  const [original, waiting] = await Promise.all([candidate('Người nhận việc'), candidate('Người dự bị')]);
  const dueAt = new Date(Date.now() - 60_000);
  const delayed = await database.task.create({
    data: { packageId: work.id, creatorId: original.id, status: 'drafting', dueAt, inviteExpiresAt: dueAt },
  });
  const reserve = await database.task.create({
    data: {
      packageId: work.id, creatorId: waiting.id, status: 'waitlisted', dueAt: work.dueAt,
      inviteExpiresAt: work.dueAt, waitlistedAt: dueAt,
    },
  });
  await app.get(TasksService).timer({ type: 'overdue', id: delayed.id });
  expect((await database.task.findUnique({ where: { id: delayed.id } })).status).toBe('overdue');
  await authenticated('post', '/admin/tasks/' + delayed.id + '/replace', ops)
    .send({ version: 1, reason: 'Đã hết hạn nộp bản nháp.' }).expect(200);
  await app.get(MatchingService).wave(work.id);
  expect((await database.task.findUnique({ where: { id: reserve.id } })).status).toBe('accepted');
});

test('cancellation reserves the posted fee, cancels the rest and records one refund', async () => {
  const { SettlementService } = require('../dist/modules/settlement/settlement.service');
  const { signedIn: owner, brand } = await brandOwner();
  const finance = await login('finance');
  const campaign = await database.campaign.create({
    data: { brandId: brand.id, name: 'Huỷ sau khi đã có bài', status: 'running', totalAmount: 1000000n },
  });
  const work = await database.workPackage.create({
    data: {
      campaignId: campaign.id, channel: 'tiktok', contentType: 'short_video', slots: 2, fee: 500000n, keepDays: 7,
      dueAt: new Date(Date.now() + 3_600_000),
    },
  });
  await database.payment.create({
    data: { campaignId: campaign.id, amount: 1000000n, status: 'succeeded', provider: 'simulated',
      providerRef: 'test', idempotencyKey: crypto.randomUUID() },
  });
  async function add(status) {
    const creator = await database.creatorProfile.create({ data: { user: { create: { name: 'Creator', role: 'creator' } } } });
    return database.task.create({
      data: { packageId: work.id, creatorId: creator.id, status, dueAt: work.dueAt, inviteExpiresAt: work.dueAt,
        postedAt: status === 'posted' ? new Date() : null },
    });
  }
  const [drafting, posted] = await Promise.all([add('drafting'), add('posted')]);
  await authenticated('post', '/brand/campaigns/' + campaign.id + '/cancel', owner).send({ version: 0 }).expect(200);
  const worker = app.get(SettlementService);
  await worker.cancel(campaign.id);
  await worker.cancel(campaign.id);
  expect((await database.task.findUnique({ where: { id: drafting.id } })).status).toBe('cancelled');
  expect((await database.task.findUnique({ where: { id: posted.id } })).status).toBe('posted');
  const refund = await database.refund.findUnique({ where: { campaignId: campaign.id } });
  expect(refund.amount).toBe(500000n);
  const key = crypto.randomUUID();
  const confirm = () => authenticated('post', '/admin/refunds/' + refund.id + '/confirm', finance)
    .set('Idempotency-Key', key).send({ version: 0, reference: 'refund-demo' }).expect(200);
  const [one, two] = await Promise.all([confirm(), confirm()]);
  expect(one.body).toEqual(two.body);
  expect(await database.ledgerEntry.count({ where: { refundId: refund.id } })).toBe(1);
});
