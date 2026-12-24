import { Injectable } from '@nestjs/common';
import { beatLabel, postFormatName, videoEditSpecSchema, videoScriptSchema } from '@campaign/shared';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';

/** A connection made by a brand owner, already checked: the brand comes from the token's own row, never from the app. */
export type BrandHolder = { userId: string; tokenId: string; brandId: string };

/** The posts the owner may already read in the app: the team has delivered them. A post still being made is not among them. */
const delivered = ['review', 'approved', 'posted'] as const;
const stateNames = { review: 'cho_duyet', approved: 'da_duyet', posted: 'da_dang' } as const;
export type PostState = (typeof stateNames)[keyof typeof stateNames];
export const postStates = Object.values(stateNames) as [PostState, ...PostState[]];
const channelNames: Record<string, string> = { tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram', zalo: 'Zalo' };

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/**
 * What an outside app may read for one brand (plan 9.10b): the delivered posts as the owner sees them, with the script,
 * caption, hashtags and the brief for filming and editing. Every query is scoped by the holder's brand; no argument an app
 * sends can name another one. Nothing here writes.
 */
@Injectable()
export class BrandReader {
  constructor(private readonly database: Database) {}

  async list(holder: BrandHolder, state?: PostState) {
    const status = delivered.find((key) => stateNames[key] === state);
    const rows = await this.database.content.findMany({
      where: { brandId: holder.brandId, status: status ? status : { in: [...delivered] } },
      include: { planItem: true }, orderBy: { planItem: { scheduledAt: 'desc' } }, take: 60,
    });
    return rows.map((row) => ({
      ma_bai: row.id, chu_de: row.planItem.topic, kenh: channelNames[row.planItem.channel] ?? row.planItem.channel,
      ngay_dang: row.planItem.scheduledAt.toISOString(), trang_thai: stateNames[row.status as keyof typeof stateNames],
    }));
  }

  async read(holder: BrandHolder, contentId: string) {
    const row = await this.database.content.findFirst({
      where: { id: contentId, brandId: holder.brandId, status: { in: [...delivered] } },
      include: { planItem: true, versions: { where: { state: 'making' }, select: { id: true } } },
    });
    if (!row) throw notFound('Không tìm thấy bài này.');
    const script = videoScriptSchema.safeParse(row.script).data;
    const brief = videoEditSpecSchema.safeParse(row.editSpec).data;
    return {
      ma_bai: row.id, chu_de: row.planItem.topic, kenh: channelNames[row.planItem.channel] ?? row.planItem.channel,
      ngay_dang: row.planItem.scheduledAt.toISOString(), trang_thai: stateNames[row.status as keyof typeof stateNames],
      // A post being rewritten is not final: the app is told so rather than shown a version that is about to change.
      dang_sua: row.versions.length > 0,
      thong_diep: script?.keyMessage ?? null,
      kieu_bai: script?.format ? postFormatName(script.format) : null,
      kich_ban: script ? script.beats.map((beat) => ({ phan: beatLabel(beat.section), so_giay: beat.seconds, loi_noi: beat.line })) : [],
      caption: row.caption, hashtag: strings(row.hashtags),
      brief_quay_dung: brief ?? null,
    };
  }
}
