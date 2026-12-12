import { Module } from '@nestjs/common';
import { AI_BRIEF_PROVIDER, TemplateBriefProvider } from '../../integrations/brief';
import { AuditModule } from '../audit/audit.module';
import { BrandsModule } from '../brands/brands.module';
import { FilesModule } from '../files/files.module';
import { PaymentsModule } from '../payments/payments.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminCampaignsController, BrandCampaignsController } from './campaigns.controller';
import { CampaignsRepository } from './campaigns.repository';
import { CampaignsService } from './campaigns.service';

@Module({
  imports: [AuditModule, BrandsModule, FilesModule, PaymentsModule, SettingsModule],
  controllers: [BrandCampaignsController, AdminCampaignsController],
  providers: [CampaignsRepository, CampaignsService, { provide: AI_BRIEF_PROVIDER, useClass: TemplateBriefProvider }],
  exports: [CampaignsService],
})
export class CampaignsModule {}
