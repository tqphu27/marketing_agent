require('reflect-metadata');

const { randomBytes, randomUUID } = require('node:crypto');
const { Body, Controller, Module, Post } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { SMTPServer } = require('smtp-server');
const request = require('supertest');
const { AppModule } = require('../dist/app.module');
const { networkOf } = require('../dist/core/client-ip');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { BearerAuth } = require('../dist/modules/auth/access.guard');
const { AuthRepository } = require('../dist/modules/auth/auth.repository');
const { totpAt, totpStep } = require('../dist/modules/auth/totp-code');
const { setup } = require('../dist/setup');

/** Stands in for a payment provider's route. */
class WebhookProbe {
  receive() { return { success: true }; }
}
const descriptor = Object.getOwnPropertyDescriptor(WebhookProbe.prototype, 'receive');
Post('billing/webhooks/probe')(WebhookProbe.prototype, 'receive', descriptor);
BearerAuth()(WebhookProbe.prototype, 'receive', descriptor);
Body()(WebhookProbe.prototype, 'receive', 0);
Controller()(WebhookProbe);
class ProbeModule {}
Module({ imports: [AppModule], controllers: [WebhookProbe] })(ProbeModule);

let config;
let database;
let smtp;
let mails;
let refuseMail = false;
const apps = [];

async function start(extra) {
  const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] })
    .overrideProvider(CONFIG).useValue({ ...config, ...extra }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  setup(app);
  await app.init();
  apps.push(app);
  return { app, api: request(app.getHttpAdapter().getInstance()) };
}

const email = () => `${randomUUID()}@login.test`;
/** A new visitor address for each test, so counters of one test never reach another. */
const newIp = () => `10.${[...randomBytes(3)].join('.')}`;
const post = (api, path, body, headers = {}) => api.post(`/api/v1${path}`).set({ Origin: config.WEB_ORIGIN, ...headers }).send(body);
const cookieOf = (response) => response.headers['set-cookie'][0].split(';', 1)[0];

beforeAll(async () => {
  const loaded = loadConfig();
  if (!loaded.TEST_DATABASE_URL || loaded.TEST_DATABASE_URL === loaded.DATABASE_URL) throw new Error('Cần database kiểm thử riêng.');
  config = {
    ...loaded, DATABASE_URL: loaded.TEST_DATABASE_URL, WORKERS_ENABLED: false, FEATURE_MCP: true,
    KEY_ENCRYPTION_SECRET: `t1:${randomBytes(32).toString('base64')}`,
  };
  mails = [];
  smtp = new SMTPServer({
    disabledCommands: ['STARTTLS'], allowInsecureAuth: true, logger: false,
    onAuth: (auth, _session, done) => (auth.username === 'sender' && auth.password === 'secret' ? done(null, { user: 1 }) : done(new Error('no'))),
    onRcptTo: (_address, _session, done) => done(refuseMail ? new Error('hộp thư đầy') : undefined),
    onData(stream, session, done) {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => { mails.push({ to: session.envelope.rcptTo[0].address, raw: Buffer.concat(chunks).toString('utf8') }); done(); });
    },
  });
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  database = (await start({})).app.get(Database);
});
// Each app holds database connections, so only the first one stays open between tests.
afterEach(async () => {
  refuseMail = false;
  await Promise.all(apps.splice(1).map((app) => app.close()));
});
afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  await new Promise((resolve) => (smtp ? smtp.close(resolve) : resolve()));
});

const mailSettings = () => ({
  SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.server.address().port, SMTP_SECURITY: 'none', SMTP_USER: 'sender', SMTP_PASSWORD: 'secret', MAIL_FROM: 'no-reply@login.test',
});

describe('cấu hình', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const complete = {
    NODE_ENV: 'production', WEB_ORIGIN: 'https://app.example.com', DEV_OTP_CODE: '', SMTP_HOST: 'smtp.example.com', SMTP_USER: 'user', SMTP_PASSWORD: 'pass',
    SMTP_SECURITY: '', SMTP_PORT: '', MAIL_FROM: 'no-reply@example.com', TRUST_PROXY: '1', KEY_ENCRYPTION_SECRET: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    RATE_LIMIT_ENABLED: '', STAFF_TOTP_REQUIRED: '', SESSION_SECRET: 'x'.repeat(40),
  };

  test('production khởi động khi đủ biến, và bật sẵn các lớp bảo vệ', () => {
    Object.assign(process.env, complete);
    expect(loadConfig()).toMatchObject({ NODE_ENV: 'production', RATE_LIMIT_ENABLED: true, STAFF_TOTP_REQUIRED: true, TRUST_PROXY: 1, SMTP_PORT: 587, SMTP_SECURITY: 'starttls' });
  });

  test.each([
    [{ SMTP_HOST: '' }, 'SMTP_HOST'], [{ SMTP_USER: '' }, 'SMTP_USER'], [{ SMTP_PASSWORD: '' }, 'SMTP_PASSWORD'], [{ MAIL_FROM: '' }, 'MAIL_FROM'],
    [{ SMTP_SECURITY: 'none' }, 'SMTP_SECURITY'], [{ TRUST_PROXY: '' }, 'TRUST_PROXY'], [{ TRUST_PROXY: '0' }, 'TRUST_PROXY'], [{ TRUST_PROXY: 'true' }, 'TRUST_PROXY'],
    [{ WEB_ORIGIN: 'http://app.example.com' }, 'WEB_ORIGIN'], [{ KEY_ENCRYPTION_SECRET: '' }, 'KEY_ENCRYPTION_SECRET'], [{ RATE_LIMIT_ENABLED: 'false' }, 'RATE_LIMIT_ENABLED'],
    [{ SESSION_SECRET: 'replace-with-a-random-secret-of-at-least-32-characters' }, 'SESSION_SECRET'],
  ])('production báo đúng tên biến thiếu hoặc sai: %o', (change, name) => {
    Object.assign(process.env, complete, change);
    let message = '';
    try { loadConfig(); } catch (error) { message = error.message; }
    expect(message).toContain(`- ${name}: `);
    expect(message.match(/^- /gm)).toHaveLength(1);
    expect(message).not.toContain('smtp.example.com');
  });

  test('thiếu nhiều biến thì báo hết trong một lần, không in giá trị', () => {
    Object.assign(process.env, complete, { SMTP_HOST: '', MAIL_FROM: '', TRUST_PROXY: '', SESSION_SECRET: 'bi-mat-ngan' });
    expect(loadConfig).toThrow(/SESSION_SECRET/);
    try { loadConfig(); } catch (error) { expect(error.message).not.toContain('bi-mat-ngan'); }
    process.env.SESSION_SECRET = complete.SESSION_SECRET;
    expect(loadConfig).toThrow(/SMTP_HOST[\s\S]*MAIL_FROM[\s\S]*TRUST_PROXY/);
  });

  test('mã cố định không chạy ở địa chỉ công khai dù quên đặt NODE_ENV', () => {
    Object.assign(process.env, complete, { NODE_ENV: 'development', SMTP_HOST: '', SMTP_USER: '', SMTP_PASSWORD: '', MAIL_FROM: '', TRUST_PROXY: '', DEV_OTP_CODE: '123456' });
    expect(loadConfig).toThrow(/NODE_ENV/);
    process.env.WEB_ORIGIN = 'http://localhost:3000';
    expect(loadConfig()).toMatchObject({ RATE_LIMIT_ENABLED: true, STAFF_TOTP_REQUIRED: false, TRUST_PROXY: 0 });
  });

  test('TRUST_PROXY nhận danh sách địa chỉ', () => {
    Object.assign(process.env, complete, { TRUST_PROXY: '10.0.0.0/8, 192.168.1.4' });
    expect(loadConfig().TRUST_PROXY).toEqual(['10.0.0.0/8', '192.168.1.4']);
  });
});

describe('mã gửi qua email', () => {
  test('mã ngẫu nhiên tới hộp thư, đăng nhập được, mã cố định thì không', async () => {
    const { api } = await start(mailSettings());
    const identifier = email();
    await database.user.create({ data: { name: 'Chị Lan', email: identifier, role: 'brand_owner' } });
    const codes = [];
    for (let index = 0; index < 4; index += 1) {
      const sent = await post(api, '/auth/otp/request', { identifier }).expect(200);
      expect(sent.body.simulated).toBe(false);
      const mail = mails.at(-1);
      expect(mail.to).toBe(identifier);
      codes.push(/^Subject: (?:=\?UTF-8\?Q\?)?(\d{6})/m.exec(mail.raw)[1]);
    }
    expect(new Set(codes).size).toBeGreaterThan(1);
    if (!codes.includes(config.DEV_OTP_CODE)) await post(api, '/auth/otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(401);
    if (codes[0] !== codes[3]) await post(api, '/auth/otp/verify', { identifier, code: codes[0] }).expect(401);
    const signedIn = await post(api, '/auth/otp/verify', { identifier, code: codes[3] }).expect(200);
    expect(signedIn.body.status).toBe('signed_in');
  });

  test('số điện thoại được mời dùng email', async () => {
    const { api } = await start(mailSettings());
    const before = mails.length;
    const refused = await post(api, '/auth/otp/request', { identifier: '0912345678' }).expect(400);
    expect(refused.body.error).toMatchObject({ code: 'OTP_EMAIL_ONLY', message: expect.stringContaining('email') });
    expect(mails).toHaveLength(before);
  });

  test('gửi hỏng thì báo thử lại và không mất lượt', async () => {
    const { api } = await start(mailSettings());
    refuseMail = true;
    const identifier = email();
    const failed = await post(api, '/auth/otp/request', { identifier }).expect(502);
    expect(failed.body.error.code).toBe('OTP_NOT_SENT');
    expect(await database.otpCode.count({ where: { identifier } })).toBe(0);
  });
});

describe('giới hạn tần suất', () => {
  const limited = { RATE_LIMIT_ENABLED: true, TRUST_PROXY: 1, OTP_IP_MAX_REQUESTS: 3, OTP_IP_MAX_VERIFIES: 4, RATE_LIMIT_IP_PER_MINUTE: 30, RATE_LIMIT_USER_PER_MINUTE: 40 };

  test('xin mã bị chặn theo IP dù đổi email, kể cả qua bản API khác; IP khác vẫn xin được', async () => {
    const [first, second] = [await start(limited), await start(limited)];
    const ip = newIp();
    const ask = ({ api }, forwarded) => post(api, '/auth/otp/request', { identifier: email() }, { 'X-Forwarded-For': forwarded });
    await ask(first, ip).expect(200);
    await ask(second, ip).expect(200);
    await ask(first, ip).expect(200);
    const refused = await ask(second, ip).expect(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // What the visitor writes in the header themself stands before the address the proxy adds, and is not believed.
    await ask(first, `${newIp()}, ${ip}`).expect(429);
    await ask(first, newIp()).expect(200);
    expect(JSON.stringify(await database.rateLimit.findMany())).not.toContain(ip);
  });

  test('không cấu hình proxy thì X-Forwarded-For không đổi được địa chỉ', async () => {
    const { api } = await start({ ...limited, TRUST_PROXY: 0, SESSION_SECRET: randomBytes(24).toString('hex') });
    for (let index = 0; index < 3; index += 1) await post(api, '/auth/otp/request', { identifier: email() }, { 'X-Forwarded-For': newIp() }).expect(200);
    await post(api, '/auth/otp/request', { identifier: email() }, { 'X-Forwarded-For': newIp() }).expect(429);
  });

  test('nhập mã bị chặn theo IP dù đổi email', async () => {
    const { api } = await start(limited);
    const from = { 'X-Forwarded-For': newIp() };
    for (let index = 0; index < 4; index += 1) await post(api, '/auth/otp/verify', { identifier: email(), code: '000000' }, from).expect(401);
    await post(api, '/auth/otp/verify', { identifier: email(), code: '000000' }, from).expect(429);
  });

  test('một email không xin mã cả ngày được', async () => {
    const { api } = await start({ ...limited, OTP_MAX_REQUESTS_PER_DAY: 2 });
    const identifier = email();
    const old = new Date(Date.now() - 3_600_000);
    await database.otpCode.createMany({ data: [1, 2].map(() => ({ identifier, codeHash: '00', expiresAt: old, createdAt: old })) });
    await post(api, '/auth/otp/request', { identifier }, { 'X-Forwarded-For': newIp() }).expect(429);
  });

  test('khách chưa đăng nhập tính theo IP, người đã đăng nhập tính riêng từng người', async () => {
    const { api } = await start(limited);
    const from = { 'X-Forwarded-For': newIp() };
    const identifier = email();
    await database.user.create({ data: { name: 'Anh Minh', email: identifier, role: 'brand_owner' } });
    await post(api, '/auth/otp/request', { identifier }, from).expect(200);
    const cookie = cookieOf(await post(api, '/auth/otp/verify', { identifier, code: config.DEV_OTP_CODE }, from).expect(200));
    const statuses = [];
    for (let index = 0; index < 30; index += 1) statuses.push((await api.get('/api/v1/auth/me').set(from)).status);
    expect(statuses.slice(0, 28)).toEqual(Array(28).fill(401));
    expect(statuses.at(-1)).toBe(429);
    for (let index = 0; index < 40; index += 1) await api.get('/api/v1/auth/me').set({ ...from, Cookie: cookie }).expect(200);
    await api.get('/api/v1/auth/me').set({ ...from, Cookie: cookie }).expect(429);
  });

  test('đăng ký app OAuth có giới hạn; đổi chữ hoa hay thêm gạch chéo không lách được', async () => {
    const { api } = await start({ ...limited, RATE_LIMIT_IP_PER_MINUTE: 1000 });
    const from = { 'X-Forwarded-For': newIp() };
    const paths = ['/api/v1/oauth/register', '/api/v1/OAuth/Register', '/api/v1/oauth/register/'];
    const statuses = [];
    for (let index = 0; index < 21; index += 1) statuses.push((await api.post(paths[index % 3]).set(from).send({ redirect_uris: ['https://app.example.com/back'] })).status);
    expect(statuses).toEqual([...Array(20).fill(201), 429]);
  });

  test('webhook thanh toán, MCP và health không tính vào giới hạn chung', async () => {
    const { api } = await start({ ...limited, RATE_LIMIT_IP_PER_MINUTE: 2 });
    const from = { 'X-Forwarded-For': newIp() };
    for (let index = 0; index < 5; index += 1) {
      await api.post('/api/v1/billing/webhooks/probe').set(from).send({}).expect(201);
      await api.post('/api/v1/mcp').set(from).send({}).expect(401);
      await api.get('/health').set(from).expect(200);
    }
    await api.get('/api/v1/auth/me').set(from).expect(401);
    await api.get('/api/v1/auth/me').set(from).expect(401);
    await api.get('/api/v1/auth/me').set(from).expect(429);
  });

  test('cùng một mạng IPv6 tính là một, IPv4 viết kiểu IPv6 là IPv4', () => {
    expect(networkOf('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(networkOf('2001:db8:1:2:aaaa::1')).toBe(networkOf('2001:0db8:1:2:bbbb:cccc:0:9'));
    expect(networkOf('2001:db8:1:3::1')).not.toBe(networkOf('2001:db8:1:2::1'));
    expect(networkOf('::1')).toBe('0:0:0:0::/64');
  });

  test('dọn các bộ đếm đã hết hạn', async () => {
    const key = `test|${randomUUID()}`;
    await database.rateLimit.create({ data: { key, count: 1, resetAt: new Date(Date.now() - 1000) } });
    await apps[0].get(AuthRepository).cleanup();
    expect(await database.rateLimit.findUnique({ where: { key } })).toBeNull();
  });
});

test('chữ hoa trong đường dẫn không mở được tính năng đang tắt', async () => {
  const { api } = await start({ FEATURE_CREATOR_MARKET: false });
  await api.get('/api/v1/Showcase').expect(404);
  await api.get('/api/v1/showcase').expect(404);
});

test('API trả header bảo mật; HSTS chỉ khi chạy https', async () => {
  const plain = (await (await start({})).api.get('/api/v1/meta')).headers;
  expect(plain).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  expect(plain['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(plain['x-powered-by']).toBeUndefined();
  expect(plain['strict-transport-security']).toBeUndefined();
  const secure = (await (await start({ WEB_ORIGIN: 'https://app.example.com' })).api.get('/api/v1/meta')).headers;
  expect(secure['strict-transport-security']).toContain('max-age=');
});

describe('xác thực hai bước', () => {
  test('mã đúng theo RFC 6238', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(totpAt(secret, totpStep(59_000))).toBe('287082');
    expect(totpAt(secret, totpStep(1_111_111_109_000))).toBe('081804');
  });

  async function staff(target, role = 'admin') {
    const identifier = email();
    const user = await database.user.create({ data: { name: 'Quản trị', email: identifier, role } });
    const signIn = async () => {
      await post(target.api, '/auth/otp/request', { identifier }).expect(200);
      const response = await post(target.api, '/auth/otp/verify', { identifier, code: config.DEV_OTP_CODE }).expect(200);
      return { status: response.body.status, cookie: cookieOf(response) };
    };
    const call = (cookie, path, body) => post(target.api, `/auth/totp/${path}`, body, { Cookie: cookie });
    return { user, signIn, call };
  }
  const me = (target, cookie) => target.api.get('/api/v1/auth/me').set('Cookie', cookie);
  const codeNow = (secret, shift = 0) => totpAt(secret, totpStep() + shift);
  /** A later step than any used so far, without waiting half a minute. */
  const rewind = (userId) => database.userTotp.update({ where: { userId }, data: { lastStep: 0 } });

  async function enrolled(target, role) {
    const account = await staff(target, role);
    const { cookie } = await account.signIn();
    const { body: { secret, uri } } = await account.call(cookie, 'setup', {}).expect(200);
    expect(uri).toContain(`secret=${secret}`);
    const confirmed = await account.call(cookie, 'confirm', { code: codeNow(secret) }).expect(200);
    return { ...account, secret, codes: confirmed.body.recoveryCodes, oldCookie: cookie, cookie: cookieOf(confirmed) };
  }

  test('không bắt buộc: chưa bật thì vào thẳng, bật rồi thì phiên cũ hết dùng và lần sau phải có mã', async () => {
    const target = await start({ STAFF_TOTP_REQUIRED: false });
    const account = await enrolled(target);
    expect(account.codes).toHaveLength(10);
    await me(target, account.oldCookie).expect(401);
    await me(target, account.cookie).expect(200);

    const { status, cookie } = await account.signIn();
    expect(status).toBe('totp_required');
    expect((await me(target, cookie).expect(401)).body.error.code).toBe('TOTP_REQUIRED');
    await target.api.get('/api/v1/admin/users').set('Cookie', cookie).expect(401);
    // The code that turned it on is used up; a wrong one fails; the next one works once.
    await account.call(cookie, 'verify', { code: codeNow(account.secret) }).expect(400);
    await rewind(account.user.id);
    const passed = await account.call(cookie, 'verify', { code: codeNow(account.secret) }).expect(200);
    expect(cookieOf(passed)).not.toBe(cookie);
    await target.api.get('/api/v1/admin/users').set('Cookie', cookieOf(passed)).expect(200);
    await me(target, cookie).expect(401);

    const stored = await database.userTotp.findUnique({ where: { userId: account.user.id } });
    expect(stored.secret).not.toContain(account.secret);
    const events = await database.auditEvent.findMany({ where: { entity: 'user_totp', entityId: account.user.id } });
    expect(events.map((event) => event.to)).toEqual(['enabled']);
  });

  test('bắt buộc: tài khoản chưa bật chỉ làm được bước bật; khách hàng không bị hỏi', async () => {
    const target = await start({ STAFF_TOTP_REQUIRED: true });
    for (const role of ['ops', 'finance', 'admin']) {
      const { status, cookie } = await (await staff(target, role)).signIn();
      expect(status).toBe('totp_setup_required');
      expect((await me(target, cookie).expect(401)).body.error.code).toBe('TOTP_SETUP_REQUIRED');
      const session = await database.session.findFirst({ orderBy: { createdAt: 'desc' } });
      expect(session.expiresAt.getTime() - Date.now()).toBeLessThan(16 * 60_000);
    }
    const account = await enrolled(target);
    await me(target, account.cookie).expect(200);
    await rewind(account.user.id);
    expect((await account.call(account.cookie, 'disable', { code: codeNow(account.secret) }).expect(422)).body.error.code).toBe('TOTP_MANDATORY');
    expect((await (await staff(target, 'brand_owner')).signIn()).status).toBe('signed_in');
  });

  test('mã khôi phục dùng đúng một lần, kể cả gửi hai lần cùng lúc; tạo mã mới thì mã cũ hết dùng', async () => {
    const target = await start({});
    const account = await enrolled(target);
    const [one, two] = [await account.signIn(), await account.signIn()];
    const answers = await Promise.all([one, two].map(({ cookie }) => account.call(cookie, 'verify', { code: account.codes[0].toLowerCase() })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    await rewind(account.user.id);
    const renewed = await account.call(account.cookie, 'recovery-codes', { code: codeNow(account.secret) }).expect(200);
    expect(renewed.body.recoveryCodes).toHaveLength(10);
    const { cookie } = await account.signIn();
    await account.call(cookie, 'verify', { code: account.codes[1] }).expect(400);
    await account.call(cookie, 'verify', { code: renewed.body.recoveryCodes[1] }).expect(200);
  });

  test('chưa qua bước hai thì không đổi được ứng dụng; đổi cần mã của ứng dụng đang dùng', async () => {
    const target = await start({});
    const account = await enrolled(target);
    const { cookie } = await account.signIn();
    await rewind(account.user.id);
    await account.call(cookie, 'setup', { code: codeNow(account.secret) }).expect(400);
    await account.call(cookie, 'disable', { code: codeNow(account.secret) }).expect(401);
    await account.call(account.cookie, 'setup', {}).expect(400);
    const next = await account.call(account.cookie, 'setup', { code: codeNow(account.secret) }).expect(200);
    await account.call(cookie, 'confirm', { code: codeNow(next.body.secret) }).expect(400);
    // Until the new app is confirmed the old one is the one that counts.
    await rewind(account.user.id);
    await account.call(cookie, 'verify', { code: codeNow(account.secret) }).expect(200);
    const moved = await account.call(account.cookie, 'confirm', { code: codeNow(next.body.secret) }).expect(200);
    await rewind(account.user.id);
    await account.call(cookieOf(moved), 'disable', { code: codeNow(account.secret) }).expect(400);
    await account.call(cookieOf(moved), 'disable', { code: codeNow(next.body.secret) }).expect(200);
    expect((await account.signIn()).status).toBe('signed_in');
  });

  test('đoán mã bị chặn sau 10 lần, kể cả khi giới hạn chung đang tắt', async () => {
    const target = await start({ RATE_LIMIT_ENABLED: false });
    const account = await enrolled(target);
    const { cookie } = await account.signIn();
    for (let index = 0; index < 10; index += 1) await account.call(cookie, 'verify', { code: 'AAAAAAAAAAAAAAAA' }).expect(400);
    await rewind(account.user.id);
    await account.call(cookie, 'verify', { code: codeNow(account.secret) }).expect(429);
  });

  test('máy chủ chưa có khoá mã hoá thì báo rõ; người ngoài nội bộ không vào được API này', async () => {
    const target = await start({ KEY_ENCRYPTION_SECRET: undefined });
    const account = await staff(target);
    const { cookie } = await account.signIn();
    await account.call(cookie, 'setup', {}).expect(503);
    const owner = await staff(target, 'brand_owner');
    await owner.call((await owner.signIn()).cookie, 'setup', {}).expect(403);
  });
});
