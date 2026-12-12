import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { metricInputSchema, reasonSchema, versionSchema, type MetricInput } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { FilesModule } from '../files/files.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsModule } from '../settings/settings.module';
import { TasksModule } from '../tasks/tasks.module';
import { MetricsRepository } from './metrics.repository';
import { MetricsService } from './metrics.service';

const uuid = new ZodBody(z.uuid());
const resolution = new ZodBody(versionSchema.extend({ reason: reasonSchema }));

@Controller()
class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Roles('creator')
  @Get('creator/tasks/:id/metrics')
  list(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.metrics.list(id, request.session.user.id);
  }

  @Roles('creator')
  @Post('creator/tasks/:id/metrics')
  submit(
    @Param('id', uuid) id: string, @Body(new ZodBody(metricInputSchema)) input: MetricInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.metrics.submit(id, input, request.session.user);
  }

  @Roles('ops', 'admin')
  @Post('admin/tasks/:id/approve')
  @HttpCode(200)
  approve(
    @Param('id', uuid) id: string, @Body(resolution) input: { version: number; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.metrics.approve(id, input.version, request.session.user.id, input.reason);
  }

  @Roles('ops', 'admin')
  @Get('admin/flags')
  flags() {
    return this.metrics.flags();
  }

  @Roles('ops', 'admin')
  @Post('admin/flags/:id/resolve')
  @HttpCode(200)
  resolve(
    @Param('id', uuid) id: string, @Body(resolution) input: { version: number; reason: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.metrics.resolve(id, input.version, request.session.user.id, input.reason);
  }
}

@Injectable()
class MetricsWorker implements OnApplicationBootstrap {
  constructor(private readonly metrics: MetricsService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.metricsPlan, ({ id }: { id: string }) => this.metrics.plan(id));
    await this.jobs.listen(queues.metricTimer, ({ id, hours }: { id: string; hours?: number }) => this.metrics.timer(id, hours));
  }
}

@Module({
  imports: [AuditModule, TasksModule, FilesModule, SettingsModule],
  controllers: [MetricsController],
  providers: [MetricsRepository, MetricsService, MetricsWorker],
  exports: [MetricsService],
})
export class MetricsModule {}
