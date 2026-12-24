import { errorReporter } from '../integrations/error-reporter';
import { backupSettings, backupStore, createBackup, listBackups, restoreBackup, verifyBackup } from './backup-core';

const usage = `Cách dùng (trong thư mục gốc):
  npm run db:backup                      tạo một bản sao lưu, tự kiểm tra, xoá bản quá hạn
  npm run db:backup:list                 liệt kê các bản đang có
  npm run db:backup:verify -- [tên]      khôi phục thử vào database tạm rồi so số dòng (mặc định bản mới nhất)
  npm run db:restore -- <tên|latest>     khôi phục vào database trống ở RESTORE_DATABASE_URL`;

async function main() {
  const [command = 'create', name, extra] = process.argv.slice(2);
  if (!['create', 'list', 'verify', 'restore'].includes(command) || extra || (command === 'restore' && !name)) throw new Error(usage);
  const settings = backupSettings(process.env);
  const store = backupStore(settings);
  const databaseUrl = process.env.DATABASE_URL;
  try {
    if (command === 'list') {
      for (const item of await listBackups(store)) console.log(item);
    } else if (command === 'restore') {
      const target = process.env.RESTORE_DATABASE_URL;
      if (!target) throw new Error('Đặt RESTORE_DATABASE_URL trỏ tới một database trống.');
      const done = await restoreBackup(name!, target, settings, store, databaseUrl);
      report(done.name, done.manifest.counts);
    } else {
      if (!databaseUrl) throw new Error('Thiếu DATABASE_URL.');
      if (command === 'create') {
        const done = await createBackup(databaseUrl, settings, store);
        console.log(`Đã sao lưu và kiểm tra ${done.name} (${(done.bytes / 1024 / 1024).toFixed(1)} MB).`);
        for (const removed of done.removed) console.log(`Đã xoá bản quá hạn ${removed}.`);
      } else {
        const done = await verifyBackup(name ?? 'latest', databaseUrl, settings, store);
        report(done.name, done.manifest.counts);
      }
    }
  } finally {
    store.close();
  }
}

function report(name: string, counts: Record<string, number>) {
  const rows = Object.values(counts).reduce((total, count) => total + count, 0);
  console.log(`Khôi phục ${name} thành công: ${Object.keys(counts).length} bảng, ${rows} dòng, khớp từng bảng.`);
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
  // A scheduled run that fails must reach someone; a refused restore is read by whoever typed it.
  if (['create', 'verify'].includes(process.argv[2] ?? 'create')) {
    errorReporter().capture(error, { source: 'backup' });
    await errorReporter().flush();
  }
});
