import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { knowledgeSlots, type ChatToolName, type SessionUser } from '@campaign/shared';
import { NestFactory } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { trialCases, type TrialCase } from './chat-trial-cases';

/**
 * Tries the owner's chat on made-up conversations with a real model, which costs money:
 * `npm run chat:trial -w apps/api -- --model openai/gpt-6.1-terra [--effort low] [--budget 1] [--only "Giao bài"]`.
 * Runs on the test database only, and starts no new case once the budget (US dollars) is spent.
 */
const option = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const changing: ChatToolName[] = ['de_xuat_nap_credit', 'tao_bai_moi', 'tu_len_bai', 'yeu_cau_sua', 'de_xuat_ghi_nho', 'hoi_tiep_ho_so', 'de_xuat_sua_ho_so', 'de_xuat_luu_chuyen', 'tao_ho_so_tu_link', 'de_xuat_doi_ngay', 'de_xuat_huy_bai', 'lap_ke_hoach_tuan', 'de_xuat_sua_dia_chi', 'bao_da_dang', 'gui_so_lieu'];
const demoBrand = 'f7f73a41-6a1a-40ba-b648-c956ee894e0b';

async function main() {
  const { DATABASE_URL, TEST_DATABASE_URL } = process.env;
  if (!TEST_DATABASE_URL || TEST_DATABASE_URL === DATABASE_URL) throw new Error('TEST_DATABASE_URL phải trỏ tới database kiểm thử riêng.');
  const [provider, model] = (option('model') ?? '').split('/');
  const effort = option('effort') ?? 'low';
  const budget = Number(option('budget') ?? 1);
  if (!provider || !model || !(budget > 0)) throw new Error('Cần --model <nhà cung cấp>/<mô hình>, và --budget lớn hơn 0.');
  // Set before the app reads its config: nothing below may touch the real database or start a worker.
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.WORKERS_ENABLED = 'false';
  const { AppModule } = await import('../app.module.js');
  const { Database } = await import('../core/database.js');
  const { ChatAgent } = await import('../modules/owner-chat/chat-agent.js');
  const { AssistantService } = await import('../modules/assistant/assistant.module.js');
  const { ChatMemory } = await import('../modules/owner-chat/chat-memory.js');
  const { findSubject } = await import('../modules/owner-chat/chat-subject.js');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const db = app.get(Database);
  const agent = app.get(ChatAgent, { strict: false });
  const memory = app.get(ChatMemory, { strict: false });
  const assistant = app.get(AssistantService, { strict: false });
  const brandIds: string[] = [];

  async function shop(sample: TrialCase) {
    const setup = sample.setup ?? {};
    const source = await db.brand.findUnique({ where: { id: demoBrand }, include: { branches: { orderBy: { id: 'asc' } }, menuItems: true, brandMaterials: true, answers: { where: { status: 'confirmed' } } } });
    if (!source?.answers.length) throw new Error('DB test chưa có hồ sơ mẫu. Chạy npm run db:seed:test trước.');
    const voice = await db.knowledgeItem.findFirst({ where: { brandId: demoBrand, key: knowledgeSlots.brandVoice, status: 'published' } });
    const owner = await db.user.create({ data: { name: 'Minh Anh', email: `${randomUUID()}@chat-trial.test`, role: 'brand_owner' } });
    const members = { create: { userId: owner.id, role: 'brand_owner' as const } };
    const brand = await db.brand.create({ data: {
      name: source.name, industry: source.industry, subIndustry: source.subIndustry, channelType: source.channelType, members,
      branches: { create: source.branches.slice(0, setup.bothBranches ? 2 : 1).map(({ name, address, areaCode }) => ({ name, address, areaCode })) },
      menuItems: { create: source.menuItems.map(({ name, kind, priceVnd, note }) => ({ name, kind, priceVnd, note })) },
      brandMaterials: { create: source.brandMaterials.map(({ key, text }) => ({ key, text, confirmedById: owner.id })) },
      answers: { create: source.answers.filter((row) => !setup.without?.some((field) => field === row.field)).map(({ field, text }) => ({ field, text, status: 'confirmed', confirmedAt: new Date(), confirmedById: owner.id })) },
    } });
    const brandId = brand.id;
    brandIds.push(brandId);
    if (voice) await db.knowledgeItem.create({ data: { scope: `brand:${brandId}`, level: 'brand', brandId, kind: 'voice', key: voice.key, version: 1, title: voice.title, payload: voice.payload as Prisma.InputJsonValue, status: 'published', publishedAt: new Date(), publishedById: owner.id } });
    if (setup.otherBrand) await db.brand.create({ data: { name: 'Cà phê Bờ Hiên', industry: 'fnb', members, menuItems: { create: { name: 'Cà phê muối', priceVnd: 35000 } } } });
    await db.creditLedger.create({ data: { accountId: brandId, type: 'topup', credits: 100, balanceAfter: 100 } });
    await db.aiRoute.create({ data: { task: 'chat_reply', scopeKey: brandId, brandId, provider, model, effort, updatedById: owner.id } });
    await db.chatLimit.create({ data: { scopeKey: brandId, brandId, dailyTokenCap: 1_000_000, maxToolSteps: 8, updatedById: owner.id } });

    const expiresAt = new Date(Date.now() + 2 * 86_400_000);
    let chip: string | null = null;
    if (setup.waitingPosts) {
      const { weekStartOf } = await import('../modules/assistant/week.js');
      const plan = await db.plan.create({ data: { brandId, weekStart: new Date(`${weekStartOf(new Date())}T00:00:00Z`), status: 'approved' } });
      for (const topic of setup.waitingPosts) {
        const item = await db.planItem.create({ data: { brandId, planId: plan.id, type: 'video', channel: 'tiktok', topic, scheduledAt: new Date(Date.now() + 86_400_000), status: 'approved' } });
        const content = await db.content.create({ data: { brandId, planItemId: item.id, status: setup.postStatus ?? 'review', ...(setup.postStatus === 'posted' ? { postedAt: new Date(Date.now() - 30 * 3_600_000) } : {}), caption: `${topic}. Sáng nay quán mở từ sớm, mời cả nhà ghé ăn sáng.` } });
        if (!setup.postStatus) await db.actionCard.create({ data: { brandId, kind: 'asset_review', expiresAt, payload: { title: `Video "${topic}"`, body: { contentId: content.id, caption: content.caption, checks: [], revisionsLeft: 2 } } } });
        if (topic === setup.chip) chip = item.id;
      }
    }
    if (setup.draftingWeek) {
      const { addDays, weekStartOf } = await import('../modules/assistant/week.js');
      await db.weekDraft.create({ data: { brandId, weekStart: new Date(`${addDays(weekStartOf(new Date()), 7)}T00:00:00Z`), count: 3, requestedById: owner.id } });
    }
    if (setup.questionCard) await db.actionCard.create({ data: { brandId, kind: 'question', expiresAt, payload: { title: 'Hồ sơ', body: { ...setup.questionCard, options: [] } } } });
    const start = Date.now() - 3_600_000;
    for (const [index, row] of (sample.history ?? []).entries()) {
      await db.chatMessage.create({ data: { brandId, role: row.role, text: row.text, authorId: row.role === 'user' ? owner.id : null, createdAt: new Date(start - (row.daysAgo ?? 0) * 86_400_000 + index * 1000) } });
    }
    if (sample.remember) {
      await memory.compact(brandId);
      const notes = await memory.read(brandId);
      console.log(`\n[${sample.name}] ${notes.rows.length} tin còn nguyên văn. ${notes.summary ?? 'Không có ghi chú.'}`);
    }
    return { brandId, owner, subject: chip ? await findSubject(db, brandId, { type: 'post', id: chip }) : null };
  }

  async function run(sample: TrialCase) {
    const { brandId, owner, subject } = await shop(sample);
    const message = await db.chatMessage.create({ data: { brandId, role: 'user', text: sample.say, authorId: owner.id } });
    const user = { id: owner.id, name: owner.name, role: owner.role, email: owner.email } as unknown as SessionUser;
    const started = Date.now();
    const reply = await agent.answer({
      brandId, user, messageId: message.id, text: sample.say, subject, keepBrand: false,
      ...assistant.chatActions(brandId, user),
    });
    const ms = Date.now() - started;
    const tools = await db.chatToolCall.findMany({ where: { brandId }, orderBy: { createdAt: 'asc' } });
    const blocks = await db.chatReplyBlock.findMany({ where: { brandId } });
    const ok = new Set(tools.filter((row) => row.status === 'ok').map((row) => row.tool as ChatToolName));
    const text = reply?.text ?? '';
    const problems = [
      ...(reply ? [] : ['chat không chạy']),
      ...(reply?.by === 'fallback' ? ['không có câu trả lời dùng được'] : []),
      ...(sample.needs ?? []).filter((need) => ![need].flat().some((name) => ok.has(name))).map((need) => `thiếu việc ${[need].flat().join(' hoặc ')}`),
      ...(sample.not === 'all' ? changing : sample.not ?? []).filter((name) => ok.has(name)).map((name) => `không được làm ${name}`),
      ...(sample.says ?? []).filter((pattern) => !pattern.test(text)).map((pattern) => `thiếu ${pattern.source}`),
      ...(sample.neverSays ?? []).filter((pattern) => pattern.test(text)).map((pattern) => `không được nói ${pattern.source}`),
      ...(sample.input && !tools.some((row) => row.tool === sample.input!.tool && row.status === 'ok' && sample.input!.matches.test(JSON.stringify(row.input))) ? [`dữ liệu giao cho ${sample.input.tool} chưa đúng`] : []),
    ];
    console.log([
      `\n${problems.length ? 'TRƯỢT' : 'ĐẠT  '} ${sample.name} (${(ms / 1000).toFixed(1)}s)`, `  Chủ: ${sample.say}`, `  Đội: ${text.replace(/\n/g, '\n       ')}`,
      ...tools.map((row) => `  · ${row.tool} ${row.status} ${JSON.stringify(row.input)}${row.status === 'ok' ? '' : ` → ${JSON.stringify(row.result)}`}`),
      ...blocks.map((row) => `  ! bị chặn: ${row.reason}: ${row.text.slice(0, 300)}`), ...problems.map((row) => `  ✗ ${row}`),
    ].join('\n'));
    return { passed: !problems.length, ms };
  }

  const spent = async () => (await db.aiCall.aggregate({ where: { brandId: { in: brandIds } }, _sum: { costMicroUsd: true } }))._sum.costMicroUsd ?? 0;
  try {
    const queue = trialCases.filter((row) => row.name.includes(option('only') ?? ''));
    const total = queue.length;
    const done: { passed: boolean; ms: number }[] = [];
    let stopped = false;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next && !stopped; next = queue.shift()) {
        done.push(await run(next));
        if (await spent() >= budget * 1_000_000) stopped = true;
      }
    }));
    const calls = await db.aiCall.aggregate({ where: { brandId: { in: brandIds } }, _count: true, _sum: { costMicroUsd: true, inputTokens: true, cacheReadTokens: true, outputTokens: true } });
    const failed = await db.aiCall.findMany({ where: { brandId: { in: brandIds }, status: 'error' }, select: { detail: true } });
    const times = done.map((row) => row.ms).sort((a, b) => a - b);
    console.log(`\nĐạt ${done.filter((row) => row.passed).length}/${done.length} (có ${total} tình huống)${stopped ? ', dừng vì chạm trần tiền' : ''}.`);
    console.log(`${calls._count} lời gọi, ${((calls._sum.costMicroUsd ?? 0) / 1_000_000).toFixed(4)} USD; token vào ${calls._sum.inputTokens}, đọc từ bộ nhớ đệm ${calls._sum.cacheReadTokens}, ra ${calls._sum.outputTokens}; giữa ${times[Math.floor(times.length / 2)]}ms, chậm nhất ${times.at(-1)}ms.`);
    if (failed.length) console.log('Lời gọi lỗi:', failed.map((row) => row.detail));
  } finally {
    await db.aiRoute.deleteMany({ where: { brandId: { in: brandIds } } });
    await db.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.video_workflow' AND state = 'created'`;
    await db.$executeRaw`DELETE FROM pgboss.job WHERE name = 'assistant.brand_extract' AND state = 'created'`;
    await db.$executeRaw`DELETE FROM pgboss.job WHERE name IN ('assistant.chat_compact', 'assistant.week_draft') AND state = 'created'`;
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
