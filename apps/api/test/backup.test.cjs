const { PrismaClient } = require('@prisma/client');
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const backup = require('../dist/cli/backup-core');
const { startFakeS3 } = require('./helpers/fake-s3.cjs');

jest.setTimeout(60_000);

let fake;
let root;
let server;
const databases = [];

async function createDatabase() {
  const name = `campaign_backup_test_${randomBytes(6).toString('hex')}`;
  await server.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  databases.push(name);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

async function using(url, run) {
  const client = new PrismaClient({ datasourceUrl: url });
  try { return await run(client); } finally { await client.$disconnect(); }
}

let source;

beforeAll(async () => {
  server = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
  // pg_dump must not be older than the server; look for the matching install when PATH has another.
  if (!process.env.PG_BIN_DIR) {
    const [{ version }] = await server.$queryRawUnsafe(`SELECT current_setting('server_version_num') AS version`);
    const major = Math.floor(Number(version) / 10_000);
    const found = [`/opt/homebrew/opt/postgresql@${major}/bin`, `/usr/lib/postgresql/${major}/bin`].find((dir) => existsSync(join(dir, 'pg_dump')));
    if (found) process.env.PG_BIN_DIR = found;
  }
  execFileSync(backup.pgBinary('pg_dump'), ['--version']);
  fake = await startFakeS3();
  root = await mkdtemp(join(tmpdir(), 'campaign-backup-test-'));
  source = await createDatabase();
  await using(source, async (client) => {
    await client.$executeRawUnsafe('CREATE TABLE notes (id int PRIMARY KEY, body text)');
    await client.$executeRawUnsafe(`INSERT INTO notes SELECT n, 'ghi chú bí mật ' || n FROM generate_series(1, 5000) n`);
    await client.$executeRawUnsafe('CREATE TABLE empty_table (id int)');
    await client.$executeRawUnsafe('CREATE SCHEMA pgboss');
    await client.$executeRawUnsafe('CREATE TABLE pgboss.job (id int)');
    await client.$executeRawUnsafe('INSERT INTO pgboss.job VALUES (1), (2)');
  });
});

afterAll(async () => {
  for (const name of databases) await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await server?.$disconnect();
  await fake?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

const key = randomBytes(32).toString('base64');
const environments = {
  directory: () => ({ BACKUP_ENCRYPTION_KEY: key, BACKUP_LOCAL_DIR: join(root, 'store') }),
  s3: () => ({
    BACKUP_ENCRYPTION_KEY: key, BACKUP_S3_ENDPOINT: fake.endpoint, BACKUP_S3_BUCKET: 'backups',
    BACKUP_S3_ACCESS_KEY_ID: 'test', BACKUP_S3_SECRET_ACCESS_KEY: 'test',
  }),
};

describe.each(Object.keys(environments))('backups kept in a %s store', (kind) => {
  let settings;
  let store;
  let made;

  beforeAll(async () => {
    settings = backup.backupSettings(environments[kind]());
    store = backup.backupStore(settings);
    made = await backup.createBackup(source, settings, store);
  });
  afterAll(() => store.close());

  test('the stored file is encrypted and counts every table', async () => {
    expect(made.manifest.counts).toEqual({ 'pgboss.job': 2, 'public.empty_table': 0, 'public.notes': 5000 });
    const path = join(root, `${kind}-copy`);
    await store.get(made.name, path);
    const bytes = await readFile(path);
    expect(bytes.subarray(0, 4).toString()).toBe('CBK1');
    expect(bytes.includes('ghi chú')).toBe(false);
    expect(bytes.includes('public.notes')).toBe(false);
  });

  test('restores into an empty database with the same rows', async () => {
    const target = await createDatabase();
    const done = await backup.restoreBackup('latest', target, settings, store, source);
    expect(done.name).toBe(made.name);
    const [row] = await using(target, (client) => client.$queryRawUnsafe('SELECT count(*)::int AS rows, max(body) AS body FROM notes'));
    expect(row.rows).toBe(5000);
    expect(row.body).toContain('ghi chú bí mật');
    await expect(backup.restoreBackup('latest', target, settings, store, source)).rejects.toThrow('đã có dữ liệu');
  });

  test('verifies by restoring into a database it makes and drops', async () => {
    await backup.verifyBackup('latest', source, settings, store);
    const left = await server.$queryRawUnsafe(`SELECT 1 FROM pg_database WHERE datname LIKE 'campaign\\_verify\\_%'`);
    expect(left).toHaveLength(0);
  });

  test('refuses the database in use, however its address is written', async () => {
    await expect(backup.restoreBackup('latest', source, settings, store, source)).rejects.toThrow('đang dùng');
    const other = new URL(source);
    other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    await expect(backup.assertRestoreTarget(other.toString(), source)).rejects.toThrow('đang dùng');
  });

  test('fails loudly on a wrong key or a changed byte', async () => {
    const target = await createDatabase();
    const wrong = { ...settings, key: randomBytes(32) };
    await expect(backup.restoreBackup('latest', target, wrong, store)).rejects.toThrow('Không giải mã được');
    const damaged = { ...store, get: async (name, path) => {
      await store.get(name, path);
      const bytes = await readFile(path);
      bytes[bytes.length - 40] ^= 1;
      await writeFile(path, bytes);
    }, list: () => store.list(), put: (name, path) => store.put(name, path) };
    await expect(backup.restoreBackup('latest', target, settings, damaged)).rejects.toThrow('Không giải mã được');
  });
});

test('a failed dump leaves nothing behind and prunes nothing', async () => {
  const settings = backup.backupSettings({ BACKUP_ENCRYPTION_KEY: key, BACKUP_LOCAL_DIR: join(root, 'failing') });
  const store = backup.backupStore(settings);
  const previous = process.env.PG_BIN_DIR;
  process.env.PG_BIN_DIR = join(root, 'no-such-bin');
  try {
    await expect(backup.createBackup(source, settings, store)).rejects.toThrow('Không tìm thấy pg_dump');
    expect(await backup.listBackups(store)).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.PG_BIN_DIR; else process.env.PG_BIN_DIR = previous;
  }
});

test('retention removes what is older, never the newest, never other files', async () => {
  const directory = join(root, 'retention');
  const settings = backup.backupSettings({ BACKUP_ENCRYPTION_KEY: key, BACKUP_LOCAL_DIR: directory, BACKUP_RETENTION_DAYS: '7' });
  const store = backup.backupStore(settings);
  const file = join(root, 'blob');
  await writeFile(file, 'x');
  for (const stamp of ['20260101T000000Z', '20260105T000000Z', '20260120T000000Z']) await store.put(`db/app-${stamp}.dump.enc`, file);
  await store.put('db/keep-me.txt', file);
  expect(await backup.prune(store, settings.retentionDays, new Date('2026-01-22T00:00:00Z')))
    .toEqual(['db/app-20260105T000000Z.dump.enc', 'db/app-20260101T000000Z.dump.enc']);
  expect(await backup.prune(store, settings.retentionDays, new Date('2027-01-01T00:00:00Z'))).toEqual([]);
  expect((await readdir(join(directory, 'db'))).sort()).toEqual(['app-20260120T000000Z.dump.enc', 'keep-me.txt']);
});

test('the settings say which variable is missing', () => {
  expect(() => backup.backupSettings({})).toThrow('BACKUP_ENCRYPTION_KEY');
  expect(() => backup.backupSettings({ BACKUP_ENCRYPTION_KEY: key })).toThrow('Chưa có nơi lưu');
  expect(() => backup.backupSettings({ BACKUP_ENCRYPTION_KEY: key, BACKUP_S3_BUCKET: 'b' })).toThrow('BACKUP_S3_ENDPOINT');
});
