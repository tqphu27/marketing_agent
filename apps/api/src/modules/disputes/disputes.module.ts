import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { reasonSchema, taskStatusSchema, versionSchema, type TaskStatus } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { FilesModule } from '../files/files.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { TasksModule } from '../tasks/tasks.module';
import { UsersModule } from '../users/users.module';
import { DisputesRepository } from './disputes.repository';
import { DisputesService } from './disputes.service';

const uuid = new ZodBody(z.uuid());
const open = new ZodBody(versionSchema.extend({ reason: reasonSchema }));
const resolve = new ZodBody(versionSchema.extend({ reason: reasonSchema, target: taskStatusSchema }));
const message = new ZodBody(z.object({ body: reasonSchema, fileIds: z.array(z.uuid()).max(10).default([]) }));

@Controller()
class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Roles('creator')
  @Post('creator/tasks/:id/disputes')
  open(@Param('id', uuid) id: string, @Body(open) body: { version: number; reason: string }, @Req() request: AuthenticatedRequest) {
    return this.disputes.open(id, body.version, body.reason, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Post('admin/tasks/:id/report-removed')
  @HttpCode(200)
  reportRemoved(@Param('id', uuid) id: string, @Body(open) body: { version: number; reason: string }, @Req() request: AuthenticatedRequest) {
    return this.disputes.reportRemoved(id, body.version, body.reason, request.session.user.id);
  }

  @Roles('ops', 'admin')
  @Get('admin/disputes')
  list() {
    return this.disputes.list();
  }

  @Roles('ops', 'admin')
  @Get('admin/disputes/:id')
  adminDetail(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.disputes.detail(id, request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member', 'ops', 'admin')
  @Get('disputes/:id')
  detail(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.disputes.detail(id, request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member', 'ops', 'admin')
  @Get('disputes/:id/files/:fileId')
  evidence(@Param('id', uuid) id: string, @Param('fileId', uuid) fileId: string, @Req() request: AuthenticatedRequest) {
    return this.disputes.evidence(id, fileId, request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member', 'ops', 'admin')
  @Post('disputes/:id/messages')
  message(
    @Param('id', uuid) id: string, @Body(message) input: { body: string; fileIds: string[] }, @Req() request: AuthenticatedRequest,
  ) {
    return this.disputes.message(id, input, request.session.user);
  }

  @Roles('ops', 'admin')
  @Post('admin/disputes/:id/messages')
  adminMessage(
    @Param('id', uuid) id: string, @Body(message) input: { body: string; fileIds: string[] }, @Req() request: AuthenticatedRequest,
  ) {
    return this.disputes.message(id, input, request.session.user);
  }

  @Roles('ops', 'admin')
  @Post('admin/disputes/:id/resolve')
  @HttpCode(200)
  resolve(
    @Param('id', uuid) id: string, @Body(resolve) input: { version: number; reason: string; target: TaskStatus },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.disputes.resolve(id, input.version, input.target, input.reason, request.session.user.id);
  }
}

@Injectable()
class DisputesWorker implements OnApplicationBootstrap {
  constructor(private readonly disputes: DisputesService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.dispute, ({ id, actorId, reason }: { id: string; actorId: string; reason: string }) =>
      this.disputes.openFromReview(id, actorId, reason));
  }
}

@Module({
  imports: [AuditModule, BrandsModule, FilesModule, TasksModule, UsersModule],
  controllers: [DisputesController],
  providers: [DisputesRepository, DisputesService, DisputesWorker],
  exports: [DisputesService],
})
export class DisputesModule {}
