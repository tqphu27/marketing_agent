import { Module } from '@nestjs/common';
import { AuditRepository, AuditService } from './audit.service';

@Module({ providers: [AuditRepository, AuditService], exports: [AuditService] })
export class AuditModule {}
