import { Controller, Get, Injectable, Param, Query, Req } from '@nestjs/common';
import { brandAttentionReasons, brandOverviewPageSchema, brandOverviewQuerySchema, type BrandOverview, type JourneyStage } from '@campaign/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { AuditService } from '../audit/audit.service';
import { stageOf } from './stage';

/** Below this, a brand that has paid before is flagged; a pending top-up card flags it at any balance. */
const LOW_BALANCE = 50;
const VIEW_WINDOW_MS = 10 * 60_000;
const uuid = new ZodBody(z.uuid());
const overviewQuery = new ZodBody(brandOverviewQuerySchema);

type Row = {
  id: string; name: string; created_at: Date; owner_name: string | null; owner_contact: string | null; balance: number;
  pending: number; overdue: number; expired_recent: number; last_brand: Date | null; last_activity: Date | null; done: string[];
  f_overdue: boolean; f_expired: boolean; f_low: boolean; f_inactive: boolean; total: bigint; attention_total: bigint;
};

/**
 * One query computes every brand's counters, flags, filter, order and page, so the list scales with the page size
 * rather than the number of brands. Overdue cards are counted from the deadline itself, not the expiry job's state.
 */
@Injectable()
export class BrandOverviewService {
  constructor(private readonly database: Database, private readonly audit: AuditService) {}

  async list(query: z.infer<typeof brandOverviewQuerySchema>, only?: string) {
    const search = only ? Prisma.sql`WHERE b.id = ${only}::uuid`
      : query.q ? Prisma.sql`WHERE b.name ILIKE ${`%${query.q.replace(/[\\%_]/g, '\\$&')}%`}` : Prisma.empty;
    const filter = query.filter === 'attention' ? Prisma.sql`WHERE attention` : Prisma.empty;
    const rows = await this.database.$queryRaw<Row[]>`
      WITH stats AS (
        SELECT b.id, b.name, b.created_at,
          owner.name AS owner_name, owner.contact AS owner_contact,
          COALESCE((SELECT l.balance_after FROM credit_ledger l WHERE l.account_id = b.id ORDER BY l.created_at DESC LIMIT 1), 0) AS balance,
          EXISTS (SELECT 1 FROM credit_ledger l WHERE l.account_id = b.id) AS has_ledger,
          (SELECT count(*) FROM action_cards c WHERE c.brand_id = b.id AND c.state = 'pending' AND c.expires_at > now())::int AS pending,
          (SELECT count(*) FROM action_cards c WHERE c.brand_id = b.id AND c.state = 'pending' AND c.expires_at > now()
            AND (c.payload->>'dueAt')::timestamptz < now())::int AS overdue,
          (SELECT count(*) FROM action_cards c WHERE c.brand_id = b.id AND c.state IN ('pending', 'expired')
            AND c.expires_at <= now() AND c.expires_at > now() - interval '7 days')::int AS expired_recent,
          EXISTS (SELECT 1 FROM action_cards c WHERE c.brand_id = b.id AND c.kind = 'budget_raise' AND c.state = 'pending' AND c.expires_at > now()) AS wants_topup,
          GREATEST(
            (SELECT max(m.created_at) FROM chat_messages m WHERE m.brand_id = b.id AND m.role = 'user'),
            (SELECT max(c.confirmed_at) FROM action_cards c WHERE c.brand_id = b.id)
          ) AS last_brand,
          (SELECT max(m.created_at) FROM chat_messages m WHERE m.brand_id = b.id) AS last_activity,
          ARRAY(SELECT DISTINCT c.kind FROM action_cards c WHERE c.brand_id = b.id AND c.state = 'confirmed' AND c.result->>'action' = 'primary') AS done
        FROM brands b
        LEFT JOIN LATERAL (
          SELECT u.name, COALESCE(u.email, u.phone) AS contact FROM brand_members bm JOIN users u ON u.id = bm.user_id
          WHERE bm.brand_id = b.id AND bm.role = 'brand_owner' ORDER BY bm.created_at LIMIT 1
        ) owner ON true
        ${search}
      ), flagged AS (
        SELECT *, overdue > 0 AS f_overdue, expired_recent > 0 AS f_expired,
          (wants_topup OR (has_ledger AND balance < ${LOW_BALANCE})) AS f_low,
          (pending > 0 AND COALESCE(last_brand, created_at) < now() - interval '7 days') AS f_inactive
        FROM stats
      ), scored AS (
        SELECT *, (f_overdue OR f_expired OR f_low OR f_inactive) AS attention,
          f_overdue::int + f_expired::int + f_low::int + f_inactive::int AS score,
          count(*) FILTER (WHERE f_overdue OR f_expired OR f_low OR f_inactive) OVER () AS attention_total
        FROM flagged
      )
      SELECT *, count(*) OVER () AS total FROM scored ${filter}
      ORDER BY score DESC, overdue DESC, last_activity DESC NULLS LAST, name, id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
    const counts = rows[0] ? { total: Number(rows[0].total), attention: Number(rows[0].attention_total) } : await this.totals(query);
    return brandOverviewPageSchema.parse({
      data: rows.map((row) => this.toOverview(row)),
      meta: { page: query.page, pageSize: query.pageSize, ...counts },
    });
  }

  /** A page past the end has no rows to carry the window counts. */
  private async totals(query: z.infer<typeof brandOverviewQuerySchema>) {
    const total = await this.database.brand.count({ where: query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {} });
    return { total: query.filter === 'attention' ? 0 : total, attention: 0 };
  }

  /**
   * Staff reading a customer's conversation leaves a trace, once per person per brand every 10 minutes: page loads
   * often fire twice (dev double render, back/forward), and a log of duplicates hides the visits that matter.
   */
  async open(id: string, actorId: string) {
    const [brand] = (await this.list({ filter: 'all', page: 1, pageSize: 1 }, id)).data;
    if (!brand) throw notFound();
    await this.database.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`brand-view:${actorId}:${id}`}))`;
      const recent = await tx.auditEvent.findFirst({
        where: { entity: 'brand', entityId: id, actorId, to: 'conversation_viewed', at: { gt: new Date(Date.now() - VIEW_WINDOW_MS) } }, select: { id: true },
      });
      if (!recent) await this.audit.record(tx, { entity: 'brand', entityId: id, to: 'conversation_viewed', actorId, reason: 'Mở trang thương hiệu và xem cuộc trò chuyện' });
    });
    return brand;
  }

  private toOverview(row: Row): BrandOverview {
    const flags = { overdue: row.f_overdue, expired: row.f_expired, low_balance: row.f_low, inactive: row.f_inactive };
    return {
      id: row.id, name: row.name, ownerName: row.owner_name, ownerContact: row.owner_contact, createdAt: row.created_at.toISOString(),
      stage: stageOf(new Set(row.done)) as JourneyStage, pending: row.pending, overdue: row.overdue, expiredRecent: row.expired_recent,
      balance: row.balance, lastBrandActivityAt: row.last_brand?.toISOString() ?? null, lastActivityAt: row.last_activity?.toISOString() ?? null,
      attention: brandAttentionReasons.filter((reason) => flags[reason]),
    };
  }
}

@Controller('admin/brands')
export class BrandOverviewController {
  constructor(private readonly overview: BrandOverviewService) {}

  @Roles('ops', 'admin')
  @Get()
  list(@Query(overviewQuery) query: z.infer<typeof brandOverviewQuerySchema>) {
    return this.overview.list(query);
  }

  @Roles('ops', 'admin')
  @Get(':id')
  open(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.overview.open(id, request.session.user.id);
  }
}
