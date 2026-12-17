import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  cardLabels, cardKindSchema, chatBannedWords, chatDoneClaims, chatToolInputSchemas, chatToolNames, promptKeyOf,
  type ChatToolName,
} from '@campaign/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { createAssistantCard } from '../assistant/assistant-cards';
import { lockBrand, nextCreditEntry } from '../assistant/credit-balance';
import { vnDate, weekStartOf } from '../assistant/week';
import { AiRouteService } from '../knowledge/ai-routes';
import { withCallScope } from '../knowledge/call-scope';
import { buildPrompt } from '../knowledge/context-builder';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { CHAT_MODEL, ModelWriteError, type ChatModel, type ChatTool, type ConverseReply } from '../knowledge/model-client';

/** Spec 6.5: what the owner reads once the brand's chat tokens for the day are spent. */
export const capReply = 'Hôm nay đã hết lượt trò chuyện, bạn vẫn dùng được các nút trong danh sách việc.';
/** Said when the model cannot give a usable answer; nothing has been done on the owner's behalf. */
export const failReply = 'Mình chưa trả lời được câu này. Bạn nhắn lại sau ít phút, hoặc dùng các thẻ trong danh sách việc nhé.';

/** Turns kept word for word (plan 10.6); summaries of older turns come with step 6c. */
const recentTurns = 12;
const uuidPattern = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const money = (value: number) => `${value.toLocaleString('vi-VN')}đ`;

export type ChatTurn = { brandId: string; userId: string; messageId: string; text: string };
export type ChatAnswer = { text: string; by: 'model' | 'cap' | 'fallback' };

/**
 * The reply's own check before it is saved (plan 10.7): no banned words, no tool names or ids, no claim that something
 * was done unless the tool that does it succeeded in this turn. Returns the first problem, or null.
 */
export function replyProblem(text: string, succeeded: ReadonlySet<string>): string | null {
  const banned = chatBannedWords.find((pattern) => pattern.test(text));
  if (banned) return `nhắc tới điều nội bộ (${banned.source})`;
  const tool = chatToolNames.find((name) => text.includes(name));
  if (tool) return `nhắc tên hàm ${tool}`;
  if (uuidPattern.test(text)) return 'để lộ mã nội bộ';
  const claim = chatDoneClaims.find((item) => item.pattern.test(text) && (item.tool === null || !succeeded.has(item.tool)));
  if (claim) return 'khẳng định một việc chưa xảy ra';
  return null;
}

/**
 * The owner's chat with a model (plan section 10, step 6a): reads the brand, answers, and may only create cards. Without
 * a route for `chat_reply`, or without the provider's key, it answers nothing and the caller sends the fixed reply.
 */
@Injectable()
export class ChatAgent {
  private readonly logger = new Logger('ChatAgent');

  constructor(
    private readonly database: Database,
    private readonly routes: AiRouteService,
    private readonly knowledge: KnowledgeService,
    @Inject(CHAT_MODEL) private readonly model: ChatModel,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Null when the chat is not on for this brand; the caller keeps its fixed reply. */
  answer(turn: ChatTurn): Promise<ChatAnswer | null> {
    return withCallScope({ chatMessageId: turn.messageId }, () => this.reply(turn));
  }

  private async reply(turn: ChatTurn): Promise<ChatAnswer | null> {
    const route = await this.routes.routeOf('chat_reply', turn.brandId);
    if (!route || route.executor !== 'api' || !this.model.readyFor(route.provider)) return null;
    const day = new Date(`${vnDate(new Date())}T00:00:00Z`);
    const [used, limit] = await Promise.all([
      this.database.chatUsageDaily.findUnique({ where: { brandId_day: { brandId: turn.brandId, day } } }),
      this.limitFor(turn.brandId),
    ]);
    if (used && used.inputTokens + used.outputTokens + used.cacheTokens >= limit.dailyTokenCap) return { text: capReply, by: 'cap' };

    const resolved = await this.knowledge.resolveFor(this.database, turn.brandId, videoStream);
    const built = buildPrompt('chat_reply', resolved.prompts[promptKeyOf('chat_reply')], {
      brand_profile: await this.profileText(turn.brandId),
      brand_facts: resolved.memory.length ? ['Điều đội đã ghi nhớ về quán (đã xác nhận):', ...resolved.memory.map((item) => `- ${item.text}`)].join('\n') : null,
      current_state: await this.stateText(turn.brandId),
    }, '');
    const history = await this.database.chatMessage.findMany({
      where: { brandId: turn.brandId, role: { in: ['user', 'assistant'] }, createdAt: { lte: new Date() } },
      orderBy: { createdAt: 'desc' }, take: recentTurns, select: { id: true, role: true, text: true },
    });
    const messages = history.reverse().filter((row) => row.text.trim()).map((row) => ({ role: row.role as 'user' | 'assistant', text: row.text }));
    if (!messages.some((row) => row.role === 'user')) messages.push({ role: 'user', text: turn.text });

    const succeeded = new Set<string>();
    const tools = this.tools(turn, succeeded);
    const base = {
      task: 'chat_reply', brandId: turn.brandId, provider: route.provider, model: route.model, effort: route.effort,
      system: [built.system, built.prompt].filter(Boolean).join('\n\n'), maxTokens: 4_000, maxSteps: limit.maxToolSteps,
      promptVersion: built.promptVersion, contextReads: built.reads, tools,
    };
    const spent: ConverseReply['usage'][] = [];
    let text: string | null = null;
    try {
      const first = await this.model.converse({ ...base, messages });
      spent.push(first.usage);
      const problem = replyProblem(first.text, succeeded);
      if (!problem) text = first.text;
      else {
        await this.recordBlock(turn, problem, first.text, false);
        const second = await this.model.converse({
          ...base, tools: [],
          messages: [...messages, { role: 'assistant', text: first.text }, {
            role: 'user', text: `(Ghi chú của đội, không phải lời chủ quán) Câu trả lời trên ${problem}. Viết lại câu trả lời cho tin nhắn trước đó của chủ quán, đúng lời dặn.`,
          }],
        });
        spent.push(second.usage);
        const again = replyProblem(second.text, succeeded);
        if (!again) text = second.text;
        else await this.recordBlock(turn, again, second.text, true);
      }
    } catch (error) {
      if (error instanceof ModelWriteError && error.usage) spent.push(error.usage);
      this.logger.warn(`Chat của quán ${turn.brandId} không trả lời được: ${error instanceof Error ? error.message : String(error)}`);
    }
    await this.recordUsage(turn.brandId, day, spent);
    return text ? { text, by: 'model' } : { text: failReply, by: 'fallback' };
  }

  /** The limits that apply to a brand: its own row, else the row for all brands, else the server's defaults. */
  async limitFor(brandId: string) {
    const rows = await this.database.chatLimit.findMany({ where: { scopeKey: { in: ['all', brandId] } } });
    const row = rows.find((item) => item.scopeKey === brandId) ?? rows.find((item) => item.scopeKey === 'all');
    return row
      ? { dailyTokenCap: row.dailyTokenCap, maxToolSteps: row.maxToolSteps }
      : { dailyTokenCap: this.config.CHAT_DAILY_TOKEN_CAP, maxToolSteps: this.config.CHAT_MAX_TOOL_STEPS };
  }

  /** Kept for admins to read (plan 10.7); `final` when the rewrite failed too and the owner got the safe sentence. */
  private async recordBlock(turn: ChatTurn, reason: string, text: string, final: boolean) {
    this.logger.warn(`Câu trả lời cho quán ${turn.brandId} bị chặn: ${reason}${final ? '; gửi câu an toàn.' : '; viết lại một lần.'}`);
    await this.database.chatReplyBlock.create({ data: { brandId: turn.brandId, messageId: turn.messageId, reason, text: text.slice(0, 4000), final } })
      .catch((error: unknown) => this.logger.error(`Không ghi được câu bị chặn: ${error instanceof Error ? error.message : String(error)}`));
  }

  /** Adds this turn's tokens and cost to the brand's day, under the brand lock like every balance write. */
  private async recordUsage(brandId: string, day: Date, spent: ConverseReply['usage'][]) {
    const sum = (pick: (usage: ConverseReply['usage']) => number) => spent.reduce((total, usage) => total + pick(usage), 0);
    const add = {
      inputTokens: sum((usage) => usage.inputTokens), outputTokens: sum((usage) => usage.outputTokens),
      cacheTokens: sum((usage) => usage.cacheReadTokens + usage.cacheWriteTokens), costMicroUsd: sum((usage) => usage.costMicroUsd),
    };
    await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await tx.chatUsageDaily.upsert({
        where: { brandId_day: { brandId, day } },
        create: { brandId, day, ...add, turns: 1 },
        update: {
          inputTokens: { increment: add.inputTokens }, outputTokens: { increment: add.outputTokens },
          cacheTokens: { increment: add.cacheTokens }, costMicroUsd: { increment: add.costMicroUsd }, turns: { increment: 1 },
        },
      });
    });
  }

  private async profile(brandId: string) {
    const brand = await this.database.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: {
        name: true, industry: true, subIndustry: true, channelType: true,
        branches: { select: { name: true, address: true }, orderBy: { name: 'asc' } },
        menuItems: { select: { name: true, priceVnd: true }, orderBy: { name: 'asc' }, take: 60 },
      },
    });
    return {
      ten: brand.name, nganh: brand.industry, nganh_con: brand.subIndustry,
      loai_kenh: brand.channelType === 'personal' ? 'kênh cá nhân' : 'quán',
      chi_nhanh: brand.branches.map((branch) => ({ ten: branch.name, dia_chi: branch.address })),
      mon: brand.menuItems.map((item) => ({ ten: item.name, gia: money(item.priceVnd) })),
    };
  }

  private async profileText(brandId: string) {
    const profile = await this.profile(brandId);
    return [
      `Tên: ${profile.ten} (${profile.loai_kenh}, ngành ${profile.nganh}${profile.nganh_con ? ` / ${profile.nganh_con}` : ''})`,
      profile.chi_nhanh.length ? `Chi nhánh: ${profile.chi_nhanh.map((branch) => `${branch.ten} – ${branch.dia_chi}`).join('; ')}` : 'Chi nhánh: chưa có',
      profile.mon.length ? `Món: ${profile.mon.map((item) => `${item.ten} ${item.gia}`).join('; ')}` : 'Món: chưa có',
    ].join('\n');
  }

  /** Changes every turn, so it sits last in the system text: today, credit, this week, what waits for the owner. */
  private async stateText(brandId: string) {
    const [credit, plan, waiting] = await Promise.all([
      this.database.$transaction((tx) => nextCreditEntry(tx, brandId)),
      this.database.plan.findUnique({ where: { brandId_weekStart: { brandId, weekStart: new Date(`${weekStartOf(new Date())}T00:00:00Z`) } }, select: { status: true, _count: { select: { items: true } } } }),
      this.database.actionCard.count({ where: { brandId, state: 'pending', expiresAt: { gt: new Date() } } }),
    ]);
    return [
      `Hôm nay: ${vnDate(new Date())}`,
      `Số dư: ${credit.balance} credit`,
      plan ? `Kế hoạch tuần này: ${plan._count.items} bài, trạng thái ${plan.status}` : 'Kế hoạch tuần này: chưa có',
      `Việc đang chờ chủ quán: ${waiting}`,
    ].join('\n');
  }

  /** The tools of plan 10.4 for step 6a, each logged to `chat_tool_calls`. Inputs are checked with the shared schemas. */
  private tools(turn: ChatTurn, succeeded: Set<string>): ChatTool[] {
    const brandId = turn.brandId;
    const define = <T extends ChatToolName>(name: T, description: string, run: (input: z.infer<(typeof chatToolInputSchemas)[T]>) => Promise<unknown>): ChatTool => ({
      name, description,
      inputSchema: z.toJSONSchema(chatToolInputSchemas[name], { target: 'draft-7' }) as Record<string, unknown>,
      run: async (raw) => {
        const started = Date.now();
        const parsed = chatToolInputSchemas[name].safeParse(raw ?? {});
        const log = (status: 'ok' | 'refused' | 'error', result: unknown) => this.database.chatToolCall.create({
          data: {
            brandId, userId: turn.userId, messageId: turn.messageId, tool: name, status, latencyMs: Date.now() - started,
            input: (raw ?? {}) as Prisma.InputJsonValue, result: result === undefined ? Prisma.JsonNull : result as Prisma.InputJsonValue,
          },
        });
        if (!parsed.success) {
          await log('refused', { loi: parsed.error.issues.map((issue) => issue.message).join('; ') });
          throw new Error(`Dữ liệu không hợp lệ: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
        }
        try {
          const result = await run(parsed.data as z.infer<(typeof chatToolInputSchemas)[T]>);
          await log('ok', result);
          succeeded.add(name);
          return result;
        } catch (error) {
          await log('error', { loi: error instanceof Error ? error.message : String(error) });
          throw error;
        }
      },
    });

    return [
      define('xem_thuong_hieu', 'Đọc hồ sơ của quán đang chat: tên, ngành, chi nhánh và địa chỉ, món và giá.', () => this.profile(brandId)),
      define('xem_ke_hoach', 'Đọc kế hoạch đăng bài tuần này của quán: từng bài với ngày, kênh, chủ đề, trạng thái.', async () => {
        const plan = await this.database.plan.findUnique({
          where: { brandId_weekStart: { brandId, weekStart: new Date(`${weekStartOf(new Date())}T00:00:00Z`) } },
          select: { status: true, estimateCredits: true, items: { orderBy: { scheduledAt: 'asc' }, select: { scheduledAt: true, channel: true, type: true, topic: true, status: true } } },
        });
        if (!plan) return { co_ke_hoach: false };
        return {
          co_ke_hoach: true, trang_thai: plan.status, uoc_tinh_credit: plan.estimateCredits,
          bai: plan.items.map((item) => ({ ngay: vnDate(item.scheduledAt), kenh: item.channel, loai: item.type, chu_de: item.topic, trang_thai: item.status })),
        };
      }),
      define('xem_noi_dung', 'Đọc tối đa 10 bài gần nhất của quán: chủ đề, trạng thái, đoạn đầu caption, ngày đăng. Lọc được theo chờ duyệt hoặc đã đăng.', async ({ trang_thai }) => {
        const status = trang_thai === 'cho_duyet' ? 'review' : trang_thai === 'da_dang' ? 'posted' : undefined;
        const rows = await this.database.content.findMany({
          where: { brandId, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 10,
          select: { status: true, caption: true, postedAt: true, revisionCount: true, planItem: { select: { topic: true, scheduledAt: true } } },
        });
        return rows.map((row) => ({
          chu_de: row.planItem.topic, ngay_hen: vnDate(row.planItem.scheduledAt), trang_thai: row.status, so_lan_sua: row.revisionCount,
          caption: row.caption.slice(0, 160), ngay_dang: row.postedAt ? vnDate(row.postedAt) : null,
        }));
      }),
      define('xem_chi_phi', 'Đọc số dư credit của quán và 5 lần nạp hoặc trừ gần nhất.', async () => {
        const rows = await this.database.creditLedger.findMany({ where: { accountId: brandId }, orderBy: { createdAt: 'desc' }, take: 5, select: { type: true, credits: true, balanceAfter: true, createdAt: true } });
        return { so_du: rows[0]?.balanceAfter ?? 0, gan_day: rows.map((row) => ({ ngay: vnDate(row.createdAt), loai: row.type, credit: row.credits, con_lai: row.balanceAfter })) };
      }),
      define('xem_viec_can_lam', 'Đọc các việc đang chờ chủ quán bấm (duyệt kế hoạch, duyệt bài, nạp credit…), kèm hạn.', async () => {
        const cards = await this.database.actionCard.findMany({
          where: { brandId, state: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' }, take: 20,
          select: { kind: true, payload: true, expiresAt: true },
        });
        return cards.map((card) => {
          const kind = cardKindSchema.safeParse(card.kind);
          const payload = (card.payload ?? {}) as { title?: string; dueAt?: string | null };
          return { viec: kind.success ? cardLabels[kind.data].todo : card.kind, tieu_de: payload.title ?? '', han: payload.dueAt ? vnDate(new Date(payload.dueAt)) : vnDate(card.expiresAt) };
        });
      }),
      define('de_xuat_nap_credit', 'Tạo thẻ để chủ quán tự bấm nạp thêm credit khi cần. Không nạp gì; chỉ chủ quán bấm thẻ mới nạp. Nếu đã có thẻ nạp đang chờ thì không tạo thêm.', async ({ so_credit, ly_do }) => {
        return this.database.$transaction(async (tx) => {
          await lockBrand(tx, brandId);
          const open = await tx.actionCard.findFirst({ where: { brandId, kind: 'budget_raise', state: 'pending', expiresAt: { gt: new Date() } }, select: { id: true } });
          if (open) return { da_co_the_dang_cho: true };
          const { balance } = await nextCreditEntry(tx, brandId);
          const expiresAt = new Date(Date.now() + this.config.CARD_TTL_HOURS * 3_600_000);
          await createAssistantCard(tx, brandId, 'budget_raise', {
            title: 'Nạp thêm credit', context: ly_do, dueAt: expiresAt.toISOString(), body: { need: balance + so_credit, have: balance },
          }, `Bạn có thể nạp thêm khoảng ${so_credit} credit ở thẻ này khi tiện.`, expiresAt);
          return { da_tao_the: true, so_credit_goi_y: so_credit };
        });
      }),
    ];
  }
}
