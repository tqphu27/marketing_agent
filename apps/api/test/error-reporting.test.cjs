require('reflect-metadata');

const { Controller, Get, Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { createServer } = require('node:http');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { ErrorReporter, describeError, scrubText, setErrorReporter } = require('../dist/integrations/error-reporter');
const { Public } = require('../dist/modules/auth/access.guard');
const { JobsService, queues } = require('../dist/modules/jobs/jobs.service');
const { setup } = require('../dist/setup');

const SECRETS = ['khach@quan.example', '0912345678', '483920', 'sk-live-abcdefghijklmnopqrstuvwxyz', 'phiên-bí-mật', 'quán mình bán phở'];

class Probe {
  boom() {
    throw new Error(`Lỗi với khách khach@quan.example 0912345678 otp=483920 token=sk-live-abcdefghijklmnopqrstuvwxyz "quán mình bán phở"\n{ data: 'phiên-bí-mật' }`);
  }
}
const descriptor = Object.getOwnPropertyDescriptor(Probe.prototype, 'boom');
Get()(Probe.prototype, 'boom', descriptor);
Public()(Probe.prototype, 'boom', descriptor);
Controller('probe')(Probe);
class ProbeModule {}
Module({ imports: [AppModule], controllers: [Probe] })(ProbeModule);

let sentry;
let received = [];
let reporter;
let app;
let api;
let config;

beforeAll(async () => {
  sentry = createServer((incoming, response) => {
    const chunks = [];
    incoming.on('data', (chunk) => chunks.push(chunk));
    incoming.on('end', () => {
      received.push({ url: incoming.url, auth: incoming.headers['x-sentry-auth'], body: Buffer.concat(chunks).toString() });
      response.end('{}');
    });
  });
  await new Promise((done) => sentry.listen(0, '127.0.0.1', done));
  const base = loadConfig();
  config = { ...base, DATABASE_URL: base.TEST_DATABASE_URL, WORKERS_ENABLED: false };
  const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).overrideProvider(CONFIG).useValue(config).compile();
  app = moduleRef.createNestApplication({ logger: false });
  setup(app);
  await app.init();
  api = request(app.getHttpAdapter().getInstance());
});

beforeEach(() => {
  received = [];
  reporter = new ErrorReporter(`http://public@127.0.0.1:${sentry.address().port}/42`);
  setErrorReporter(reporter);
});

afterAll(async () => {
  setErrorReporter();
  await app?.close();
  sentry.closeAllConnections();
  await new Promise((done) => sentry.close(done));
});

const events = async () => {
  await reporter.flush();
  return received.map((item) => JSON.parse(item.body.split('\n')[2]));
};

test('a 500 is answered plainly and reported without the request or the message', async () => {
  const response = await api.get('/api/v1/probe?signature=phiên-bí-mật'.replace('phiên-bí-mật', 'abc123secret'))
    .set('Cookie', 'campaign_session=phien-cookie-rat-bi-mat').expect(500);
  expect(response.body.error).toMatchObject({ code: 'INTERNAL_ERROR', details: null });
  expect(JSON.stringify(response.body)).not.toContain('khach@quan.example');

  const [event] = await events();
  expect(received[0].url).toBe('/api/42/envelope/');
  expect(received[0].auth).toContain('sentry_key=public');
  expect(event.tags).toMatchObject({ source: 'api', status: '500', requestId: response.body.error.requestId, route: '/api/v1/probe' });
  expect(event.exception.values[0].type).toBe('Error');
  expect(event.exception.values[0].stacktrace.frames.at(-1)).toMatchObject({ function: expect.stringContaining('boom') });
  for (const secret of [...SECRETS, 'phien-cookie-rat-bi-mat', 'abc123secret', process.env.HOME]) expect(received[0].body).not.toContain(secret);
});

test('the server log line is scrubbed too, and keeps the stack', () => {
  const line = scrubText('POST https://api.example/x?key=1 của khach@quan.example, 0912 345 678, cookie=abc; "quán mình bán phở"');
  expect(line).toBe('POST https://[địa chỉ] của [email], [số], cookie=[ẩn]; […]');
  expect(scrubText('Invalid `db.x.findMany()` invocation in\n/a.js:1\n\n  12 const bí = 1\nToo many database connections opened'))
    .toBe('Invalid `db.x.findMany()` invocation in Too many database connections opened');
  const { frames, safeMessage } = describeError(new TypeError("Cannot read properties of undefined (reading 'id')"));
  expect(frames.length).toBeGreaterThan(0);
  expect(safeMessage).toContain("reading 'id'");
});

test('the browser reports a place in the code, not what was on the page', async () => {
  await api.post('/api/v1/client-errors').set('Origin', config.WEB_ORIGIN).send({
    name: 'TypeError', path: '/brand/content/5b1f0c1e-9d7a-4a0f-9b0e-1f2d3c4b5a69?q=quan',
    stack: 'quán mình bán phở\n    at render (http://localhost:3000/_next/static/chunks/page.js?v=483920:10:5)\nsave@http://localhost:3000/_next/static/app.js:2:9',
  }).expect(204);
  const [event] = await events();
  expect(event.platform).toBe('javascript');
  expect(event.tags.route).toBe('/brand/content/:id');
  expect(event.exception.values[0].stacktrace.frames.map((frame) => frame.filename))
    .toEqual(['_next/static/app.js', '_next/static/chunks/page.js']);
  for (const secret of ['quán mình', '483920', 'q=quan', '5b1f0c1e']) expect(received[0].body).not.toContain(secret);

  await api.post('/api/v1/client-errors').set('Origin', config.WEB_ORIGIN).send({ name: 'Error', path: '/', stack: '', message: 'x' }).expect(400);
  await api.post('/api/v1/client-errors').set('Origin', 'https://elsewhere.example').send({ name: 'Error', path: '/', stack: '' }).expect(403);
});

test('a job is reported only when its last attempt fails', async () => {
  const jobs = new JobsService({ ...config, WORKERS_ENABLED: true });
  let handler;
  jobs.boss = { work: async (_name, _options, run) => { handler = run; } };
  await jobs.listen(queues.cleanup, async () => { throw new RangeError('nội dung chat'); });
  await expect(handler([{ data: {}, retryCount: 4, retryLimit: 5 }])).rejects.toThrow();
  expect(await events()).toHaveLength(0);
  await expect(handler([{ data: {}, retryCount: 5, retryLimit: 5 }])).rejects.toThrow();
  const [event] = await events();
  expect(event.tags).toMatchObject({ source: 'job', queue: queues.cleanup });
  expect(received[0].body).not.toContain('nội dung chat');
});

test('a repeating error is sent once a minute, and without a DSN nothing is sent', async () => {
  const fail = () => new Error('lặp');
  const error = fail();
  for (let i = 0; i < 5; i += 1) reporter.capture(error, { source: 'job', queue: 'q' });
  expect(await events()).toHaveLength(1);
  received = [];
  const silent = new ErrorReporter(undefined);
  silent.capture(error, { source: 'api' });
  await silent.flush();
  expect(received).toHaveLength(0);
});

test('health checks the database and the queue, and says nothing else', async () => {
  expect((await api.get('/health').expect(200)).body).toEqual({ status: 'ok' });
  const jobs = app.get(JobsService);
  const spy = jest.spyOn(jobs, 'healthy').mockRejectedValue(new Error('relation pgboss.version does not exist'));
  try {
    const response = await api.get('/health').expect(503);
    expect(response.body.error.code).toBe('QUEUE_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toContain('pgboss');
  } finally {
    spy.mockRestore();
  }
});
