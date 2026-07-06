import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { AuditController } from './audit.controller';
import { AuditLogService } from './audit-log.service';

/** Reads the audit log. Writing is `AuditService` in the platform, open to every module. */
@Module({
  imports: [IdentityModule],
  controllers: [AuditController],
  providers: [AuditLogService],
})
export class AuditModule {}
