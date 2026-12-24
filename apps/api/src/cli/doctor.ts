import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { checkConfig, type Config } from '../core/config';
import { parseDsn } from '../integrations/error-reporter';
import { S3StorageProvider, s3StorageSettings } from '../integrations/storage';
import { backupSettings, backupStore, listBackups, pgBinary } from './backup-core';

/**
 * `npm run doctor`: says what is missing or wrong before or after a deploy. It names variables and never prints a
 * value: errors from the database or the storage service are reduced to their code, since they can quote addresses.
 */
let failures = 0;
const ok = (text: string) => console.log(`  ✓ ${text}`);
const warn = (text: string) => console.log(`  ! ${text}`);
const bad = (text: string) => { failures += 1; console.log(`  ✗ ${text}`); };
const reason = (error: unknown) => {
  const { code, errorCode, name } = error as { code?: string; errorCode?: string; name?: string };
  return code ?? errorCode ?? name ?? 'lỗi không rõ';
};

async function database(config: Config) {
  const client = new PrismaClient({ datasourceUrl: config.DATABASE_URL, log: [] });
  try {
    const [server] = await client.$queryRawUnsafe<{ version: string }[]>(`SELECT current_setting('server_version_num') AS version`);
    ok('Kết nối được database.');
    const applied = await client.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    ).catch(() => []);
    const names = new Set(applied.map((row) => row.migration_name));
    const folder = resolve(__dirname, '../../prisma/migrations');
    const waiting = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !names.has(entry.name)).length;
    if (waiting) bad(`Còn ${waiting} migration chưa chạy: npm run db:migrate`);
    else ok('Migration đã chạy đủ.');
    return Math.floor(Number(server!.version) / 10_000);
  } catch (error) {
    bad(`Không kết nối được database (DATABASE_URL): ${reason(error)}`);
    return undefined;
  } finally {
    await client.$disconnect();
  }
}

async function storage(config: Config) {
  if (config.STORAGE_DRIVER === 'local') {
    if (config.NODE_ENV === 'production') warn('STORAGE_DRIVER=local: ảnh và video mất theo máy chủ. Nên dùng s3.');
    const directory = resolve(config.STORAGE_LOCAL_DIR);
    try {
      await access(directory, constants.W_OK);
      ok('Thư mục STORAGE_LOCAL_DIR ghi được.');
    } catch {
      warn('Chưa thấy thư mục STORAGE_LOCAL_DIR; API sẽ tạo khi có tệp đầu tiên.');
    }
    return;
  }
  const provider = new S3StorageProvider(s3StorageSettings(config));
  const key = `doctor-${randomUUID()}`;
  const bytes = Buffer.from('%PDF-1.4 doctor');
  try {
    await provider.write(key, Readable.from([bytes]), { size: bytes.length, mime: 'application/pdf' });
    if (!await provider.exists(key, bytes.length)) throw new Error('not found');
    await provider.remove(key);
    ok('Bucket S3: ghi, đọc thông tin và xoá được.');
  } catch (error) {
    bad(`Bucket S3 (STORAGE_S3_*) chưa dùng được: ${reason(error)}`);
  } finally {
    provider.onModuleDestroy();
  }
}

async function backups(serverVersion: number | undefined) {
  try {
    const version = (await promisify(execFile)(pgBinary('pg_dump'), ['--version'])).stdout;
    const major = Number(/(\d+)(\.\d+)?/.exec(version)?.[1]);
    if (serverVersion && major < serverVersion) bad(`pg_dump bản ${major} cũ hơn máy chủ Postgres bản ${serverVersion}: đặt PG_BIN_DIR.`);
    else ok(`pg_dump bản ${major}.`);
  } catch {
    bad('Không chạy được pg_dump: cài công cụ PostgreSQL hoặc đặt PG_BIN_DIR.');
  }
  let settings: ReturnType<typeof backupSettings>;
  try {
    settings = backupSettings(process.env);
  } catch (error) {
    bad((error as Error).message);
    return;
  }
  const store = backupStore(settings);
  try {
    const [latest] = await listBackups(store);
    if (!latest) warn('Nơi lưu dùng được nhưng chưa có bản sao nào: npm run db:backup');
    else ok(`Bản sao mới nhất: ${latest}`);
    if (settings.directory) warn('Bản sao đang lưu vào thư mục: phải nằm trên ổ khác máy chủ database.');
  } catch (error) {
    bad(`Không đọc được nơi lưu bản sao: ${reason(error)}`);
  } finally {
    store.close();
  }
}

function settings(config: Config) {
  const production = config.NODE_ENV === 'production';
  if (/replace-with|^(.)\1+$/.test(config.SESSION_SECRET)) (production ? bad : warn)('SESSION_SECRET vẫn là giá trị mẫu.');
  if (production) {
    for (const name of ['WEB_ORIGIN', 'API_ORIGIN'] as const) if (!config[name].startsWith('https://')) bad(`${name} phải là https.`);
  }
  if (!config.WORKERS_ENABLED) warn('WORKERS_ENABLED=false: tiến trình này không chạy việc nền.');
  if (!config.ANTHROPIC_API_KEY && !config.OPENAI_API_KEY && !config.GOOGLE_GENERATIVE_AI_API_KEY) warn('Chưa có khoá mô hình nào: bài được viết theo khung.');
  if (!config.KEY_ENCRYPTION_SECRET) warn('Chưa có KEY_ENCRYPTION_SECRET: thương hiệu không lưu được khoá riêng.');
  if (!config.SENTRY_DSN) warn('Chưa có SENTRY_DSN: lỗi chỉ nằm trong log, không ai được báo.');
  else {
    try {
      parseDsn(config.SENTRY_DSN);
      ok('SENTRY_DSN đúng dạng (chưa gửi thử).');
    } catch {
      bad('SENTRY_DSN phải có dạng https://khoá@máy-chủ/mã-dự-án.');
    }
  }
}

async function main() {
  console.log('Cấu hình');
  const parsed = checkConfig(process.env);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) bad(`${issue.path.join('.')}: ${process.env[String(issue.path[0])] ? 'không hợp lệ' : 'thiếu'}`);
    process.exitCode = 1;
    return;
  }
  ok('Các biến bắt buộc đã có và đúng dạng.');
  settings(parsed.data);
  console.log('Database');
  const version = await database(parsed.data);
  console.log(`Kho file (${parsed.data.STORAGE_DRIVER})`);
  await storage(parsed.data);
  console.log('Sao lưu');
  await backups(version);
  console.log(failures ? `Có ${failures} chỗ cần sửa.` : 'Không thấy lỗi.');
  if (failures) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`doctor dừng giữa chừng: ${reason(error)}`);
  process.exitCode = 1;
});
