import {
  ideaAngleLabels, ideaAngleSchema, postsForLesson, revisionKindLabels, revisionKinds, revisionKindSchema, revisionsForLesson, revisionWindowDays, type RevisionKind,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

type Reader = Pick<Prisma.TransactionClient, 'contentVersion' | 'content' | 'ideaBankItem' | 'brandLessonRun'>;
const day = 86_400_000;

const word = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');
const item = 'món|sản phẩm|dịch vụ';
const wrong = 'sai|nhầm|không đúng|chưa đúng|không phải';
const patterns: Record<Exclude<RevisionKind, 'other' | 'wrong_detail'>, RegExp> = {
  voice: word('giọng|xưng hô|xưng|văn phong|tự nhiên hơn|thân mật|trang trọng|suồng sã|sến|cứng nhắc|gọi khách'),
  length: word('ngắn|dài|dài dòng|rút gọn|cắt bớt|bớt chữ|lan man|dông dài|\\d+ giây|\\d+s'),
  opening: word('mở đầu|mở bài|câu đầu|đoạn đầu|đầu video|hook'),
  wrong_item: word(`(?:${wrong})(?:\\s+\\S+){0,2}\\s+(?:${item})|(?:${item})(?:\\s+\\S+){0,4}\\s+(?:${wrong}|không bán|ngừng bán)`),
  shots: word('cảnh|góc quay|góc máy|quay lại|quay cận|cận cảnh|dựng|nhạc|chuyển cảnh|hình ảnh'),
  caption: word('caption|hashtag|chú thích'),
};
const wrongDetail = word(`${wrong}|bịa|không có thật|không có chuyện`);

/** Told by its words, so it costs nothing and gives the same answer each time. */
export function revisionKindsOf(request: string): RevisionKind[] {
  const text = request.normalize('NFC');
  const found = revisionKinds.filter((kind) => kind !== 'other' && kind !== 'wrong_detail' && patterns[kind].test(text));
  if (wrongDetail.test(text) && !found.includes('wrong_item')) found.push('wrong_detail');
  return found.length ? found : ['other'];
}

/**
 * Something the team may learn from, already past its threshold. `rows` are what was said, word for word, for requests;
 * for numbers, `text` is the comparison itself, counted by code.
 */
export const learningGroupSchema = z.object({
  signal: z.string(), text: z.string(), contentIds: z.array(z.uuid()), rows: z.array(z.object({ id: z.uuid(), contentId: z.uuid(), text: z.string() })),
});
export type LearningGroup = z.infer<typeof learningGroupSchema>;
export const groupsOf = (value: unknown) => z.array(learningGroupSchema).safeParse(value).data ?? [];

/** Runs whose evidence is spent: the same requests or posts never make a second lesson. A failed run spent nothing. */
const spentRuns = (db: Reader, brandId: string) => db.brandLessonRun.findMany({ where: { brandId, status: { in: ['done', 'empty'] } }, select: { groups: true, postIds: true } });

/** Requests of one kind made at least three times in 60 days and not learnt from yet. */
export async function revisionGroups(db: Reader, brandId: string): Promise<LearningGroup[]> {
  const [versions, runs] = await Promise.all([
    db.contentVersion.findMany({
      where: { brandId, request: { not: null }, createdAt: { gt: new Date(Date.now() - revisionWindowDays * day) } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100,
      select: { id: true, contentId: true, request: true, requestKinds: true, content: { select: { planItem: { select: { topic: true } } } } },
    }), spentRuns(db, brandId),
  ]);
  const spent = new Set(runs.flatMap((run) => groupsOf(run.groups).flatMap((group) => group.rows.map((row) => `${group.signal}:${row.id}`))));
  return revisionKinds.flatMap((kind) => {
    const signal = `revision:${kind}`;
    const rows = versions.filter((row) => !spent.has(`${signal}:${row.id}`)
      // Kept before kinds were: told from the words now.
      && (row.requestKinds.length ? z.array(revisionKindSchema).catch([]).parse(row.requestKinds) : revisionKindsOf(row.request!)).includes(kind));
    if (kind === 'other' || rows.length < revisionsForLesson) return [];
    return [{
      signal, text: `${revisionKindLabels[kind]}: ${rows.length} lần yêu cầu sửa trong ${revisionWindowDays} ngày`, contentIds: [...new Set(rows.map((row) => row.contentId))],
      rows: rows.slice(0, 12).map((row) => ({ id: row.id, contentId: row.contentId, text: `Bài «${row.content.planItem.topic}»: ${row.request!.replace(/\s+/g, ' ').slice(0, 400)}` })),
    }];
  });
}

export type PostFigure = { id: string; topic: string; at: Date | null; views: number; above: boolean; traits: { label: string; value: string }[] };
export type Figures = { hours: number; median: number; posts: PostFigure[] };

const partOfDay = (at: Date) => {
  const hour = (at.getUTCHours() + 7) % 24;
  return hour < 11 ? 'buổi sáng' : hour < 14 ? 'buổi trưa' : hour < 18 ? 'buổi chiều' : 'buổi tối';
};
const channelNames: Record<string, string> = { tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube' };

/**
 * A brand's posts against its own middle, never against another shop's. Views after one day are not compared with views
 * after a week: the time most posts have numbers for is the one used.
 */
export async function postFigures(db: Reader, brandId: string): Promise<Figures> {
  const rows = await db.content.findMany({
    where: { brandId, status: 'posted', metrics: { some: { checkpointHours: { gt: 0 } } } }, orderBy: [{ postedAt: 'desc' }, { id: 'asc' }], take: 60,
    select: {
      id: true, postedAt: true, metrics: { where: { checkpointHours: { gt: 0 } }, select: { checkpointHours: true, views: true } },
      planItem: { select: { topic: true, channel: true, ideaId: true, idea: { select: { menuItem: { select: { name: true } } } } } },
    },
  });
  const counts = new Map<number, number>();
  for (const metric of rows.flatMap((row) => row.metrics)) counts.set(metric.checkpointHours, (counts.get(metric.checkpointHours) ?? 0) + 1);
  const hours = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
  const measured = rows.flatMap((row) => { const metric = row.metrics.find((one) => one.checkpointHours === hours); return metric ? [{ ...row, views: metric.views }] : []; });
  const bank = new Map((await db.ideaBankItem.findMany({
    where: { brandId, ideaId: { in: measured.flatMap((row) => row.planItem.ideaId ?? []) } }, select: { ideaId: true, pillar: true, angle: true },
  })).map((row) => [row.ideaId, row]));
  const sorted = measured.map((row) => row.views).sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const median = !sorted.length ? 0 : sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  return { hours, median, posts: measured.map((row) => {
    const idea = bank.get(row.planItem.ideaId);
    const angle = ideaAngleSchema.safeParse(idea?.angle).data;
    const about = row.planItem.idea?.menuItem.name;
    return {
      id: row.id, topic: row.planItem.topic, at: row.postedAt, views: row.views, above: row.views > median,
      traits: [
        ...(idea?.pillar ? [{ label: 'Trụ cột', value: `«${idea.pillar}»` }] : []), ...(about ? [{ label: 'Bài về', value: `«${about}»` }] : []),
        ...(angle ? [{ label: 'Góc kể', value: `«${ideaAngleLabels[angle]}»` }] : []), { label: 'Kênh', value: channelNames[row.planItem.channel] ?? row.planItem.channel },
        ...(row.postedAt ? [{ label: 'Đăng', value: partOfDay(row.postedAt) }] : []),
      ],
    };
  }) };
}

/** A group smaller than this, or with fewer other posts beside it, says nothing. */
const smallestGroup = 3;
/** Nearly all of a group on one side of the middle; anything less is likely chance. */
const clear = 0.75;
const views = (value: number) => value.toLocaleString('vi-VN');

/** What stands out in the numbers, once there are enough posts and enough of them are new. Counted here; a model only words it. */
export async function figureGroups(db: Reader, brandId: string): Promise<{ groups: LearningGroup[]; postIds: string[] }> {
  const [{ hours, median, posts }, runs] = await Promise.all([postFigures(db, brandId), spentRuns(db, brandId)]);
  const spent = new Set(runs.flatMap((run) => run.postIds));
  if (posts.filter((post) => !spent.has(post.id)).length < postsForLesson) return { groups: [], postIds: [] };
  const byTrait = new Map<string, PostFigure[]>();
  for (const post of posts) for (const { label, value } of post.traits) byTrait.set(`${label} ${value}`, [...(byTrait.get(`${label} ${value}`) ?? []), post]);
  const groups = [...byTrait].flatMap(([trait, rows]) => {
    const above = rows.filter((row) => row.above).length;
    const share = above / rows.length;
    if (rows.length < smallestGroup || posts.length - rows.length < smallestGroup || (share < clear && share > 1 - clear)) return [];
    const high = share >= clear;
    return [{ weight: rows.length * Math.abs(share - 0.5), group: {
      signal: 'metrics', contentIds: rows.map((row) => row.id), rows: [],
      text: `${trait}: ${high ? above : rows.length - above}/${rows.length} bài ${high ? 'cao hơn' : 'không cao hơn'} mức giữa của kênh (${views(median)} lượt xem sau ${hours} giờ, so trên ${posts.length} bài)`,
    } satisfies LearningGroup }];
  }).sort((a, b) => b.weight - a.weight).slice(0, 3).map((row) => row.group);
  return { groups, postIds: groups.length ? posts.map((post) => post.id) : [] };
}

/** Words that say one thing caused another. Numbers only show what went together, so a sentence with one is dropped. */
const causal = word('vì|bởi|nhờ|khiến|do đó|là do|cho nên|dẫn đến|dẫn tới|nguyên nhân|giúp tăng|giúp bài|làm tăng|làm giảm|kéo theo|quyết định');
export const claimsCause = (text: string) => causal.test(text.normalize('NFC'));
