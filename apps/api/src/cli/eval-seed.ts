import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CoreModule } from '../core/core.module';
import { Database } from '../core/database';
import { defaultEvalCases } from '../modules/knowledge/eval-defaults';
import { KnowledgeModule } from '../modules/knowledge/knowledge.module';
import { TrialService } from '../modules/knowledge/trial.service';

/**
 * Adds the default sample posts that are missing (by name): `npm run eval:seed -w apps/api`. Safe to run again.
 * They are system data, not demo data: trials of knowledge drafts run on them.
 */
@Module({ imports: [CoreModule, KnowledgeModule] })
class SeedModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const database = app.get(Database);
    const admin = await database.user.findFirst({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (!admin) throw new Error('Chưa có tài khoản admin để ghi người tạo.');
    const existing = new Set((await database.evalCase.findMany({ where: { archivedAt: null }, select: { name: true } })).map((row) => row.name));
    let created = 0;
    for (const sample of defaultEvalCases) {
      if (existing.has(sample.name)) continue;
      await app.get(TrialService).createCase(sample, admin.id);
      created += 1;
    }
    console.log(`Bài mẫu: tạo mới ${created}, đã có ${defaultEvalCases.length - created}.`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
