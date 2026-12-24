require('reflect-metadata');

const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { mkdtemp, mkdir, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { AppModule } = require('../dist/app.module');
const { migrateFiles } = require('../dist/cli/storage-migrate');
const { CONFIG, loadConfig, checkConfig } = require('../dist/core/config');
const { Database } = require('../dist/core/database');
const { LocalStorageProvider, S3StorageProvider, createStorageProvider } = require('../dist/integrations/storage');
const { setup } = require('../dist/setup');
const { startFakeS3 } = require('./helpers/fake-s3.cjs');

let fake;
let root;
const settings = () => ({ endpoint: fake.endpoint, region: 'auto', bucket: 'files', accessKeyId: 'test', secretAccessKey: 'test' });
const pdf = Buffer.from('%PDF-1.4 0123456789 abcdefghij');
const expectPdf = { size: pdf.length, mime: 'application/pdf' };

beforeAll(async () => {
  fake = await startFakeS3();
  root = await mkdtemp(join(tmpdir(), 'campaign-storage-'));
});
afterAll(async () => {
  await fake?.close();
  await rm(root, { recursive: true, force: true });
});

async function text(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

describe.each(['local', 's3'])('the %s driver', (driver) => {
  let storage;
  const key = () => crypto.randomUUID();
  const stored = async () => driver === 's3' ? fake.objects.size : (await readdir(join(root, driver))).length;

  beforeAll(async () => {
    await mkdir(join(root, driver), { recursive: true });
    storage = driver === 's3' ? new S3StorageProvider(settings()) : new LocalStorageProvider({ STORAGE_LOCAL_DIR: join(root, driver) });
  });
  afterAll(() => storage.onModuleDestroy?.());

  test('writes, reads whole and by byte range, and removes', async () => {
    const name = key();
    expect(await storage.exists(name, pdf.length)).toBe(false);
    await storage.write(name, Readable.from([pdf.subarray(0, 7), pdf.subarray(7)]), expectPdf);
    expect(await storage.exists(name, pdf.length)).toBe(true);
    expect(await storage.exists(name, pdf.length + 1)).toBe(false);
    expect(await text(storage.read(name))).toBe(pdf.toString());
    expect(await text(storage.read(name, { start: 9, end: 18 }))).toBe('0123456789');
    await storage.remove(name);
    await storage.remove(name);
    expect(await storage.exists(name, pdf.length)).toBe(false);
  });

  test('never overwrites', async () => {
    const name = key();
    await storage.write(name, Readable.from([pdf]), expectPdf);
    const other = Buffer.from(pdf.toString().replace('abc', 'xyz'));
    await expect(storage.write(name, Readable.from([other]), expectPdf)).rejects.toMatchObject({ status: 409 });
    expect(await text(storage.read(name))).toBe(pdf.toString());
  });

  test.each([
    ['too short', Buffer.from('%PDF-'), { status: 422 }],
    ['too long', Buffer.concat([pdf, pdf]), { status: 413 }],
    ['not the registered type', Buffer.alloc(pdf.length, 1), { status: 422 }],
  ])('refuses an upload that is %s and stores nothing', async (_label, bytes, error) => {
    const name = key();
    const before = await stored();
    await expect(storage.write(name, Readable.from([bytes]), expectPdf)).rejects.toMatchObject(error);
    expect(await stored()).toBe(before);
  });

  test('reports a missing file as a failed read', async () => {
    await expect(text(storage.read(key()))).rejects.toThrow();
  });
});

describe.each(['local', 's3'])('signed links over the %s driver', (driver) => {
  let app;
  let api;
  let config;
  let cookie;

  beforeAll(async () => {
    const base = loadConfig();
    config = {
      ...base, DATABASE_URL: base.TEST_DATABASE_URL, WORKERS_ENABLED: false, STORAGE_DRIVER: driver,
      STORAGE_LOCAL_DIR: join(root, `app-${driver}`), STORAGE_S3_ENDPOINT: fake.endpoint, STORAGE_S3_REGION: 'auto',
      STORAGE_S3_BUCKET: 'files', STORAGE_S3_ACCESS_KEY_ID: 'test', STORAGE_S3_SECRET_ACCESS_KEY: 'test',
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CONFIG).useValue(config).compile();
    app = moduleRef.createNestApplication();
    setup(app);
    await app.init();
    api = request(app.getHttpAdapter().getInstance());
    const email = `${crypto.randomUUID()}@storage-test.example`;
    await app.get(Database).user.create({ data: { name: 'Kiểm thử kho file', email, role: 'admin' } });
    const post = (path, body) => api.post(`/api/v1/auth/${path}`).set('Origin', config.WEB_ORIGIN).send(body);
    await post('otp/request', { identifier: email }).expect(200);
    cookie = (await post('otp/verify', { identifier: email, code: config.DEV_OTP_CODE }).expect(200)).headers['set-cookie'];
  });
  afterAll(() => app?.close());

  test('upload, confirm and play back a range', async () => {
    const path = (url) => new URL(url).pathname + new URL(url).search;
    const ticket = (await api.post('/api/v1/files/upload-url').set('Origin', config.WEB_ORIGIN).set('Cookie', cookie)
      .send({ name: 'a.pdf', purpose: 'chat', size: pdf.length, mime: 'application/pdf' }).expect(201)).body;
    const put = () => api.put(path(ticket.url)).set('Origin', config.WEB_ORIGIN).set('Content-Type', 'application/pdf').send(pdf);
    await put().expect(200);
    await put().expect(409);
    await api.post(`/api/v1/files/${ticket.id}/complete`).set('Origin', config.WEB_ORIGIN).set('Cookie', cookie).expect(200);
    const link = (await api.get(`/api/v1/files/${ticket.id}/url`).set('Cookie', cookie).expect(200)).body;
    const whole = await api.get(path(link.url)).expect(200);
    expect(whole.body.toString()).toBe(pdf.toString());
    const part = await api.get(path(link.url)).set('Range', 'bytes=9-18').expect(206);
    expect(part.body.toString()).toBe('0123456789');
    expect(part.headers['content-range']).toBe(`bytes 9-18/${pdf.length}`);
    await api.get(`${path(link.url)}x`).expect(404);
  });
});

test('moving to S3 previews, copies once, and leaves the originals', async () => {
  const from = join(root, 'move');
  await mkdir(from, { recursive: true });
  const row = (status) => ({ id: crypto.randomUUID(), storageKey: crypto.randomUUID(), status, ...expectPdf });
  const rows = [row('ready'), row('ready'), row('pending'), row('ready')];
  await writeFile(join(from, rows[0].storageKey), pdf);
  await writeFile(join(from, rows[1].storageKey), pdf);
  const database = { file: { findMany: async ({ cursor }) => cursor ? [] : rows } };
  const target = new S3StorageProvider(settings());
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const before = fake.objects.size;
    expect(await migrateFiles(database, target, from, true)).toEqual({ copied: 2, present: 0, notUploaded: 1, missing: 1, failed: 0 });
    expect(fake.objects.size).toBe(before);
    expect(await migrateFiles(database, target, from, false)).toMatchObject({ copied: 2, present: 0, failed: 0 });
    expect(await migrateFiles(database, target, from, false)).toMatchObject({ copied: 0, present: 2 });
    expect(fake.objects.size).toBe(before + 2);
    expect(await readdir(from)).toHaveLength(2);
  } finally {
    log.mockRestore();
    target.onModuleDestroy();
  }
});

test('choosing s3 without its variables names each missing one', () => {
  const env = { ...process.env, STORAGE_DRIVER: 's3', STORAGE_S3_ENDPOINT: '', STORAGE_S3_BUCKET: '', STORAGE_S3_ACCESS_KEY_ID: '', STORAGE_S3_SECRET_ACCESS_KEY: '' };
  expect(checkConfig(env).error.issues.map((issue) => issue.path[0]).sort())
    .toEqual(['STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_BUCKET', 'STORAGE_S3_ENDPOINT', 'STORAGE_S3_SECRET_ACCESS_KEY']);
  expect(createStorageProvider({ STORAGE_DRIVER: 'local', STORAGE_LOCAL_DIR: root })).toBeInstanceOf(LocalStorageProvider);
});
