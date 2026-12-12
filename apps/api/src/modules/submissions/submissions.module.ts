import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Req, type OnApplicationBootstrap } from '@nestjs/common';
import {
  postLinkSchema, reviseDraftSchema, submitDraftSchema, versionSchema, type PostLink, type ReviseDraft, type SubmitDraft,
} from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { FilesModule } from '../files/files.module';
import { JobsService, queues } from '../jobs/jobs.service';
import { SettingsModule } from '../settings/settings.module';
import { TasksModule } from '../tasks/tasks.module';
import { UsersModule } from '../users/users.module';
import { SubmissionsRepository } from './submissions.repository';
import { SubmissionsService } from './submissions.service';

const uuid = new ZodBody(z.uuid());
const approve = new ZodBody(versionSchema);
const revise = new ZodBody(reviseDraftSchema);

@Controller()
class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  @Roles('creator')
  @Get('creator/tasks/:id/submissions')
  listTask(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.submissions.taskSubmissions(id, request.session.user);
  }

  @Roles('creator')
  @Post('creator/tasks/:id/drafts')
  draft(
    @Param('id', uuid) id: string, @Body(new ZodBody(submitDraftSchema)) input: SubmitDraft,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.submissions.draft(id, input, request.session.user);
  }

  @Roles('creator')
  @Post('creator/tasks/:id/post-link')
  post(
    @Param('id', uuid) id: string, @Body(new ZodBody(postLinkSchema)) input: PostLink,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.submissions.post(id, input, request.session.user);
  }

  @Roles('brand_owner', 'brand_member')
  @Get('brand/reviews')
  queue(@Req() request: AuthenticatedRequest) {
    return this.submissions.queue(request.session.user);
  }

  @Roles('ops', 'admin')
  @Get('admin/reviews')
  opsQueue(@Req() request: AuthenticatedRequest) {
    return this.submissions.queue(request.session.user, true);
  }

  @Roles('brand_owner', 'brand_member')
  @Get('brand/campaigns/:id/submissions')
  listCampaign(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.submissions.campaignSubmissions(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('submissions/:id/file')
  evidence(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.submissions.evidence(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member')
  @Post('brand/submissions/:id/approve')
  @HttpCode(200)
  approve(@Param('id', uuid) id: string, @Body(approve) input: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.submissions.decide(id, input.version, request.session.user, 'brand');
  }

  @Roles('brand_owner', 'brand_member')
  @Post('brand/submissions/:id/request-changes')
  @HttpCode(200)
  revise(@Param('id', uuid) id: string, @Body(revise) input: ReviseDraft, @Req() request: AuthenticatedRequest) {
    return this.submissions.decide(id, input.version, request.session.user, 'brand', input);
  }

  @Roles('ops', 'admin')
  @Post('admin/submissions/:id/approve')
  @HttpCode(200)
  opsApprove(@Param('id', uuid) id: string, @Body(approve) input: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.submissions.decide(id, input.version, request.session.user, 'admin');
  }

  @Roles('ops', 'admin')
  @Post('admin/submissions/:id/request-changes')
  @HttpCode(200)
  opsRevise(@Param('id', uuid) id: string, @Body(revise) input: ReviseDraft, @Req() request: AuthenticatedRequest) {
    return this.submissions.decide(id, input.version, request.session.user, 'admin', input);
  }
}

@Injectable()
class ReviewTimer implements OnApplicationBootstrap {
  constructor(private readonly submissions: SubmissionsService, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.reviewTimer, ({ submissionId }: { submissionId: string }) => this.submissions.reviewTimer(submissionId));
  }
}

@Module({
  imports: [BrandsModule, CampaignsModule, FilesModule, SettingsModule, TasksModule, UsersModule],
  controllers: [SubmissionsController],
  providers: [SubmissionsRepository, SubmissionsService, ReviewTimer],
  exports: [SubmissionsService],
})
export class SubmissionsModule {}
