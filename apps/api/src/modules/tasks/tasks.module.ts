import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Query, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { reasonSchema, startTaskSchema, taskListQuerySchema, versionSchema, type TaskListQuery } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { CreatorsModule } from '../creators/creators.module';
import { FilesModule } from '../files/files.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsModule } from '../settings/settings.module';
import { TasksRepository } from './tasks.repository';
import { TasksService } from './tasks.service';

const uuid = new ZodBody(z.uuid());
const list = new ZodBody(taskListQuerySchema);
const version = new ZodBody(versionSchema);
const start = new ZodBody(startTaskSchema);

@Roles('creator')
@Controller('creator')
class CreatorTasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('invitations')
  invitations(@Query(list) query: TaskListQuery, @Req() request: AuthenticatedRequest) {
    return this.tasks.list(request.session.user.id, query, true);
  }

  @Get('tasks')
  list(@Query(list) query: TaskListQuery, @Req() request: AuthenticatedRequest) {
    return this.tasks.list(request.session.user.id, query, false);
  }

  @Get(['jobs/:id', 'tasks/:id'])
  detail(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.tasks.detail(id, request.session.user.id);
  }

  @Get('tasks/:id/history')
  history(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.tasks.history(id, request.session.user.id);
  }

  @Post('tasks/:id/accept')
  @HttpCode(200)
  accept(@Param('id', uuid) id: string, @Body(version) body: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.tasks.act(id, body.version, request.session.user, 'accept');
  }

  @Post('tasks/:id/decline')
  @HttpCode(200)
  decline(@Param('id', uuid) id: string, @Body(version) body: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.tasks.act(id, body.version, request.session.user, 'decline');
  }

  @Post('tasks/:id/start')
  @HttpCode(200)
  start(@Param('id', uuid) id: string, @Body(start) body: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.tasks.act(id, body.version, request.session.user, 'start');
  }
}

@Roles('ops', 'admin')
@Controller('admin/tasks')
class OpsTasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('overdue')
  overdue() {
    return this.tasks.overdue();
  }

  @Post(':id/replace')
  @HttpCode(200)
  replace(
    @Param('id', uuid) id: string, @Body(new ZodBody(versionSchema.extend({ reason: reasonSchema }))) input: { version: number; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tasks.replace(id, input.version, request.session.user.id, input.reason);
  }

  @Post(':id/extend')
  @HttpCode(200)
  extend(
    @Param('id', uuid) id: string,
    @Body(new ZodBody(versionSchema.extend({ reason: reasonSchema, dueAt: z.iso.datetime({ offset: true }) })))
    input: { version: number; reason: string; dueAt: string }, @Req() request: AuthenticatedRequest,
  ) {
    return this.tasks.extend(id, input.version, request.session.user.id, input.reason, new Date(input.dueAt));
  }
}

@Injectable()
class TaskTimers implements OnApplicationBootstrap {
  constructor(private readonly tasks: TasksService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.creatorStats, ({ creatorId }: { creatorId: string }) => this.tasks.refreshCreator(creatorId));
    await this.jobs.listen(queues.taskTimer, (data: Parameters<TasksService['timer']>[0]) => this.tasks.timer(data));
  }
}

@Module({
  imports: [AuditModule, CampaignsModule, CreatorsModule, FilesModule, SettingsModule],
  controllers: [CreatorTasksController, OpsTasksController],
  providers: [TasksRepository, TasksService, TaskTimers],
  exports: [TasksService],
})
export class TasksModule {}
