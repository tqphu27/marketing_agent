import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Patch, Post, Query, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { creatorTierSchema, paginationSchema, reasonSchema, userStatusSchema, versionSchema, type SessionUser } from '@campaign/shared';
import { Prisma, type UserStatus, type CreatorTier } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { Roles } from '../auth/access.guard';
import { CreatorsModule } from '../creators/creators.module';
import { CreatorsService } from '../creators/creators.service';
import { FilesModule } from '../files/files.module';
import { FilesService } from '../files/files.service';
import { JobsService, queues } from '../jobs/jobs.service';
import { UsersModule, UsersService } from '../users/users.module';

const staffRole = z.enum(['ops', 'finance', 'admin']);
const staffRoles = staffRole.options;
type StaffRole = z.infer<typeof staffRole>;
const uuid = new ZodBody(z.uuid());
const pgQuery = new ZodBody(paginationSchema);
const statusAction = new ZodBody(versionSchema.extend({ status: userStatusSchema, reason: reasonSchema }));
const tierAction = new ZodBody(versionSchema.extend({ tier: creatorTierSchema, reason: reasonSchema }));
const roleAction = new ZodBody(versionSchema.extend({ role: staffRole, reason: reasonSchema }));
const staffInput = new ZodBody(z.object({
  name: z.string().trim().min(1).max(120), email: z.email().toLowerCase(), role: staffRole,
}));
const appealOpen = new ZodBody(z.object({ reason: reasonSchema }));
const appealDecision = new ZodBody(versionSchema.extend({ accepted: z.boolean(), reason: reasonSchema }));

@Injectable()
class AppealsRepository {
  constructor(private readonly db: Database) {}

  list() {
    return this.db.appeal.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: 100 });
  }

  get(tx: Prisma.TransactionClient, id: string) {
    return tx.appeal.findUnique({ where: { id } });
  }

  create(tx: Prisma.TransactionClient, userId: string, reason: string) {
    return tx.appeal.create({ data: { userId, reason } });
  }

  async resolve(tx: Prisma.TransactionClient, id: string, version: number, decision: string, decidedBy: string) {
    const result = await tx.appeal.updateMany({
      where: { id, version, status: 'open' },
      data: { decision, decidedBy, status: 'resolved', version: { increment: 1 } },
    });
    return result.count === 1;
  }
}

@Injectable()
class UserAdminService {
  constructor(
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly creators: CreatorsService,
    private readonly appeals: AppealsRepository,
    private readonly audit: AuditService,
  ) {}

  list(page: number, pageSize: number) {
    return this.users.page(page, pageSize);
  }

  async create(input: { name: string; email: string; role: StaffRole }) {
    try {
      return await this.users.transaction((tx) => this.users.create(input, tx));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict('Email đã có tài khoản.');
      throw error;
    }
  }

  async status(id: string, input: { version: number; status: UserStatus; reason: string }, actor: SessionUser) {
    return this.users.transaction(async (tx) => {
      const row = await this.users.get(id, tx);
      if (!row) throw notFound();
      if (id === actor.id || (actor.role === 'ops' && staffRole.safeParse(row.role).success)) {
        throw new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền sửa trạng thái tài khoản này.');
      }
      if (row.version !== input.version) throw conflict();
      if (row.status === input.status) return row;
      if (!await this.users.update(tx, id, input.version, { status: input.status })) throw conflict();
      if (input.status === 'locked') await this.auth.revokeUser(tx, id);
      await this.audit.record(tx, {
        entity: 'user_status', entityId: id, from: row.status, to: input.status, actorId: actor.id, reason: input.reason,
      });
      return this.users.get(id, tx);
    });
  }

  async role(id: string, input: { version: number; role: StaffRole; reason: string }, actorId: string) {
    return this.users.transaction(async (tx) => {
      const row = await this.users.get(id, tx);
      if (!row) throw notFound();
      if (id === actorId || !staffRoles.some((role) => role === row.role)) {
        throw ruleViolation('ROLE_CHANGE_UNAVAILABLE', 'Chỉ đổi được vai trò cho tài khoản nội bộ khác.');
      }
      if (!await this.users.update(tx, id, input.version, { role: input.role })) throw conflict();
      await this.auth.revokeUser(tx, id);
      await this.audit.record(tx, { entity: 'user_role', entityId: id, from: row.role, to: input.role, actorId, reason: input.reason });
      return this.users.get(id, tx);
    });
  }

  async tier(id: string, input: { version: number; tier: CreatorTier; reason: string }, actorId: string) {
    return this.users.transaction(async (tx) => {
      const user = await this.users.get(id, tx);
      if (!user || user.role !== 'creator') throw notFound();
      if (input.version !== user.version || !await this.users.update(tx, id, input.version, {})) throw conflict();
      return this.creators.assignTier(tx, id, input.tier, actorId, input.reason);
    });
  }

  appealsList() {
    return this.appeals.list();
  }

  async appeal(userId: string, reason: string) {
    try {
      return await this.users.transaction(async (tx) => {
        const user = await this.users.get(userId, tx);
        if (user?.status !== 'restricted') throw ruleViolation('APPEAL_UNAVAILABLE', 'Chỉ tài khoản đang bị hạn chế mới gửi được kháng nghị.');
        const row = await this.appeals.create(tx, userId, reason);
        await this.audit.record(tx, { entity: 'appeal', entityId: row.id, to: 'open', actorId: userId, reason });
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict('Bạn đã có kháng nghị chờ xử lý.');
      throw error;
    }
  }

  async decide(id: string, input: { version: number; accepted: boolean; reason: string }, actorId: string) {
    return this.users.transaction(async (tx) => {
      const row = await this.appeals.get(tx, id);
      if (!row) throw notFound();
      if (!await this.appeals.resolve(tx, id, input.version, input.reason, actorId)) throw conflict();
      if (input.accepted) {
        const user = await this.users.get(row.userId, tx);
        if (user?.status === 'restricted') {
          if (!await this.users.update(tx, user.id, user.version, { status: 'active' })) throw conflict();
          await this.audit.record(tx, { entity: 'user_status', entityId: user.id, from: 'restricted', to: 'active', actorId, reason: input.reason });
        }
      }
      await this.audit.record(tx, { entity: 'appeal', entityId: id, from: 'open', to: 'resolved', actorId, reason: input.reason });
      return this.appeals.get(tx, id);
    });
  }
}

@Controller()
class UserAdminController {
  constructor(private readonly users: UserAdminService) {}

  @Roles('ops', 'admin')
  @Get('admin/users')
  list(@Query(pgQuery) input: { page: number; pageSize: number }) {
    return this.users.list(input.page, input.pageSize);
  }

  @Roles('admin')
  @Post('admin/users')
  create(@Body(staffInput) input: { name: string; email: string; role: StaffRole }) {
    return this.users.create(input);
  }

  @Roles('ops', 'admin')
  @Patch('admin/users/:id/status')
  status(
    @Param('id', uuid) id: string, @Body(statusAction) input: { version: number; status: UserStatus; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.status(id, input, request.session.user);
  }

  @Roles('ops', 'admin')
  @Patch('admin/users/:id/tier')
  tier(
    @Param('id', uuid) id: string, @Body(tierAction) input: { version: number; tier: CreatorTier; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.tier(id, input, request.session.user.id);
  }

  @Roles('admin')
  @Patch('admin/users/:id/role')
  role(
    @Param('id', uuid) id: string, @Body(roleAction) input: { version: number; role: StaffRole; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.role(id, input, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Get('admin/appeals')
  appeals() {
    return this.users.appealsList();
  }

  @Post('appeals')
  appeal(@Body(appealOpen) input: { reason: string }, @Req() request: AuthenticatedRequest) {
    return this.users.appeal(request.session.user.id, input.reason);
  }

  @Roles('ops', 'admin')
  @Post('admin/appeals/:id/resolve')
  @HttpCode(200)
  decide(
    @Param('id', uuid) id: string, @Body(appealDecision) input: { version: number; accepted: boolean; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.decide(id, input, request.session.user.id);
  }
}

@Injectable()
class CleanupWorker implements OnApplicationBootstrap {
  constructor(private readonly jobs: JobsService, private readonly auth: AuthService, private readonly files: FilesService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.cleanup, async () => {
      await this.auth.cleanup();
      await this.files.cleanup();
    });
    await this.jobs.schedule(queues.cleanup, '0 20 * * *');
  }
}

@Module({
  imports: [AuditModule, AuthModule, CreatorsModule, FilesModule, UsersModule],
  controllers: [UserAdminController],
  providers: [AppealsRepository, UserAdminService, CleanupWorker],
})
export class UserAdminModule {}
