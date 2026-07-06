import {
  auditQuerySchema,
  type AuditLogEntry,
  type AuditQuery,
  type Page,
} from '@haulboard/contracts';
import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { AuditLogService } from './audit-log.service';

@Controller('api/audit')
export class AuditController {
  constructor(private readonly log: AuditLogService) {}

  /** Admins see everything, customers what happened to their own account. */
  @Roles('admin', 'customer')
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(auditQuerySchema)) query: AuditQuery,
  ): Promise<Page<AuditLogEntry>> {
    return this.log.list(auth, query);
  }
}
