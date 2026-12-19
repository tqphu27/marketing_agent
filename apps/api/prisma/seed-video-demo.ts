import 'reflect-metadata';
import { loadConfig } from '../src/core/config';
import { Database } from '../src/core/database';
import { AuditRepository, AuditService } from '../src/modules/audit/audit.service';
import { lockBrand } from '../src/modules/assistant/credit-balance';
import { VideoGenerator } from '../src/modules/assistant/video-generation';
import { VideoWorkflow } from '../src/modules/assistant/video-workflow';
import { addDays, vnDate } from '../src/modules/assistant/week';
import { JobsService } from '../src/modules/jobs/jobs.service';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service';
import { AiRouteService } from '../src/modules/knowledge/ai-routes';
import { ModelGateway } from '../src/modules/knowledge/model-gateway';
import { ScriptJudgeService } from '../src/modules/knowledge/script-judge';
import { VideoWriter } from '../src/modules/knowledge/video-writer';
import { SettingsRepository } from '../src/modules/settings/settings.repository';
import { SettingsService } from '../src/modules/settings/settings.service';
import { demoProfiles, seedProfile } from './seed-profiles';

const brandId = '62ab75fb-9ebc-4e08-b42a-8c0164d4a381';
const branchId = '29d95109-0f6b-4ad8-b24a-9d40e1fc89e3';
const ideaId = '006867f2-bd1e-44cd-994d-5146ae30d0ad';
const email = 'video-p0@demo.test';

async function main() {
  const config = { ...loadConfig(), WORKERS_ENABLED: false };
  const database = new Database(config);
  const jobs = new JobsService(config);
  const audit = new AuditService(new AuditRepository(database));
  const settings = new SettingsService(new SettingsRepository(database));
  const knowledge = new KnowledgeService(database, audit, settings);
  const model = new ModelGateway(config, database);
  const routes = new AiRouteService(database, audit, model, config);
  const writer = new VideoWriter(routes, model);
  const workflow = new VideoWorkflow(database, jobs, new VideoGenerator(), audit, knowledge, writer, new ScriptJudgeService(routes, model), settings, config);
  await jobs.onModuleInit();
  try {
    await database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const owner = await tx.user.upsert({ where: { email }, update: {}, create: { email, name: 'Chị Mai', role: 'brand_owner' } });
      await tx.brand.upsert({
        where: { id: brandId }, update: {},
        create: { id: brandId, name: 'Bếp Mộc (P0)', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } },
      });
      await tx.branch.upsert({
        where: { id: branchId }, update: { areaCode: 'hcm' },
        create: { id: branchId, brandId, name: 'Bếp Mộc', address: '24 Nguyễn Thiện Thuật, TP. Hồ Chí Minh', areaCode: 'hcm' },
      });
      const menu = await tx.menuItem.upsert({
        where: { brandId_name: { brandId, name: 'Bánh cuốn nóng' } }, update: {},
        create: { brandId, name: 'Bánh cuốn nóng', priceVnd: 39000 },
      });
      await seedProfile(tx, brandId, demoProfiles.bepMoc, owner.id);
      await tx.contentIdea.upsert({
        where: { id: ideaId }, update: {},
        create: {
          id: ideaId, brandId, branchId, menuItemId: menu.id, topic: 'Vì sao Bếp Mộc tráng bánh theo mẻ nhỏ?',
          keyMessage: 'Bếp Mộc tráng bánh theo mẻ nhỏ để bánh tới bàn vẫn nóng.', personaName: 'Mai, chủ Bếp Mộc',
          materialKey: 'banh-cuon.me-nho', scheduledAt: new Date(`${addDays(vnDate(new Date()), 1)}T07:30:00+07:00`), credits: 10,
        },
      });
      if (!await tx.creditLedger.count({ where: { accountId: brandId } })) {
        await tx.creditLedger.create({ data: { accountId: brandId, type: 'topup', credits: 100, balanceAfter: 100, note: 'Credit mẫu P0' } });
      }
      await workflow.enqueue(tx, brandId, ideaId, 'plan_draft');
    });
    console.log(`Dữ liệu mẫu đã sẵn sàng. Đăng nhập ${email} để duyệt kế hoạch trong chat.`);
  } finally {
    await jobs.onModuleDestroy();
    await database.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
