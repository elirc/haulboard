import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../auth/auth-context';
import { PrismaService, type Tx } from '../prisma/prisma.service';

export interface AuditEntry {
  action: string;
  entity: { type: string; id: string };
  /** Customers can read the entries of their own account in `GET /api/audit`. */
  customerId?: string | null;
  /** Hidden from customers unless one of their own users did it. Never put secrets here. */
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass the transaction of the change, so there is no change without its audit row. */
  async record(caller: Caller, entry: AuditEntry, tx?: Tx): Promise<void> {
    await (tx ?? this.prisma.client).auditLog.create({
      data: {
        actorType: caller.kind,
        actorId: caller.actorId,
        ip: caller.kind === 'system' ? null : (caller.ip ?? null),
        action: entry.action,
        entityType: entry.entity.type,
        entityId: entry.entity.id,
        customerId: entry.customerId ?? null,
        details: entry.details as Prisma.InputJsonValue | undefined,
      },
    });
  }
}
