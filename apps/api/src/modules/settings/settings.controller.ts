import { Body, Controller, Get, Param, Patch, Put, Req } from '@nestjs/common';
import {
  blockedDomainsInputSchema, businessPatchSchema, catalogInputSchema, catalogNameSchema, settingsResponseSchema,
  type BlockedDomainsInput, type BusinessPatch, type BusinessSettings, type CatalogInput, type CatalogName, type Meta,
} from '@campaign/shared';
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

  @Roles('admin')
  @Patch('admin/settings/business')
  patch(@Body(new ZodBody(businessPatchSchema)) input: BusinessPatch, @Req() request: AuthenticatedRequest) {
    return this.settings.patchBusiness(input, request.session.user.id);
  }

  @Roles('admin')
  @Get('admin/settings/usage')
  usage() {
    return this.settings.usage();
  }

  @Roles('admin')
  @Put('admin/settings/catalogs/:name')
  catalog(
    @Param('name', new ZodBody(catalogNameSchema)) name: CatalogName,
    @Body(new ZodBody(catalogInputSchema)) input: CatalogInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.settings.saveCatalog(name, input.items, request.session.user.id);
  }

  /** The sites research never reads, on their own so that saving them leaves the rest of the settings alone. */
  @Roles('admin')
  @Put('admin/settings/research-blocked-domains')
  blockDomains(@Body(new ZodBody(blockedDomainsInputSchema)) input: BlockedDomainsInput, @Req() request: AuthenticatedRequest) {
    return this.settings.blockDomains(input.domains, request.session.user.id);
  }
}
