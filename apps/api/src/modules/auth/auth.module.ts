import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CONFIG } from '../../core/config';
import { createOtpSender, OTP_SENDER } from '../../integrations/otp';
import { AuditModule } from '../audit/audit.module';
import { BrandsModule } from '../brands/brands.module';
import { CreatorsModule } from '../creators/creators.module';
import { UsersModule } from '../users/users.module';
import { AccessGuard } from './access.guard';
import { AuthController } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';
import { RateLimiter } from './rate-limit';
import { TotpController, TotpService } from './totp';

@Module({
  imports: [AuditModule, BrandsModule, CreatorsModule, UsersModule],
  controllers: [AuthController, TotpController],
  providers: [
    AuthRepository,
    AuthService,
    RateLimiter,
    TotpService,
    { provide: OTP_SENDER, useFactory: createOtpSender, inject: [CONFIG] },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
