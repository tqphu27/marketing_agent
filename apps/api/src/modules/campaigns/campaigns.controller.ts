import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  briefSuggestionRequestSchema, campaignDraftSchema, campaignListQuerySchema, campaignPatchSchema,
  idempotencyKeySchema, reasonSchema, versionSchema, type CampaignDraft, type CampaignListQuery, type CampaignPatch,
} from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { CampaignsService } from './campaigns.service';

const uuid = new ZodBody(z.uuid());
const version = new ZodBody(versionSchema);
const query = new ZodBody(campaignListQuerySchema);
const reject = new ZodBody(versionSchema.extend({ reason: reasonSchema }));
const adminAction = new ZodBody(z.enum(['approve', 'reject']));
const brandAction = new ZodBody(z.enum(['submit', 'pause', 'resume', 'cancel']));
const key = new ZodBody(idempotencyKeySchema);

@Roles('brand_owner', 'brand_member')
@Controller('brand')
export class BrandCampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get('campaigns')
  list(@Query(query) input: CampaignListQuery, @Req() request: AuthenticatedRequest) {
    return this.campaigns.list(request.session.user, 'brand', input);
  }

  @Post('campaigns')
  create(@Body(new ZodBody(campaignDraftSchema)) input: CampaignDraft, @Req() request: AuthenticatedRequest) {
    return this.campaigns.create(input, request.session.user);
  }

  @Post('campaigns/brief-suggestion')
  @HttpCode(200)
  suggest(@Body(new ZodBody(briefSuggestionRequestSchema)) body: { template: string }) {
    return this.campaigns.suggest(body.template);
  }

  @Get('campaigns/:id')
  detail(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.detail(id, request.session.user, 'brand');
  }

  @Patch('campaigns/:id')
  patch(@Param('id', uuid) id: string, @Body(new ZodBody(campaignPatchSchema)) input: CampaignPatch, @Req() request: AuthenticatedRequest) {
    return this.campaigns.patch(id, input, request.session.user);
  }

  @Post('campaigns/:id/duplicate')
  duplicate(@Param('id', uuid) id: string, @Body(version) body: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.campaigns.duplicate(id, body.version, request.session.user);
  }

  @Get('campaigns/:id/brief-image')
  image(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.image(id, request.session.user, 'brand');
  }

  @Get('campaigns/:id/quote')
  quote(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.quote(id, request.session.user);
  }

  @Get('campaigns/:id/history')
  history(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.history(id, request.session.user, 'brand');
  }

  @Get('payments')
  payments(@Req() request: AuthenticatedRequest) {
    return this.campaigns.paymentHistory(request.session.user);
  }

  @Post('campaigns/:id/pay')
  @Roles('brand_owner')
  @HttpCode(200)
  pay(
    @Param('id', uuid) id: string, @Body(version) body: { version: number },
    @Headers('idempotency-key') rawKey: unknown, @Req() request: AuthenticatedRequest,
  ) {
    return this.campaigns.pay(id, body.version, key.transform(rawKey), request.session.user, 'brand');
  }

  @Post('campaigns/:id/:action')
  @HttpCode(200)
  action(
    @Param('id', uuid) id: string, @Param('action', brandAction) action: 'submit' | 'pause' | 'resume' | 'cancel',
    @Body(version) body: { version: number }, @Req() request: AuthenticatedRequest,
  ) {
    return this.campaigns.transition(id, body.version, action, request.session.user, 'brand');
  }
}

@Roles('ops', 'admin')
@Controller('admin/campaigns')
export class AdminCampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  list(@Query(query) input: CampaignListQuery, @Req() request: AuthenticatedRequest) {
    return this.campaigns.list(request.session.user, 'admin', input);
  }

  @Get(':id')
  detail(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.detail(id, request.session.user, 'admin');
  }

  @Get(':id/brief-image')
  image(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.campaigns.image(id, request.session.user, 'admin');
  }

  @Post(':id/pay')
  @Roles('admin')
  @HttpCode(200)
  pay(
    @Param('id', uuid) id: string, @Body(version) body: { version: number },
    @Headers('idempotency-key') rawKey: unknown, @Req() request: AuthenticatedRequest,
  ) {
    return this.campaigns.pay(id, body.version, key.transform(rawKey), request.session.user, 'admin');
  }

  @Post(':id/:action')
  @HttpCode(200)
  action(
    @Param('id', uuid) id: string, @Param('action', adminAction) action: 'approve' | 'reject',
    @Body() raw: unknown, @Req() request: AuthenticatedRequest,
  ) {
    const input = action === 'reject' ? reject.transform(raw) : version.transform(raw);
    return this.campaigns.transition(
      id, input.version, action, request.session.user, 'admin',
      'reason' in input && typeof input.reason === 'string' ? input.reason : undefined,
    );
  }
}
