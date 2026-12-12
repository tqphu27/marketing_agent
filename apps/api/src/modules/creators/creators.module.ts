import { Body, Controller, Get, HttpCode, Module, Post, Put, Req } from '@nestjs/common';
import { creatorInputSchema, creatorVerificationRequestSchema, type CreatorInput } from '@campaign/shared';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { IDENTITY_PROVIDER, ManualIdentityProvider } from '../../integrations/identity';
import { AuditModule } from '../audit/audit.module';
import { Roles } from '../auth/access.guard';
import { SettingsModule } from '../settings/settings.module';
import { CreatorsRepository } from './creators.repository';
import { CreatorsService } from './creators.service';

@Roles('creator')
@Controller('creator')
class CreatorsController {
  constructor(private readonly creators: CreatorsService) {}

  @Get('profile')
  get(@Req() request: AuthenticatedRequest) {
    return this.creators.profile(request.session.user.id);
  }

  @Put('profile')
  update(@Body(new ZodBody(creatorInputSchema)) input: CreatorInput, @Req() request: AuthenticatedRequest) {
    return this.creators.update(request.session.user.id, input);
  }

  @Post('verification')
  @HttpCode(200)
  verify(@Body(new ZodBody(creatorVerificationRequestSchema)) input: { version: number }, @Req() request: AuthenticatedRequest) {
    return this.creators.submitVerification(request.session.user.id, input.version);
  }
}

@Module({
  imports: [AuditModule, SettingsModule],
  controllers: [CreatorsController],
  providers: [CreatorsRepository, CreatorsService, { provide: IDENTITY_PROVIDER, useClass: ManualIdentityProvider }],
  exports: [CreatorsService],
})
export class CreatorsModule {}
