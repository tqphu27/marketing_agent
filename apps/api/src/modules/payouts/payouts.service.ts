import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { payoutPreviewResponseSchema, payoutResponseSchema } from '@campaign/shared';
import type { PayoutStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { PAYOUT_PROVIDER, type PayoutProvider } from '../../integrations/payouts';
import { AuditService } from '../audit/audit.service';
import { CreatorsService } from '../creators/creators.service';
import { LedgerService } from '../ledger/ledger.module';
import { TasksService } from '../tasks/tasks.service';
import { PayoutsRepository, type PayoutRecord } from './payouts.repository';

const proofSchema = z.object({
  actorId: z.uuid(),
  expires: z.int().positive(),
  rows: z.array(z.object({ id: z.uuid(), version: z.int().nonnegative() })).min(1).max(50),
});

@Injectable()
export class PayoutsService {
  constructor(
    private readonly repository: PayoutsRepository,
    private readonly tasks: TasksService,
    private readonly creators: CreatorsService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(PAYOUT_PROVIDER) private readonly provider: PayoutProvider,
  ) {}

  async sync(id: string) {
    await this.tasks.transaction(async (tx) => {
      const { task, work } = await this.tasks.context(id, tx);
      if (!task.postedAt) return;
      const current = await this.repository.byTask(tx, id);
      if (current?.status === 'paid') return;
      const status = { posted: 'reconciling', approved: 'ready', disputed: 'held', cancelled: 'void', replaced: 'void' } as const;
      const next = status[task.status as keyof typeof status];
      if (!next || current?.status === next) return;
      if (current) {
        if (!await this.repository.update(tx, current, { status: next })) throw conflict();
        await this.audit.record(tx, { entity: 'payout', entityId: current.id, from: current.status, to: next, rule: 'task.sync' });
      } else {
        const created = await this.repository.create(tx, {
          taskId: id, gross: work.fee, net: work.fee, status: next, idempotencyKey: `task:${id}`,
        });
        await this.audit.record(tx, { entity: 'payout', entityId: created.id, to: created.status, rule: 'task.sync' });
      }
    });
  }

  async list(status?: PayoutStatus, userId?: string) {
    const creatorId = userId ? (await this.creators.requireProfile(userId)).id : undefined;
    return (await this.repository.list(status, creatorId)).map((row) => this.view(row));
  }

  async get(userId: string, id: string) {
    const creator = await this.creators.requireProfile(userId);
    const row = await this.repository.get(creator.id, id);
    if (!row) throw notFound();
    return this.view(row);
  }

  async preview(ids: string[], actorId: string) {
    const rows = await this.repository.byIds(ids);
    if (ids.length !== rows.length) throw notFound('Không tìm thấy một hoặc nhiều khoản chi.');
    if (rows.some((row) => row.status !== 'ready')) throw conflict('Một hoặc nhiều khoản chưa sẵn sàng để chi trả.');
    const total = rows.reduce((sum, row) => sum + row.net, 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw ruleViolation('AMOUNT_TOO_LARGE', 'Chọn ít khoản chi hơn.');
    const expires = Date.now() + this.config.PAYOUT_CONFIRM_TTL_MINUTES * 60_000;
    const payload = Buffer.from(JSON.stringify({
      actorId, expires, rows: rows.map(({ id, version }) => ({ id, version })),
    })).toString('base64url');
    return payoutPreviewResponseSchema.parse({
      count: rows.length, total: Number(total), confirmation: `${payload}.${this.sign(payload)}`,
      expiresAt: new Date(expires).toISOString(), simulated: true,
    });
  }

  async confirm(confirmation: string, reference: string, key: string, actorId: string) {
    const proof = this.verifyProof(confirmation, actorId);
    const ids = proof.rows.map(({ id }) => id);
    const versions = new Map(proof.rows.map(({ id, version }) => [id, version]));
    const prefix = `batch:${createHash('sha256').update(key).digest('hex')}:`;
    return this.tasks.transaction(async (tx) => {
      await this.repository.lockBatch(tx, prefix);
      const previous = await this.repository.byBatch(tx, prefix);
      if (previous.length) {
        if (previous.length !== ids.length ||
          previous.some((row) => row.idempotencyKey !== `${prefix}${row.id}` || !versions.has(row.id) || row.providerRef !== reference)) {
          throw conflict('Mã giao dịch đã được dùng cho nhóm khoản chi khác.');
        }
        return previous.map((row) => this.view(row));
      }
      if (proof.expires <= Date.now()) throw ruleViolation('CONFIRMATION_EXPIRED', 'Mã xác nhận đã hết hạn. Hãy xem lại danh sách chi trả.');
      const rows = await this.repository.byIds(ids, tx);
      if (rows.length !== ids.length) throw notFound();
      rows.sort((a, b) => a.task.workPackage.campaign.id.localeCompare(b.task.workPackage.campaign.id) || a.id.localeCompare(b.id));
      for (const row of rows) await this.pay(tx, row, versions.get(row.id)!, prefix, reference, actorId);
      return (await this.repository.byIds(ids, tx)).map((row) => this.view(row));
    });
  }

  private async pay(
    tx: Prisma.TransactionClient, snapshot: PayoutRecord, version: number, prefix: string, reference: string, actorId: string,
  ) {
    const { task, work } = await this.tasks.context(snapshot.taskId, tx);
    const row = await this.repository.byTask(tx, task.id);
    if (!row || row.version !== version || row.status !== 'ready' || task.status !== 'approved') {
      throw conflict('Danh sách chi trả đã thay đổi. Hãy xem lại trước khi xác nhận.');
    }
    const payment = await this.provider.record({ reference, amount: row.net });
    const key = `${prefix}${row.id}`;
    if (!await this.repository.update(tx, row, {
      status: 'paid', paidAt: new Date(), providerRef: payment.reference, idempotencyKey: key,
    })) throw conflict();
    await this.ledger.record(tx, { campaignId: work.campaignId, payoutId: row.id, type: 'payout', amount: row.gross, idempotencyKey: key });
    await this.audit.record(tx, { entity: 'payout', entityId: row.id, from: row.status, to: 'paid', actorId, reason: payment.reference });
    const updated = await this.tasks.change(tx, task, 'paid', actorId, 'payout.paid');
    const userId = await this.tasks.creatorUserId(task.creatorId, tx);
    await this.tasks.notify(tx, userId, 'payout.paid', task.id, updated.version);
  }

  private view(row: PayoutRecord) {
    return payoutResponseSchema.parse({
      ...row, campaignName: row.task.workPackage.campaign.name, creatorName: row.task.creator.user.name,
      gross: Number(row.gross), taxWithheld: Number(row.taxWithheld), net: Number(row.net), simulated: true,
      reference: row.providerRef, paidAt: row.paidAt?.toISOString() ?? null,
    });
  }

  private verifyProof(token: string, actorId: string) {
    const invalid = () => ruleViolation('INVALID_CONFIRMATION', 'Mã xác nhận không hợp lệ. Hãy tạo lại bản xem trước.');
    const [payload, signature, ...extra] = token.split('.');
    if (!payload || !signature || extra.length || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(this.sign(payload), 'hex'))) throw invalid();
    try {
      const result = proofSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
      if (result.actorId === actorId) return result;
    } catch {
      throw invalid();
    }
    throw invalid();
  }

  private sign(value: string) {
    return createHmac('sha256', this.config.SESSION_SECRET).update(`payout-preview:${value}`).digest('hex');
  }
}
