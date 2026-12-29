import { refuseHealthClaim } from './health-claims';
import { Injectable } from '@nestjs/common';
import { brandFactsSchema, factLimit, type FactInput } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { factsRead, readableFacts } from './knowledge.service';

/**
 * What the team remembers about a shop (plan 7.4, 4d). Staff propose facts; an admin confirms or turns them down; a
 * confirmed fact that stops being true is invalidated or replaced, never deleted. Writers read the confirmed ones.
 * In the chat the team proposes one with a "Đúng không?" card, and the owner's tap confirms it or turns it down (6b).
 */
@Injectable()
export class FactService {
  constructor(private readonly database: Database, private readonly audit: AuditService) {}

  async list(brandId: string) {
    if (!await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
    const rows = await this.database.brandFact.findMany({ where: { brandId, scope: 'brand' }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 200 });
    const read = new Set((await factsRead(this.database, brandId)).map((row) => row.id));
    const people = new Set(rows.flatMap((row) => [row.confirmedById, row.createdById]).filter((id): id is string => Boolean(id)));
    const users = await this.database.user.findMany({ where: { id: { in: [...people] } }, select: { id: true, name: true } });
    const nameOf = (id: string | null) => users.find((user) => user.id === id)?.name ?? null;
    const textOf = (id: string | null) => rows.find((row) => row.id === id)?.text ?? null;
    return brandFactsSchema.parse({
      limit: factLimit,
      data: rows.map((row) => ({
        id: row.id, topic: row.topic, text: row.text, status: row.status,
        valid: row.status === 'confirmed' && !row.invalidatedAt && !row.supersededById, read: read.has(row.id),
        invalidatedAt: row.invalidatedAt?.toISOString() ?? null, replacedByText: textOf(row.supersededById), replacesText: textOf(row.replacesId),
        lastConfirmedAt: row.lastConfirmedAt?.toISOString() ?? null, confirmedByName: nameOf(row.confirmedById), createdByName: nameOf(row.createdById),
        createdAt: row.createdAt.toISOString(), isDemo: row.isDemo,
      })),
    });
  }

  async create(brandId: string, input: FactInput, actorId: string, joined?: Prisma.TransactionClient, sourceMessageId?: string) {
    return this.within(joined, async (tx) => {
      if (!await tx.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound();
      if (input.replacesId) {
        const old = await tx.brandFact.findFirst({ where: { id: input.replacesId, ...readableFacts(brandId) } });
        if (!old) throw new ApiError(409, 'FACT_NOT_VALID', 'Chỉ thay được một ghi nhớ đang dùng của thương hiệu này.');
        if (old.topic !== input.topic) throw new ApiError(422, 'TOPIC_MISMATCH', 'Ghi nhớ thay thế phải cùng chủ đề với ghi nhớ cũ.');
      }
      await refuseHealthClaim(tx, brandId, input.text);
      const fact = await tx.brandFact.create({ data: { brandId, topic: input.topic, text: input.text, replacesId: input.replacesId, createdById: actorId, sourceMessageId } });
      await this.audit.record(tx, { entity: 'brand_fact', entityId: fact.id, to: 'proposed', actorId, reason: input.replacesId ? 'Đề xuất thay ghi nhớ' : 'Thêm ghi nhớ' });
      return { id: fact.id };
    });
  }

  /** What a member answered to the team's own question: their words, in use at once. Callers hold the brand's lock. */
  async told(tx: Prisma.TransactionClient, brandId: string, topic: 'reaction' | 'other', text: string, userId: string) {
    const now = new Date();
    const fact = await tx.brandFact.create({ data: { brandId, topic, text, status: 'confirmed', createdById: userId, confirmedById: userId, lastConfirmedAt: now, validFrom: now } });
    await this.audit.record(tx, { entity: 'brand_fact', entityId: fact.id, to: 'confirmed', actorId: userId, reason: 'Trả lời câu hỏi của đội' });
  }

  /**
   * Confirming makes a proposal count; a fact that replaces another ends the old one in the same step. Done once: a
   * second call changes nothing. If the old fact ended meanwhile, the new one still counts on its own.
   */
  async confirm(id: string, actorId: string, joined?: Prisma.TransactionClient) {
    return this.within(joined, async (tx) => {
      const fact = await this.find(tx, id);
      const now = new Date();
      const changed = await tx.brandFact.updateMany({ where: { id, status: 'proposed' }, data: { status: 'confirmed', confirmedById: actorId, lastConfirmedAt: now, validFrom: now } });
      if (changed.count) {
        await this.audit.record(tx, { entity: 'brand_fact', entityId: id, from: 'proposed', to: 'confirmed', actorId, reason: 'Xác nhận ghi nhớ' });
        if (fact.replacesId) {
          const ended = await tx.brandFact.updateMany({ where: { id: fact.replacesId, ...readableFacts(fact.brandId) }, data: { supersededById: id, invalidatedAt: now } });
          if (ended.count) await this.audit.record(tx, { entity: 'brand_fact', entityId: fact.replacesId, from: 'confirmed', to: 'superseded', actorId, reason: 'Đã có ghi nhớ thay thế' });
        }
      } else if (fact.status !== 'confirmed') {
        throw new ApiError(409, 'FACT_NOT_OPEN', 'Ghi nhớ này đã bị đánh dấu không đúng.');
      }
      return { id, status: 'confirmed' as const };
    });
  }

  /** A proposal that is not true. */
  async reject(id: string, actorId: string, joined?: Prisma.TransactionClient) {
    return this.within(joined, async (tx) => {
      const fact = await this.find(tx, id);
      const changed = await tx.brandFact.updateMany({ where: { id, status: 'proposed' }, data: { status: 'rejected' } });
      if (changed.count) await this.audit.record(tx, { entity: 'brand_fact', entityId: id, from: 'proposed', to: 'rejected', actorId, reason: 'Ghi nhớ không đúng' });
      else if (fact.status !== 'rejected') throw new ApiError(409, 'FACT_NOT_OPEN', 'Chỉ đánh dấu không đúng được ghi nhớ còn là đề xuất.');
      return { id, status: 'rejected' as const };
    });
  }

  /** A confirmed fact that is no longer true: writers stop reading it; it stays in the list. */
  async invalidate(id: string, actorId: string, joined?: Prisma.TransactionClient) {
    return this.within(joined, async (tx) => {
      const fact = await this.find(tx, id);
      const changed = await tx.brandFact.updateMany({ where: { id, ...readableFacts(fact.brandId) }, data: { invalidatedAt: new Date() } });
      if (changed.count) await this.audit.record(tx, { entity: 'brand_fact', entityId: id, from: 'confirmed', to: 'invalidated', actorId, reason: 'Ghi nhớ hết hiệu lực' });
      else if (!fact.invalidatedAt) throw new ApiError(409, 'FACT_NOT_VALID', 'Chỉ cho hết hiệu lực được ghi nhớ đang dùng.');
      return { id };
    });
  }

  /** The owner's answer on a "Đúng không?" card. Staff may have settled the fact first; the owner's word still decides. */
  async answer(tx: Prisma.TransactionClient, brandId: string, id: string, right: boolean, userId: string) {
    const fact = await tx.brandFact.findFirst({ where: { id, brandId }, select: { status: true, invalidatedAt: true } });
    if (!fact) throw notFound();
    if (fact.status === 'proposed') await (right ? this.confirm(id, userId, tx) : this.reject(id, userId, tx));
    else if (!right && fact.status === 'confirmed' && !fact.invalidatedAt) await this.invalidate(id, userId, tx);
  }

  /** Inside the caller's transaction when there is one (the owner's card settles with the fact), else in its own. */
  private within<T>(joined: Prisma.TransactionClient | undefined, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return joined ? work(joined) : this.database.$transaction(work);
  }

  private async find(tx: Prisma.TransactionClient, id: string) {
    const fact = await tx.brandFact.findUnique({ where: { id } });
    if (!fact) throw notFound();
    return fact;
  }
}
