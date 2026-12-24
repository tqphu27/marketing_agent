import { cardKindSchema, cardLabels } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { nextCreditEntry } from '../assistant/credit-balance';
import { weekDrafting } from '../assistant/app-tasks';
import { addDays, startOfVnDay, vnDate, weekStartOf } from '../assistant/week';
import { SettingsService } from '../settings/settings.service';
import { waitingSince } from '../knowledge/strategy';
import { ProfileQuestions } from './profile-questions';

type Db = Prisma.TransactionClient;

export const weekdays = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
export const weekdayOf = (date: string) => weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()];

/** Plan, post and content states as the team says them; the raw codes would end up in a reply. */
const statusWords: Record<string, string> = {
  draft: 'đang soạn', drafting: 'đang làm', making: 'đang làm', review: 'chờ chủ thương hiệu duyệt', approved: 'đã duyệt', posted: 'đã đăng', cancelled: 'đã huỷ',
  queued: 'đội đang làm', needs_review: 'đang dừng, chờ chủ chọn trên thẻ «Bài đang dừng»: thử lại hoặc bỏ bài', waiting_credit: 'chờ đủ credit',
  waiting_allowance: 'tạm chờ vì gói hết hạn mức; có thêm hạn mức thì đội tự làm tiếp',
};
export const statusText = (status: string) => statusWords[status] ?? status;

const oneLine = (text: string, limit: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
};
const list = (title: string, rows: string[]) => (rows.length ? [`${title}:`, ...rows.map((row) => `- ${row}`)] : []);

/** Weeks the team is still putting together: no card yet, so nothing else shows them. */
export async function weeksInProgress(db: Db, brandId: string, now = new Date()) {
  const drafts = await db.weekDraft.findMany({ where: { brandId, status: { in: ['drafting', 'planned'] }, createdAt: { gt: new Date(now.getTime() - 4 * 86_400_000) } }, orderBy: { createdAt: 'desc' } });
  const open = await Promise.all(drafts.map(async (draft) => (draft.status === 'drafting' ? await weekDrafting(db, draft)
    : await db.jobRun.count({ where: { brandId, kind: 'plan_draft', state: 'queued', idea: { weekDraftId: draft.id } } }) > 0)));
  return drafts.filter((_, index) => open[index]).map((draft) => ({ weekStart: draft.weekStart.toISOString().slice(0, 10), count: draft.count, note: draft.note }));
}

/** How many of each the prompt names; the tools read further. */
const shown = 8;

/**
 * The `current_state` block: what is true right now, so most questions need no tool. Cards are told here with what they
 * ask and how they were answered, because the conversation itself only carries what was typed.
 */
export async function stateText(database: Db & { $transaction: <T>(run: (tx: Db) => Promise<T>) => Promise<T> }, settings: SettingsService, questions: ProfileQuestions, brandId: string, user: { id: string; name: string }) {
  const now = new Date();
  const today = vnDate(now);
  const [credit, { business }, plan, waiting, waitingCount, settled, posts, jobs, member, missing, weeks, strategy, strategyWaiting] = await Promise.all([
    database.$transaction((tx) => nextCreditEntry(tx, brandId)),
    settings.get(database),
    database.plan.findUnique({ where: { brandId_weekStart: { brandId, weekStart: new Date(`${weekStartOf(now)}T00:00:00Z`) } }, select: { status: true, _count: { select: { items: true } } } }),
    database.actionCard.findMany({ where: { brandId, state: 'pending', expiresAt: { gt: now } }, orderBy: { createdAt: 'desc' }, take: shown, select: { kind: true, payload: true } }),
    database.actionCard.count({ where: { brandId, state: 'pending', expiresAt: { gt: now } } }),
    database.actionCard.findMany({ where: { brandId, state: 'confirmed', confirmedAt: { gt: new Date(now.getTime() - 7 * 86_400_000) } }, orderBy: { confirmedAt: 'desc' }, take: 5, select: { kind: true, payload: true, result: true, confirmedAt: true } }),
    database.planItem.findMany({
      where: { brandId, status: { notIn: ['posted', 'cancelled'] }, NOT: { content: { status: 'posted' } }, scheduledAt: { gte: startOfVnDay(addDays(today, -14)) } }, orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }], take: shown,
      select: { id: true, topic: true, scheduledAt: true, status: true, content: { select: { status: true } } },
    }),
    database.jobRun.findMany({ where: { brandId, state: { in: ['queued', 'needs_review', 'waiting_credit', 'waiting_allowance'] } }, orderBy: { createdAt: 'desc' }, take: shown, select: { state: true, idea: { select: { topic: true } } } }),
    database.brandMember.findFirst({ where: { brandId, userId: user.id }, select: { role: true } }),
    questions.missing(database, brandId),
    weeksInProgress(database, brandId, now),
    database.brandStrategySection.findMany({ where: { brandId, status: 'confirmed', section: { not: 'assumptions' } }, select: { section: true } }),
    database.brandStrategySection.count({ where: { brandId, status: 'proposed', proposedAt: { gt: waitingSince() } } }),
  ]);
  const cardText = (card: { kind: string; payload: unknown }) => {
    const kind = cardKindSchema.safeParse(card.kind).data;
    const { title = '', body = {} } = (card.payload ?? {}) as { title?: string; body?: { question?: unknown; text?: unknown; found?: { label?: unknown }[]; posts?: { topic?: unknown }[] } };
    const found = body.found?.map((row) => row.label).join(', ') ?? body.posts?.map((row) => row.topic).join('; ');
    const detail = [body.question, body.text, found].find((item) => typeof item === 'string') as string | undefined;
    return { kind, text: `«${oneLine(title, 100)}»${detail ? `: ${oneLine(detail, 200)}` : ''}` };
  };
  return [
    `Bây giờ: ${weekdayOf(today)}, ${today}, ${new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(11, 16)}`,
    `Người đang nhắn: ${oneLine(user.name, 80)}${member ? ` (${member.role === 'brand_owner' ? 'chủ' : 'thành viên'})` : ''}`,
    `Số dư: ${credit.balance} credit. Một video mới hết ${business.VIDEO_IDEA_CREDITS} credit.`,
    plan ? `Kế hoạch tuần này: ${plan._count.items} bài, ${statusText(plan.status)}` : 'Kế hoạch tuần này: chưa có',
    ...list('Đội đang soạn kế hoạch tuần, chưa có thẻ', weeks.map((week) => `tuần bắt đầu ${week.weekStart}, ${week.count} bài${week.note ? `, lời dặn: «${oneLine(week.note, 200)}»` : ''}`)),
    ...list('Bài sắp tới', posts.map((post) => `«${oneLine(post.topic, 120)}», hẹn ${weekdayOf(vnDate(post.scheduledAt))} ${vnDate(post.scheduledAt)} ${new Date(post.scheduledAt.getTime() + 7 * 3_600_000).toISOString().slice(11, 16)}, ${statusText(post.content?.status ?? post.status)}. Mã: ${post.id}`)),
    ...list('Bài đang làm hoặc đang chờ', [...new Set(jobs.map((job) => `«${oneLine(job.idea.topic, 120)}»: ${statusText(job.state)}`))]),
    `Thẻ đang chờ bấm: ${waitingCount}`,
    ...waiting.map((card) => { const { kind, text } = cardText(card); return `- ${kind ? cardLabels[kind].todo : card.kind}: ${text}`; }),
    ...list('Thẻ vừa xử lý (mới nhất trước)', settled.map((card) => {
      const { kind, text } = cardText(card);
      const result = (card.result ?? {}) as { action?: 'primary' | 'secondary'; note?: string | null; data?: { answer?: unknown } | null };
      const said = typeof result.data?.answer === 'string' ? result.data.answer : result.note;
      return `${text} → ${kind && result.action ? cardLabels[kind].done[result.action] : 'đã xong'}${said ? ` («${oneLine(said, 200)}»)` : ''}, ${vnDate(card.confirmedAt!)}`;
    })),
    missing.length ? `Hồ sơ còn thiếu: ${missing.map((row) => row.question).join(' | ')}` : 'Hồ sơ: đã đủ phần cần thiết',
    `Chiến lược: ${[strategy.length ? `đã duyệt ${strategy.length} mục` : 'chưa có', ...(strategyWaiting ? [`${strategyWaiting} mục chờ duyệt`] : [])].join(', ')}`,
  ].join('\n');
}
