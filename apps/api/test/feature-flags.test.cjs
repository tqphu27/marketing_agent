require('reflect-metadata');

const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { AppModule } = require('../dist/app.module');
const { CONFIG, loadConfig } = require('../dist/core/config');
const { isCreatorMarketRoute } = require('../dist/core/features');
const { setup } = require('../dist/setup');

let app;
let api;
let storage;

beforeAll(async () => {
  const config = loadConfig();
  storage = await mkdtemp(join(tmpdir(), 'campaign-test-files-'));
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue({ ...config, DATABASE_URL: config.TEST_DATABASE_URL, STORAGE_LOCAL_DIR: storage, WORKERS_ENABLED: false, FEATURE_CREATOR_MARKET: false })
    .compile();
  app = moduleRef.createNestApplication();
  setup(app);
  await app.init();
  api = request(app.getHttpAdapter().getInstance());
});

afterAll(async () => {
  await app?.close();
  if (storage) await rm(storage, { recursive: true, force: true });
});

describe('creator marketplace flag off', () => {
  test.each([
    ['get', '/api/v1/creator/tasks'],
    ['get', '/api/v1/chat/threads'],
    ['get', '/api/v1/showcase'],
    ['get', '/api/v1/brand/campaigns'],
    ['get', '/api/v1/admin/queue'],
    ['get', '/api/v1/admin/payouts'],
    ['post', '/api/v1/brand/submissions/x/approve'],
  ])('%s %s answers 404 feature_disabled even without a session', async (method, path) => {
    const response = await api[method](path).set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000');
    expect(response.status).toBe(404);
    expect(response.body.code ?? response.body.error?.code).toBe('feature_disabled');
  });

  test('routes outside the marketplace stay reachable', async () => {
    expect((await api.get('/api/v1/meta')).status).toBe(200);
    expect((await api.get('/api/v1/auth/me')).status).toBe(401);
  });

  test('route matcher keeps shared routes', () => {
    for (const path of ['/brand/profile', '/admin/users', '/admin/audit', '/admin/settings', '/files/upload-url', '/notifications']) {
      expect(isCreatorMarketRoute(path)).toBe(false);
    }
    expect(isCreatorMarketRoute('/brand/campaigns/abc/pay')).toBe(true);
  });
});
