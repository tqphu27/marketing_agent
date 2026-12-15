import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { knowledgeDocumentSchema } from '@campaign/shared';
import { CoreModule } from '../core/core.module';
import { Database } from '../core/database';
import { KnowledgeModule } from '../modules/knowledge/knowledge.module';
import { KnowledgeService } from '../modules/knowledge/knowledge.service';

/**
 * Loads a document's knowledge items as drafts: `npm run knowledge:import -w apps/api -- <file.json>`.
 * The file is `{ "items": [...] }` in the import shape; it stays outside the repo when the document is a third party's.
 * Safe to run again. Nothing is published: an admin approves each module on the knowledge page.
 */
@Module({ imports: [CoreModule, KnowledgeModule] })
class ImportModule {}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Cách dùng: npm run knowledge:import -w apps/api -- <file.json>');
  const parsed = knowledgeDocumentSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 20)) console.error(`${issue.path.join('.')}: ${issue.message}`);
    process.exitCode = 1;
    return;
  }
  const app = await NestFactory.createApplicationContext(ImportModule, { logger: ['error', 'warn'] });
  try {
    const admin = await app.get(Database).user.findFirst({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
    if (!admin) throw new Error('Chưa có tài khoản admin để ghi người nạp.');
    const result = await app.get(KnowledgeService).syncDrafts(parsed.data.items, admin.id);
    console.log(`Nạp ${parsed.data.items.length} mục (người nạp: ${admin.name}): tạo mới ${result.created}, cập nhật ${result.updated}, không đổi ${result.unchanged}. Mọi mục ở bản nháp.`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  const details = (error as { details?: { path: string; message: string }[] }).details;
  console.error(error instanceof Error ? error.message : error);
  for (const detail of details ?? []) console.error(`  ${detail.path}: ${detail.message}`);
  process.exitCode = 1;
});
