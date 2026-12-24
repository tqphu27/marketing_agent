import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { checkConfig } from '../core/config';
import { S3StorageProvider, s3StorageSettings, type StorageProvider } from '../integrations/storage';

/**
 * Copies the files of the local driver to S3: `npm run storage:migrate -w apps/api [-- --dry-run]`.
 * The database is the list of files. Safe to run again: what is already there with the right size is skipped, nothing
 * stored is overwritten and no local file is deleted. Run it before and again right after switching STORAGE_DRIVER.
 */
export async function migrateFiles(
  database: Pick<PrismaClient, 'file'>, target: StorageProvider, root: string, dryRun: boolean,
) {
  const count = { copied: 0, present: 0, notUploaded: 0, missing: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const files = await database.file.findMany({
      take: 200, orderBy: { id: 'asc' }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: { id: true, storageKey: true, mime: true, size: true, status: true },
    });
    if (!files.length) return count;
    cursor = files[files.length - 1]!.id;
    for (const file of files) {
      try {
        if (await target.exists(file.storageKey, file.size)) { count.present += 1; continue; }
        const path = join(root, file.storageKey);
        const local = await stat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (!local) {
          // A pending row with no bytes is an upload that never happened; a ready one has lost its file.
          if (file.status === 'ready') { count.missing += 1; console.error(`Thiếu trên đĩa: tệp ${file.id}`); }
          else count.notUploaded += 1;
          continue;
        }
        if (!dryRun) await target.write(file.storageKey, createReadStream(path), file);
        count.copied += 1;
      } catch (error) {
        count.failed += 1;
        console.error(`Không chuyển được tệp ${file.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--dry-run')) throw new Error('Cách dùng: npm run storage:migrate -w apps/api -- [--dry-run]');
  const dryRun = args.includes('--dry-run');
  const parsed = checkConfig({ ...process.env, STORAGE_DRIVER: 's3' });
  if (!parsed.success) throw new Error(`Cấu hình thiếu hoặc không hợp lệ: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  const root = resolve(config.STORAGE_LOCAL_DIR);
  if (!(await stat(root).catch(() => null))?.isDirectory()) throw new Error('Không thấy thư mục STORAGE_LOCAL_DIR. Đường dẫn tương đối tính từ apps/api.');

  const database = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
  const target = new S3StorageProvider(s3StorageSettings(config));
  let count: Awaited<ReturnType<typeof migrateFiles>>;
  try {
    count = await migrateFiles(database, target, root, dryRun);
  } finally {
    target.onModuleDestroy();
    await database.$disconnect();
  }
  console.log(`${dryRun ? 'Xem trước, chưa chép gì. Sẽ chép' : 'Đã chép'} ${count.copied}; đã có sẵn ${count.present}; chưa từng tải lên ${count.notUploaded}; thiếu trên đĩa ${count.missing}; lỗi ${count.failed}. Tệp gốc giữ nguyên.`);
  if (count.missing || count.failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
