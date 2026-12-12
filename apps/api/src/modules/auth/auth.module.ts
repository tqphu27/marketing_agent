import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DevOtpSender, OTP_SENDER } from '../../integrations/otp';
import { BrandsModule } from '../brands/brands.module';
import { CreatorsModule } from '../creators/creators.module';
import { UsersModule } from '../users/users.module';
import { AccessGuard } from './access.guard';
import { AuthController } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

@Module({
  imports: [BrandsModule, CreatorsModule, UsersModule],
  controllers: [AuthController],
  providers: [
    AuthRepository,
    AuthService,
    { provide: OTP_SENDER, useClass: DevOtpSender },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
