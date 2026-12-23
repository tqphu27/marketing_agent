import { Module } from '@nestjs/common';
import { IDENTITY_PROVIDER, ManualIdentityProvider } from '../../integrations/identity';
import { AuditModule } from '../audit/audit.module';
import { FilesModule } from '../files/files.module';
import { SettingsModule } from '../settings/settings.module';
import { UsersModule } from '../users/users.module';
import { BrandSwitchesController, BrandsController, MyBrandsController } from './brands.controller';
import { BrandsRepository } from './brands.repository';
import { BrandsService } from './brands.service';

@Module({
  imports: [AuditModule, FilesModule, SettingsModule, UsersModule],
  controllers: [BrandsController, MyBrandsController, BrandSwitchesController],
  providers: [BrandsRepository, BrandsService, { provide: IDENTITY_PROVIDER, useClass: ManualIdentityProvider }],
  exports: [BrandsService],
})
export class BrandsModule {}
