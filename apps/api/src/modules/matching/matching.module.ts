import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { versionSchema } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { CreatorsModule } from '../creators/creators.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsModule } from '../settings/settings.module';
import { TasksModule } from '../tasks/tasks.module';
import { MatchingRepository } from './matching.repository';
import { MatchingService } from './matching.service';

const uuid = new ZodBody(z.uuid());
const decision = new ZodBody(versionSchema.extend({ creatorId: z.uuid(), approved: z.boolean() }));

@Controller()
class MatchingController {
  constructor(private readonly matching: MatchingService) {}

  @Roles('brand_owner', 'brand_member')
  @Get('brand/campaigns/:id/candidates')
  candidates(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.matching.candidates(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member')
  @Post('brand/campaigns/:id/candidates/decide')
  @HttpCode(200)
  decide(
    @Param('id', uuid) id: string, @Body(decision) input: { version: number; creatorId: string; approved: boolean },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.matching.decide(id, request.session.user, input);
  }

  @Roles('ops', 'admin')
  @Post('admin/packages/:id/invite')
  @HttpCode(200)
  wave(@Param('id', uuid) id: string) {
    return this.matching.wave(id);
  }
}

@Injectable()
class MatchingWorker implements OnApplicationBootstrap {
  constructor(private readonly matching: MatchingService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.matching, (data: { packageId: string }) => this.matching.wave(data.packageId));
  }
}

@Module({
  imports: [CampaignsModule, CreatorsModule, SettingsModule, TasksModule],
  controllers: [MatchingController],
  providers: [MatchingRepository, MatchingService, MatchingWorker],
})
export class MatchingModule {}
