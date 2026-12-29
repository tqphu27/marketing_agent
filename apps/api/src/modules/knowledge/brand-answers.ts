import { Injectable } from '@nestjs/common';
import {
  brandAnswerLimit, brandFieldAdds, brandFieldLabels, brandFieldReadBy, brandFields,
  type BrandAnswerSource, type BrandField, type BrandFieldUse, type KnowledgeRef,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { AuditService } from '../audit/audit.service';
import { refuseHealthClaim } from './health-claims';

type Tx = Prisma.TransactionClient;

/** A confirmed answer as jobs read it, copied into each run's snapshot. */
export type AnswerItem = { field: BrandField; text: string; ref: KnowledgeRef };

/** A brand's confirmed answers in the profile's own order, so the same profile always gives the same prompt. */
export async function confirmedAnswers(db: Pick<Tx, 'brandAnswer'>, brandId: string): Promise<AnswerItem[]> {
  const rows = new Map((await db.brandAnswer.findMany({ where: { brandId, status: 'confirmed' }, select: { id: true, field: true, text: true } })).map((row) => [row.field, row]));
  return brandFields.flatMap((field) => {
    const row = rows.get(field);
    return row ? [{ field, text: row.text, ref: { id: row.id, key: 'brand.answer', version: 1, level: 'brand' as const, title: brandFieldLabels[field] } }] : [];
  });
}

export const answersFor = (answers: AnswerItem[] | undefined, use: BrandFieldUse) => (answers ?? []).filter((row) => brandFieldReadBy(row.field, use));

/** The `brand_answers` block of a prompt, or null with nothing this reader may use. */
export function answersBlock(answers: AnswerItem[] | undefined, use: BrandFieldUse) {
  const rows = answersFor(answers, use);
  if (!rows.length) return null;
  return [
    'Hồ sơ thương hiệu, chính họ xác nhận. Dùng để hiểu họ; chỉ nhắc điều hợp với việc đang làm, giữ đúng điều cần tránh, không nhắc điều họ không muốn công khai:',
    ...rows.map((row) => `- ${brandFieldLabels[row.field]}: ${row.text.replace(/\n/g, '\n  ')}`),
  ].join('\n');
}

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi-VN').trim();

/**
 * Answers in the brand's profile (plan 14.4, 8b). What a member writes counts at once; what the team picked up from the
 * chat or a link waits for their yes. An answer is never changed in place: the old one stays as `replaced`. Callers hold
 * the brand's lock.
 */
@Injectable()
export class BrandAnswerService {
  constructor(private readonly audit: AuditService) {}

  private current(tx: Tx, brandId: string, field: string) {
    return tx.brandAnswer.findFirst({ where: { brandId, field, status: 'confirmed' } });
  }

  private async replace(tx: Tx, id: string, userId: string, reason: string) {
    await tx.brandAnswer.update({ where: { id }, data: { status: 'replaced' } });
    await this.audit.record(tx, { entity: 'brand_answer', entityId: id, from: 'confirmed', to: 'replaced', actorId: userId, reason });
  }

  /** A member's own edit. Empty text clears the answer. */
  async save(tx: Tx, brandId: string, field: BrandField, text: string, seenId: string | null, userId: string) {
    const current = await this.current(tx, brandId, field);
    if ((current?.id ?? null) !== seenId) throw conflict();
    if (current?.text === text || (!current && !text)) return;
    if (current) await this.replace(tx, current.id, userId, text ? 'Sửa trong Hồ sơ' : 'Xoá trong Hồ sơ');
    if (!text) return;
    if (field !== 'facts.avoid') await refuseHealthClaim(tx, brandId, text);
    const { id } = await tx.brandAnswer.create({ data: { brandId, field, text, source: 'owner', status: 'confirmed', confirmedAt: new Date(), confirmedById: userId, createdById: userId } });
    await this.audit.record(tx, { entity: 'brand_answer', entityId: id, to: 'confirmed', actorId: userId, reason: `Trả lời: ${brandFieldLabels[field]}` });
    await this.closeQuestion(tx, brandId, field);
  }

  /** The answer to a question the chat asked: their own words, in use at once. */
  async answer(tx: Tx, brandId: string, field: BrandField, text: string, userId: string) {
    await this.save(tx, brandId, field, text, (await this.current(tx, brandId, field))?.id ?? null, userId);
  }

  /** Answered some other way: the chat's card asking the same thing has nothing left to ask. */
  private closeQuestion(tx: Tx, brandId: string, field: BrandField) {
    return tx.actionCard.updateMany({ where: { brandId, kind: 'question', state: 'pending', payload: { path: ['body', 'field'], equals: field } }, data: { state: 'expired' } });
  }

  /** Answers a member gives while doing something else: kept where the profile has none, never over one on file. */
  async fill(tx: Tx, brandId: string, rows: { field: BrandField; text: string }[], userId: string) {
    for (const { field, text } of rows) if (!await this.current(tx, brandId, field)) await this.save(tx, brandId, field, text, null, userId);
  }

  /** Something the team picked up. The newest proposal for a field takes the place of one still waiting, card included. */
  async propose(tx: Tx, brandId: string, field: BrandField, text: string, source: BrandAnswerSource, userId: string, sourceMessageId?: string) {
    if (field !== 'facts.avoid') await refuseHealthClaim(tx, brandId, text);
    const said = fold(text);
    const current = await this.current(tx, brandId, field);
    if (current && (brandFieldAdds(field) ? fold(current.text).split('\n').includes(said) : fold(current.text) === said)) return { known: 'confirmed' as const };
    const waiting = await tx.brandAnswer.findFirst({ where: { brandId, field, status: 'proposed' } });
    if (waiting && fold(waiting.text) === said) return { known: 'proposed' as const };
    if (waiting) {
      await tx.brandAnswer.update({ where: { id: waiting.id }, data: { status: 'replaced' } });
      await this.audit.record(tx, { entity: 'brand_answer', entityId: waiting.id, from: 'proposed', to: 'replaced', actorId: userId, reason: 'Có đề xuất mới hơn' });
      await tx.actionCard.updateMany({ where: this.cardOf(brandId, waiting.id), data: { state: 'expired' } });
    }
    const { id } = await tx.brandAnswer.create({ data: { brandId, field, text, source, createdById: userId, sourceMessageId } });
    await this.audit.record(tx, { entity: 'brand_answer', entityId: id, to: 'proposed', actorId: userId, reason: `Đề xuất: ${brandFieldLabels[field]}` });
    await this.closeQuestion(tx, brandId, field);
    return { id };
  }

  private cardOf(brandId: string, answerId: string): Prisma.ActionCardWhereInput {
    return { brandId, kind: 'fact_review', state: 'pending', payload: { path: ['body', 'answerId'], equals: answerId } };
  }

  /** A member's yes or no to a proposal, from its card or from the profile; a second one changes nothing. */
  async settle(tx: Tx, brandId: string, id: string, right: boolean, userId: string) {
    const proposal = await tx.brandAnswer.findFirst({ where: { id, brandId } });
    if (!proposal) throw notFound('Không tìm thấy đề xuất này.');
    if (proposal.status !== 'proposed') return;
    const now = new Date();
    if (right) {
      const field = proposal.field as BrandField;
      if (field !== 'facts.avoid') await refuseHealthClaim(tx, brandId, proposal.text);
      const current = await this.current(tx, brandId, field);
      const text = current && brandFieldAdds(field) ? `${current.text}\n${proposal.text}` : proposal.text;
      if (text.length > brandAnswerLimit) throw ruleViolation('ANSWER_TOO_LONG', `«${brandFieldLabels[field]}» đã gần đầy. Bạn rút gọn mục này trong Hồ sơ rồi xác nhận lại nhé.`);
      if (current) await this.replace(tx, current.id, userId, 'Có câu trả lời mới được xác nhận');
      await tx.brandAnswer.update({ where: { id }, data: { status: 'confirmed', text, confirmedAt: now, confirmedById: userId } });
    } else await tx.brandAnswer.update({ where: { id }, data: { status: 'rejected' } });
    await this.audit.record(tx, { entity: 'brand_answer', entityId: id, from: 'proposed', to: right ? 'confirmed' : 'rejected', actorId: userId, reason: right ? 'Xác nhận đề xuất' : 'Đề xuất không đúng' });
    // Settled in the profile: the card asking the same thing has its answer too.
    await tx.actionCard.updateMany({
      where: this.cardOf(brandId, id),
      data: { state: 'confirmed', confirmedAt: now, actedById: userId, result: { action: right ? 'primary' : 'secondary', note: null, data: null } },
    });
  }
}
