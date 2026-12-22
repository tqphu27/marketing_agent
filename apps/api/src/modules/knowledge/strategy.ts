import { Injectable } from '@nestjs/common';
import {
  assumptionsText, pillarsText, percentsAddUp, strategyDataSchema, strategyReadBy, strategySectionLabels, strategySections, strategySourceSchema, strategyWaitDays,
  type Assumption, type AskedSection, type KnowledgeRef, type Pillar, type StrategyData, type StrategySection, type StrategySource, type StrategyUse,
} from '@campaign/shared';
import type { BrandStrategySection, Prisma } from '@prisma/client';
import { z } from 'zod';
import { conflict, notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';

type Tx = Prisma.TransactionClient;
type Reader = Pick<Tx, 'brandStrategySection'>;

/** A confirmed section as jobs read it, copied into each run's snapshot. */
export type StrategyItem = { section: StrategySection; text: string; perWeek?: number; pillars?: Pillar[]; ref: KnowledgeRef };
export type StrategyProposal = { section: StrategySection; body: string; data?: StrategyData; sources: StrategySource[]; reason?: string | null };

export const strategyDataOf = (row: { data: unknown } | null | undefined): StrategyData => strategyDataSchema.safeParse(row?.data ?? {}).data ?? {};
export const strategySourcesOf = (row: { sources: unknown }) => z.array(strategySourceSchema).safeParse(row.sources).data ?? [];
/** Older than this, a proposal is history: no longer offered, though never deleted. */
export const waitingSince = () => new Date(Date.now() - strategyWaitDays * 86_400_000);

/** A brand's confirmed sections in their own order, so the same strategy always gives the same prompt. */
export async function confirmedStrategy(db: Reader, brandId: string): Promise<StrategyItem[]> {
  const rows = new Map((await db.brandStrategySection.findMany({ where: { brandId, status: 'confirmed' } })).map((row) => [row.section, row]));
  return strategySections.flatMap((section) => {
    const row = rows.get(section);
    if (!row) return [];
    const data = strategyDataOf(row);
    const text = section === 'assumptions' ? assumptionsText((data.assumptions ?? []).filter((item) => item.status === 'open')) : row.body;
    if (!text) return [];
    return [{ section, text, ...(data.perWeek ? { perWeek: data.perWeek } : {}), ...(data.pillars ? { pillars: data.pillars } : {}), ref: { id: row.id, key: 'brand.strategy', version: 1, level: 'brand' as const, title: strategySectionLabels[section] } }];
  });
}

/** The confirmed pillars; empty while the brand has none. */
export const pillarsOf = (items: StrategyItem[] | undefined): Pillar[] => (items ?? []).find((row) => row.section === 'pillars')?.pillars ?? [];

export const strategyFor = (items: StrategyItem[] | undefined, use: StrategyUse) => (items ?? []).filter((row) => strategyReadBy(row.section, use));

/** The `brand_strategy` block of a prompt, or null while the brand has confirmed nothing this reader takes. */
export function strategyBlock(items: StrategyItem[] | undefined, use: StrategyUse) {
  const rows = strategyFor(items, use);
  if (!rows.length) return null;
  return [
    'Chiến lược của kênh, chủ thương hiệu đã duyệt. Dùng để chọn hướng, không phải dữ kiện để kể; không trích nguyên văn vào bài:',
    ...rows.map((row) => `- ${strategySectionLabels[row.section]}: ${row.text.replace(/\n/g, '\n  ')}`),
  ].join('\n');
}

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ').trim();
type CardBody = { sections?: { id: string }[] };

/**
 * The versions of a brand's strategy (design 3.3). What is confirmed is never changed in place: a change is a new
 * proposal, and only a member's yes puts it in use. Callers hold the brand's lock.
 */
@Injectable()
export class StrategyStore {
  constructor(private readonly audit: AuditService) {}

  current(db: Reader, brandId: string, section: StrategySection) {
    return db.brandStrategySection.findFirst({ where: { brandId, section, status: 'confirmed' } });
  }

  /** The proposals a member can still answer. */
  waiting(db: Reader, brandId: string) {
    return db.brandStrategySection.findMany({ where: { brandId, status: 'proposed', proposedAt: { gt: waitingSince() } } });
  }

  private async end(tx: Tx, row: BrandStrategySection, actorId: string, reason: string) {
    await tx.brandStrategySection.update({ where: { id: row.id }, data: { status: 'superseded' } });
    await this.audit.record(tx, { entity: 'brand_strategy', entityId: row.id, from: row.status, to: 'superseded', actorId, reason });
  }

  /** A new version for the owner to answer; the caller puts it on a card. The newest takes the place of one still waiting. */
  async propose(tx: Tx, brandId: string, { section, body, data, sources, reason }: StrategyProposal, actorId: string) {
    const [current, older] = await Promise.all([
      this.current(tx, brandId, section), tx.brandStrategySection.findFirst({ where: { brandId, section, status: 'proposed' } }),
    ]);
    if (current && fold(current.body) === fold(body)) return { known: 'confirmed' as const, current };
    if (older && older.proposedAt > waitingSince() && fold(older.body) === fold(body)) return { known: 'proposed' as const, current };
    if (older) await this.end(tx, older, actorId, 'Có đề xuất mới hơn');
    const row = await tx.brandStrategySection.create({ data: { brandId, section, body, data: data as Prisma.InputJsonObject | undefined, sources: sources as Prisma.InputJsonArray, reason: reason ?? null, replacesId: current?.id } });
    await this.audit.record(tx, { entity: 'brand_strategy', entityId: row.id, to: 'proposed', actorId, reason: `Đề xuất: ${strategySectionLabels[section]}` });
    await this.closeQuestion(tx, brandId, section);
    if (older) await this.tidyCards(tx, brandId, actorId);
    return { row, current };
  }

  /** The owner's own answer to a question about a section: in use at once, like any answer in their words. */
  async answer(tx: Tx, brandId: string, section: AskedSection, text: string, userId: string) {
    const older = await tx.brandStrategySection.findMany({ where: { brandId, section, status: { in: ['confirmed', 'proposed'] } } });
    for (const row of older) await this.end(tx, row, userId, 'Chủ thương hiệu trả lời câu hỏi');
    const row = await tx.brandStrategySection.create({ data: {
      brandId, section, body: text, status: 'confirmed', confirmedAt: new Date(), confirmedById: userId, replacesId: older.find((item) => item.status === 'confirmed')?.id,
      sources: [{ type: 'owner', ref: 'question', quote: text.slice(0, 300) }] satisfies StrategySource[],
    } });
    await this.audit.record(tx, { entity: 'brand_strategy', entityId: row.id, to: 'confirmed', actorId: userId, reason: `Trả lời: ${strategySectionLabels[section]}` });
    if (older.some((item) => item.status === 'proposed')) await this.tidyCards(tx, brandId, userId);
  }

  /** A member's yes or no. Returns false when it was answered or replaced already. `percents`: the pillars' shares as they changed them. */
  async settle(tx: Tx, brandId: string, id: string, right: boolean, userId: string, percents?: number[]) {
    const row = await tx.brandStrategySection.findFirst({ where: { id, brandId } });
    if (!row) throw notFound('Không tìm thấy mục này.');
    if (row.status !== 'proposed' || row.proposedAt <= waitingSince()) return false;
    if (!right) {
      await tx.brandStrategySection.update({ where: { id }, data: { status: 'rejected' } });
      await this.audit.record(tx, { entity: 'brand_strategy', entityId: id, from: 'proposed', to: 'rejected', actorId: userId, reason: 'Đề xuất không đúng' });
      return true;
    }
    const data = strategyDataOf(row);
    let changed: { body: string; data: Prisma.InputJsonObject; sources: Prisma.InputJsonArray } | undefined;
    if (percents && data.pillars && percents.some((value, index) => value !== data.pillars![index]?.percent)) {
      if (percents.length !== data.pillars.length || !percentsAddUp(percents)) throw new ApiError(400, 'INVALID_INPUT', 'Tỉ lệ các trụ cột phải cộng đúng 100%.');
      const pillars = data.pillars.map((pillar, index) => ({ ...pillar, percent: percents[index] }));
      changed = { body: pillarsText(pillars), data: { ...data, pillars }, sources: [...strategySourcesOf(row), { type: 'owner', ref: 'percents' }] };
    }
    const current = await this.current(tx, brandId, row.section as StrategySection);
    if (current) await this.end(tx, current, userId, 'Có bản mới được xác nhận');
    await tx.brandStrategySection.update({ where: { id }, data: { ...changed, status: 'confirmed', confirmedAt: new Date(), confirmedById: userId, replacesId: current?.id ?? null } });
    await this.audit.record(tx, { entity: 'brand_strategy', entityId: id, from: 'proposed', to: 'confirmed', actorId: userId, reason: changed ? 'Xác nhận, đổi tỉ lệ' : 'Xác nhận đề xuất' });
    return true;
  }

  /** From the strategy page. */
  async confirm(tx: Tx, brandId: string, ids: string[], userId: string) {
    for (const id of new Set(ids)) if (!await this.settle(tx, brandId, id, true, userId)) throw conflict();
    await this.tidyCards(tx, brandId, userId);
  }

  /** Cards keep only the sections still waiting; one with none left is done. */
  async tidyCards(tx: Tx, brandId: string, userId: string) {
    const cards = await tx.actionCard.findMany({ where: { brandId, kind: 'strategy_review', state: 'pending' } });
    if (!cards.length) return;
    const rows = new Map((await tx.brandStrategySection.findMany({ where: { brandId, status: { in: ['proposed', 'confirmed'] } }, select: { id: true, status: true } })).map((row) => [row.id, row.status]));
    for (const card of cards) {
      const payload = card.payload as { body?: CardBody };
      const sections = payload.body?.sections ?? [];
      const left = sections.filter((row) => rows.get(row.id) === 'proposed');
      if (left.length === sections.length) continue;
      const kept = sections.filter((row) => rows.get(row.id) === 'confirmed').map((row) => row.id);
      await tx.actionCard.update({ where: { id: card.id }, data: left.length
        ? { payload: { ...payload, body: { ...payload.body, sections: left } } as Prisma.InputJsonObject }
        : kept.length ? { state: 'confirmed', confirmedAt: new Date(), actedById: userId, result: { action: 'primary', note: null, data: { keep: kept } } } : { state: 'expired' } });
    }
  }

  private closeQuestion(tx: Tx, brandId: string, section: StrategySection) {
    return tx.actionCard.updateMany({ where: { brandId, kind: 'question', state: 'pending', payload: { path: ['body', 'section'], equals: section } }, data: { state: 'expired' } });
  }

  /** What the team still only guesses, from the list in use or, before that, the one waiting for a yes. */
  async assumptions(db: Reader, brandId: string): Promise<{ row: BrandStrategySection; items: Assumption[] } | null> {
    const row = await this.current(db, brandId, 'assumptions') ?? (await this.waiting(db, brandId)).find((item) => item.section === 'assumptions');
    return row ? { row, items: strategyDataOf(row).assumptions ?? [] } : null;
  }

  /** The owner answered: the item is no longer open, on every list that still holds it. Its text stays, so nothing confirmed is rewritten. */
  async closeAssumption(tx: Tx, brandId: string, id: string) {
    for (const row of await tx.brandStrategySection.findMany({ where: { brandId, section: 'assumptions', status: { in: ['confirmed', 'proposed'] } } })) {
      const data = strategyDataOf(row);
      if (!data.assumptions?.some((item) => item.id === id)) continue;
      const assumptions = data.assumptions.map((item) => (item.id === id ? { ...item, status: 'answered' as const } : item));
      await tx.brandStrategySection.update({ where: { id: row.id }, data: { data: { ...data, assumptions } } });
    }
  }
}
