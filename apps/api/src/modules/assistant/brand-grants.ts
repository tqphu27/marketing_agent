import { Body, Controller, Get, Headers, HttpCode, Injectable, Param, Post, Req } from '@nestjs/common';
import { brandAllowanceSchema, brandGrantInputSchema, type BrandGrantInput } from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { conflict, notFound } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/access.guard';
import { modelAllowance } from '../knowledge/model-allowance';
import { lockBrand, nextCreditEntry } from './credit-balance';
import { VideoWorkflow } from './video-workflow';

const uuid = new ZodBody(z.uuid());

/** An admin gives a brand more model allowance or credit. The request's key is the id of what it writes, so it lands once. */
@Injectable()
export class BrandGrantsService {
  constructor(private readonly database: Database, private readonly audit: AuditService, private readonly videoWorkflow: VideoWorkflow) {}

  async allowance(brandId: string) {
    if (!await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound('Không tìm thấy thương hiệu.');
    const [{ granted, left }, { balance }] = await Promise.all([modelAllowance(this.database, brandId), nextCreditEntry(this.database, brandId)]);
    return brandAllowanceSchema.parse({ grantedMicroUsd: granted, leftMicroUsd: left, credits: balance });
  }

  async grant(brandId: string, id: string, { microUsd, credits, reason }: BrandGrantInput, actorId: string) {
    await this.database.$transaction(async (tx) => {
      if (!await tx.brand.findUnique({ where: { id: brandId }, select: { id: true } })) throw notFound('Không tìm thấy thương hiệu.');
      await lockBrand(tx, brandId);
      const [grant, entry] = await Promise.all([tx.brandModelGrant.findUnique({ where: { id } }), tx.creditLedger.findUnique({ where: { id } })]);
      if (grant || entry) {
        const same = (grant?.brandId ?? brandId) === brandId && (entry?.accountId ?? brandId) === brandId && (grant?.microUsd ?? 0) === microUsd && (entry?.credits ?? 0) === credits;
        if (!same) throw conflict('Lần cấp trước đã được ghi với số khác. Xem lại số hiện có rồi cấp tiếp nếu cần.');
        return;
      }
      const record = (to: string, amount: string) => this.audit.record(tx, { entity: 'brand', entityId: brandId, brandIds: [brandId], to, actorId, reason: `${amount} · ${reason}` });
      if (microUsd) {
        await tx.brandModelGrant.create({ data: { id, brandId, microUsd } });
        await record('model_allowance_granted', `${microUsd} micro-USD`);
      }
      if (credits) {
        const { balance, createdAt } = await nextCreditEntry(tx, brandId);
        await tx.creditLedger.create({ data: { id, accountId: brandId, type: 'topup', credits, balanceAfter: balance + credits, createdAt, note: 'Được cấp thêm' } });
        await record('credit_granted', `${credits} credit`);
        // Posts that waited for credit go on. Their top-up cards close; one that is still short sends a new card.
        const waiting = await tx.jobRun.findMany({ where: { brandId, state: 'waiting_credit' }, select: { id: true } });
        if (waiting.length) await tx.actionCard.updateMany({
          where: { brandId, kind: 'budget_raise', state: 'pending', OR: waiting.map((run) => ({ payload: { path: ['workflowRunId'], equals: run.id } })) }, data: { state: 'expired' },
        });
        await this.videoWorkflow.resumeCredit(tx, brandId, { actor: 'staff', actorId });
      }
    });
    return this.allowance(brandId);
  }
}

@Controller('admin/brands/:id')
export class BrandGrantsController {
  constructor(private readonly grants: BrandGrantsService) {}

  @Roles('ops', 'admin')
  @Get('allowance')
  allowance(@Param('id', uuid) id: string) {
    return this.grants.allowance(id);
  }

  @Roles('admin')
  @Post('grants')
  @HttpCode(200)
  grant(@Param('id', uuid) id: string, @Body(new ZodBody(brandGrantInputSchema)) body: BrandGrantInput, @Headers('idempotency-key') key: unknown, @Req() request: AuthenticatedRequest) {
    return this.grants.grant(id, uuid.transform(key) as string, body, request.session.user.id);
  }
}
