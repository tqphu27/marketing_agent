import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { blockedDomainsInputSchema, settingsResponseSchema, type BlockedDomainsInput, type BusinessSettings, type Meta } from '@campaign/shared';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Public, Roles } from '../auth/access.guard';
import { SettingsService } from './settings.service';

@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get('meta')
  async meta() {
    return (await this.settings.get()).meta;
  }

  @Roles('admin')
  @Get('admin/settings')
  get() {
    return this.settings.get();
  }

  @Roles('admin')
  @Put('admin/settings')
  update(
    @Body(new ZodBody(settingsResponseSchema)) input: { business: BusinessSettings; meta: Meta },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.settings.update(input, request.session.user.id);
  }

  /** The sites research never reads, on their own so that saving them leaves the rest of the settings alone. */
  @Roles('admin')
  @Put('admin/settings/research-blocked-domains')
  blockDomains(@Body(new ZodBody(blockedDomainsInputSchema)) input: BlockedDomainsInput, @Req() request: AuthenticatedRequest) {
    return this.settings.blockDomains(input.domains, request.session.user.id);
  }
}
