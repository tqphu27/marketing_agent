import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, readdir, rm, stat, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { putNewObject, s3Client, type S3Settings } from '../integrations/s3';

/**
 * Encrypted Postgres backups. One file per run: `CBK1`, a 12-byte IV, AES-256-GCM of (a manifest of row counts and
 * then a `pg_dump -Fc` archive), and the 16-byte tag. The counts are taken in the same snapshot as the dump, so a
 * restore can be compared row for row.
 */
const MAGIC = Buffer.from('CBK1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = 'db/';
const NAME = /^db\/[a-z0-9_-]+-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump\.enc$/i;

const optional = z.string().optional().transform((value) => value?.trim() || undefined);
const schema = z.object({
  BACKUP_ENCRYPTION_KEY: z.string().trim().regex(/^[A-Za-z0-9+/]{43}=$/, 'base64 của 32 byte, tạo bằng `openssl rand -base64 32`'),
  BACKUP_LOCAL_DIR: optional,
  BACKUP_S3_ENDPOINT: optional,
  BACKUP_S3_REGION: z.string().optional().transform((value) => value?.trim() || 'auto'),
  BACKUP_S3_BUCKET: optional,
  BACKUP_S3_ACCESS_KEY_ID: optional,
  BACKUP_S3_SECRET_ACCESS_KEY: optional,
  BACKUP_RETENTION_DAYS: z.preprocess((value) => value === '' ? undefined : value, z.coerce.number().int().min(1).default(30)),
}).superRefine((env, ctx) => {
  const keys = ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY'] as const;
  const s3 = keys.some((key) => env[key]);
  if (s3 && env.BACKUP_LOCAL_DIR) ctx.addIssue({ code: 'custom', path: ['BACKUP_LOCAL_DIR'], message: 'Chọn một nơi lưu: BACKUP_S3_* hoặc BACKUP_LOCAL_DIR.' });
  if (s3) for (const key of keys) if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'thiếu' });
  if (!s3 && !env.BACKUP_LOCAL_DIR) ctx.addIssue({ code: 'custom', path: ['BACKUP_S3_BUCKET'], message: 'Chưa có nơi lưu: điền BACKUP_S3_* hoặc BACKUP_LOCAL_DIR.' });
});

export function backupSettings(env: NodeJS.ProcessEnv) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Cấu hình sao lưu chưa đúng: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} (${issue.message})`).join('; ')}`);
  }
  const data = parsed.data;
  const s3: S3Settings | null = data.BACKUP_LOCAL_DIR ? null : {
    endpoint: data.BACKUP_S3_ENDPOINT!, region: data.BACKUP_S3_REGION, bucket: data.BACKUP_S3_BUCKET!,
    accessKeyId: data.BACKUP_S3_ACCESS_KEY_ID!, secretAccessKey: data.BACKUP_S3_SECRET_ACCESS_KEY!,
  };
  return { key: Buffer.from(data.BACKUP_ENCRYPTION_KEY, 'base64'), retentionDays: data.BACKUP_RETENTION_DAYS, directory: data.BACKUP_LOCAL_DIR, s3 };
}

export type BackupSettings = ReturnType<typeof backupSettings>;

export interface BackupStore {
  put(name: string, path: string): Promise<void>;
  get(name: string, path: string): Promise<void>;
  list(): Promise<string[]>;
  remove(name: string): Promise<void>;
  close(): void;
}

class DirectoryStore implements BackupStore {
  constructor(private readonly root: string) {}

  async put(name: string, path: string) {
    await mkdir(join(this.root, PREFIX), { recursive: true, mode: 0o700 });
    await copyFile(path, join(this.root, name), constants.COPYFILE_EXCL);
  }

  async get(name: string, path: string) {
    await copyFile(join(this.root, name), path);
  }

  async list() {
    const files = await readdir(join(this.root, PREFIX)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return files.map((file) => PREFIX + file);
  }

  async remove(name: string) {
    await unlink(join(this.root, name));
  }

  close() {}
}

class S3Store implements BackupStore {
  private readonly client: S3Client;

  constructor(private readonly settings: S3Settings) {
    this.client = s3Client(settings);
  }

  async put(name: string, path: string) {
    const { size } = await stat(path);
    if (!await putNewObject(this.client, this.settings.bucket, name, path, size, 'application/octet-stream')) {
      throw new Error(`Nơi lưu đã có bản sao tên ${name}.`);
    }
  }

  async get(name: string, path: string) {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: name }));
    await pipeline(response.Body as Readable, createWriteStream(path, { mode: 0o600 }));
  }

  async list() {
    const names: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.settings.bucket, Prefix: PREFIX, ContinuationToken: token }));
      names.push(...(page.Contents ?? []).flatMap((object) => object.Key ?? []));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return names;
  }

  async remove(name: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.settings.bucket, Key: name }));
  }

  close() {
    this.client.destroy();
  }
}

export function backupStore(settings: BackupSettings): BackupStore {
  return settings.s3 ? new S3Store(settings.s3) : new DirectoryStore(resolve(settings.directory!));
}

/** The names that are backups, newest first. */
export async function listBackups(store: BackupStore) {
  const stamp = (name: string) => NAME.exec(name)!.slice(1).join('');
  return (await store.list()).filter((name) => NAME.test(name)).sort((a, b) => stamp(b).localeCompare(stamp(a)));
}

async function findBackup(store: BackupStore, wanted: string) {
  const names = await listBackups(store);
  const name = wanted === 'latest' ? names[0] : names.find((item) => item === wanted || item === PREFIX + wanted);
  if (!name) throw new Error(wanted === 'latest' ? 'Chưa có bản sao lưu nào.' : `Không có bản sao lưu tên ${wanted}.`);
  return name;
}

/** Older than the retention period goes, except the newest one, which stays however old it is. */
export async function prune(store: BackupStore, retentionDays: number, now = new Date()) {
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  const removed: string[] = [];
  for (const name of (await listBackups(store)).slice(1)) {
    const [, y, mo, d, h, mi, s] = NAME.exec(name)!;
    if (Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!) < cutoff) {
      await store.remove(name);
      removed.push(name);
    }
  }
  return removed;
}

/** libpq variables for a connection URL, so the password never appears in the list of processes. */
export function pgEnvironment(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  const env: NodeJS.ProcessEnv = { ...process.env };
  const set = (name: string, value: string | null) => { if (value) env[name] = value; };
  set('PGHOST', url.searchParams.get('host') ?? decodeURIComponent(url.hostname.replace(/^\[|\]$/g, '')));
  set('PGPORT', url.port);
  set('PGUSER', decodeURIComponent(url.username));
  set('PGPASSWORD', decodeURIComponent(url.password));
  set('PGDATABASE', decodeURIComponent(url.pathname.slice(1)));
  for (const [parameter, name] of [['sslmode', 'PGSSLMODE'], ['sslrootcert', 'PGSSLROOTCERT'], ['sslcert', 'PGSSLCERT'], ['sslkey', 'PGSSLKEY']] as const) {
    set(name, url.searchParams.get(parameter));
  }
  return env;
}

export const pgBinary = (name: 'pg_dump' | 'pg_restore') => process.env.PG_BIN_DIR ? join(process.env.PG_BIN_DIR, name) : name;

/** Runs a Postgres tool and rejects with its own words when it fails. */
export function pgRun(name: 'pg_dump' | 'pg_restore', args: string[], env: NodeJS.ProcessEnv, output?: (stdout: Readable) => Promise<void>) {
  return new Promise<string>((done, fail) => {
    const child = spawn(pgBinary(name), args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let errors = '';
    child.stderr.on('data', (chunk) => { errors = (errors + String(chunk)).slice(-2_000); });
    const consumed = output ? output(child.stdout) : new Promise<void>((end) => {
      child.stdout.on('data', (chunk) => { if (text.length < 1_000_000) text += String(chunk); }).once('end', end);
    });
    consumed.catch((error) => { child.kill(); fail(error); });
    child.once('error', (error: NodeJS.ErrnoException) => fail(error.code === 'ENOENT'
      ? new Error(`Không tìm thấy ${name}. Cài công cụ PostgreSQL hoặc đặt PG_BIN_DIR.`) : error));
    child.once('close', (code) => {
      if (code !== 0) fail(new Error(`${name} thất bại (mã ${code}): ${errors.trim()}`));
      else consumed.then(() => done(text), fail);
    });
  });
}

export type RowCounts = Record<string, number>;
type Query = Pick<PrismaClient, '$queryRawUnsafe'>;

export async function rowCounts(client: Query): Promise<RowCounts> {
  const tables = await client.$queryRawUnsafe<{ name: string }[]>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1`,
  );
  const counts: RowCounts = {};
  for (const { name } of tables) {
    const [row] = await client.$queryRawUnsafe<{ rows: bigint }[]>(`SELECT count(*) AS rows FROM ${name}`);
    counts[name] = Number(row!.rows);
  }
  return counts;
}

interface Manifest { createdAt: string; database: string; counts: RowCounts }

async function encryptDump(databaseUrl: string, key: Buffer, path: string, now: Date): Promise<Manifest> {
  const client = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    return await client.$transaction(async (tx) => {
      const [row] = await tx.$queryRawUnsafe<{ snapshot: string }[]>('SELECT pg_export_snapshot() AS snapshot');
      const manifest: Manifest = {
        createdAt: now.toISOString(), database: decodeURIComponent(new URL(databaseUrl).pathname.slice(1)), counts: await rowCounts(tx),
      };
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const header = Buffer.from(JSON.stringify(manifest));
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.length);
      const file = createWriteStream(path, { mode: 0o600, flags: 'wx' });
      file.write(Buffer.concat([MAGIC, iv, cipher.update(Buffer.concat([length, header]))]));
      await pgRun('pg_dump', ['--format=custom', '--compress=9', `--snapshot=${row!.snapshot}`], pgEnvironment(databaseUrl),
        (stdout) => pipeline(stdout, cipher, file, { end: false }).then(() => undefined));
      await new Promise<void>((done, fail) => file.once('error', fail).end(cipher.getAuthTag(), () => done()));
      return manifest;
      // The snapshot lives as long as this transaction, so it stays open while pg_dump reads.
    }, { isolationLevel: 'RepeatableRead', timeout: 6 * 3_600_000, maxWait: 30_000 });
  } finally {
    await client.$disconnect();
  }
}

/** Decrypts into `directory`. Throws when the key is wrong or a single byte has changed. */
async function decrypt(path: string, key: Buffer, directory: string) {
  const { size } = await stat(path);
  const head = Buffer.alloc(MAGIC.length + IV_BYTES);
  const tag = Buffer.alloc(TAG_BYTES);
  const handle = await open(path, 'r');
  try {
    await handle.read(head, 0, head.length, 0);
    await handle.read(tag, 0, TAG_BYTES, Math.max(0, size - TAG_BYTES));
  } finally {
    await handle.close();
  }
  if (size <= head.length + TAG_BYTES || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Tệp này không phải bản sao lưu.');
  const decipher = createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  const plain = join(directory, 'plain');
  try {
    await pipeline(createReadStream(path, { start: head.length, end: size - TAG_BYTES - 1 }), decipher, createWriteStream(plain, { mode: 0o600 }));
  } catch {
    throw new Error('Không giải mã được: sai BACKUP_ENCRYPTION_KEY hoặc bản sao đã hỏng.');
  }
  const reader = await open(plain, 'r');
  let manifest: Manifest;
  let offset: number;
  try {
    const length = Buffer.alloc(4);
    await reader.read(length, 0, 4, 0);
    const header = Buffer.alloc(length.readUInt32BE());
    await reader.read(header, 0, header.length, 4);
    manifest = JSON.parse(header.toString()) as Manifest;
    offset = 4 + header.length;
  } finally {
    await reader.close();
  }
  const dump = join(directory, 'dump');
  await pipeline(createReadStream(plain, { start: offset }), createWriteStream(dump, { mode: 0o600 }));
  await unlink(plain);
  return { manifest, dump };
}

async function sha256(path: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function withTemporary<T>(run: (directory: string) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), 'campaign-backup-'));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Dump, encrypt, upload, then read the stored copy back and check it before any old one is removed.
 * A failure at any step throws and leaves every earlier backup where it was.
 */
export function createBackup(databaseUrl: string, settings: BackupSettings, store: BackupStore, now = new Date()) {
  return withTemporary(async (directory) => {
    const database = decodeURIComponent(new URL(databaseUrl).pathname.slice(1)).replace(/[^a-z0-9_-]/gi, '_');
    const name = `${PREFIX}${database}-${now.toISOString().replace(/\.\d{3}/, '').replace(/[-:]/g, '')}.dump.enc`;
    const local = join(directory, 'backup');
    const manifest = await encryptDump(databaseUrl, settings.key, local, now);
    await store.put(name, local);
    const stored = join(directory, 'stored');
    await store.get(name, stored);
    if (await sha256(stored) !== await sha256(local)) throw new Error(`Bản đã lưu ${name} không khớp với bản vừa tạo.`);
    const { dump } = await decrypt(stored, settings.key, directory);
    await pgRun('pg_restore', ['--list', dump], process.env);
    const removed = await prune(store, settings.retentionDays, now);
    return { name, bytes: (await stat(local)).size, manifest, removed };
  });
}

const sameAddress = (a: string, b: string) => {
  const address = (value: string) => {
    const env = pgEnvironment(value);
    const host = ['localhost', '127.0.0.1', '::1'].includes(env.PGHOST ?? '') ? 'localhost' : env.PGHOST;
    return `${host}:${env.PGPORT || '5432'}/${env.PGDATABASE}`;
  };
  return address(a) === address(b);
};

async function identity(client: Query) {
  const [row] = await client.$queryRawUnsafe<{ id: string }[]>(`SELECT current_database() || '@' || pg_postmaster_start_time()::text AS id`);
  return row!.id;
}

/** A restore only ever goes into an empty database that is not the one in use. */
export async function assertRestoreTarget(target: string, inUse?: string) {
  const refuse = () => { throw new Error('Từ chối: database đích là database đang dùng (DATABASE_URL). Khôi phục vào một database khác, trống.'); };
  if (inUse && sameAddress(target, inUse)) refuse();
  const client = new PrismaClient({ datasourceUrl: target });
  try {
    // Two spellings of one server: ask the servers themselves. An unreachable database in use is not in the way.
    if (inUse) {
      const live = new PrismaClient({ datasourceUrl: inUse });
      const current = await identity(live).catch(() => null).finally(() => live.$disconnect());
      if (current && current === await identity(client)) refuse();
    }
    const [row] = await client.$queryRawUnsafe<{ objects: bigint }[]>(
      `SELECT count(*) AS objects FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'`,
    );
    if (Number(row!.objects) > 0) throw new Error('Từ chối: database đích đã có dữ liệu. Tạo một database trống (createdb) rồi chạy lại.');
  } finally {
    await client.$disconnect();
  }
}

export function compareCounts(expected: RowCounts, actual: RowCounts) {
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()
    .filter((table) => expected[table] !== actual[table])
    .map((table) => `${table}: bản sao ${expected[table] ?? 'không có'}, sau khôi phục ${actual[table] ?? 'không có'}`);
}

export function restoreBackup(wanted: string, target: string, settings: BackupSettings, store: BackupStore, inUse?: string) {
  return withTemporary(async (directory) => {
    await assertRestoreTarget(target, inUse);
    const name = await findBackup(store, wanted);
    const stored = join(directory, 'stored');
    await store.get(name, stored);
    const { manifest, dump } = await decrypt(stored, settings.key, directory);
    const env = pgEnvironment(target);
    await pgRun('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', `--dbname=${env.PGDATABASE}`, dump], env);
    const client = new PrismaClient({ datasourceUrl: target });
    try {
      const differences = compareCounts(manifest.counts, await rowCounts(client));
      if (differences.length) throw new Error(`Số dòng không khớp sau khi khôi phục ${name}:\n${differences.join('\n')}`);
    } finally {
      await client.$disconnect();
    }
    return { name, manifest };
  });
}

/** The whole proof: restore into a database made for the purpose, compare the counts, drop it. Needs CREATEDB. */
export async function verifyBackup(wanted: string, serverUrl: string, settings: BackupSettings, store: BackupStore) {
  const database = `campaign_verify_${randomBytes(6).toString('hex')}`;
  const server = new PrismaClient({ datasourceUrl: serverUrl });
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  try {
    await server.$executeRawUnsafe(`CREATE DATABASE ${database}`);
    try {
      return await restoreBackup(wanted, url.toString(), settings, store);
    } finally {
      await server.$executeRawUnsafe(`DROP DATABASE ${database} WITH (FORCE)`);
    }
  } finally {
    await server.$disconnect();
  }
}
