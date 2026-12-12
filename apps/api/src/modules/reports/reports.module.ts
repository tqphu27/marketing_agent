import { Controller, Get, Header, Module, Param, Req } from '@nestjs/common';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { MetricsModule } from '../metrics/metrics.module';
import { TasksModule } from '../tasks/tasks.module';
import { ReportsService } from './reports.service';

const uuid = new ZodBody(z.uuid());

@Roles('brand_owner', 'brand_member')
@Controller('brand')
class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dashboard')
  dashboard(@Req() request: AuthenticatedRequest) {
    return this.reports.dashboard(request.session.user);
  }

  @Get('campaigns/:id/tasks')
  participants(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.reports.participants(id, request.session.user);
  }

  @Get('campaigns/:id/report')
  report(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.reports.report(id, request.session.user);
  }

  @Get('reports')
  list(@Req() request: AuthenticatedRequest) {
    return this.reports.reports(request.session.user);
  }

  @Get('reports/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="bao-cao-chien-dich.csv"')
  export(@Req() request: AuthenticatedRequest) {
    return this.reports.csv(request.session.user);
  }
}

@Module({ imports: [CampaignsModule, TasksModule, MetricsModule], controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
