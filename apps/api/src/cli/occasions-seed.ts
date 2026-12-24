import 'reflect-metadata';
import { loadConfig } from '../core/config';
import { Database } from '../core/database';
import { seedOccasions } from '../modules/occasions/vietnam-occasions';

/**
 * Loads the common Vietnamese occasions: `npm run occasions:seed -w apps/api`. Safe to run again; it never touches an
 * occasion already there. They are real shared data, not demo data.
 */
async function main() {
  const database = new Database(loadConfig());
  try {
    const { created, skipped } = await seedOccasions(database);
    console.log(`Dịp và mùa vụ: thêm ${created}, giữ nguyên hoặc bỏ qua ${skipped}.`);
  } finally {
    await database.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
