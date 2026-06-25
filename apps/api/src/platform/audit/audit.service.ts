import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth-context';
import { PrismaService, type Tx } from '../prisma/prisma.service';

export interface AuditEntry {
  action: string;
  entity: { type: string; id: string };
  customerId?: string | null;
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass the transaction of the change, so there is no change without its audit row. */
  async record(auth: AuthContext | null, entry: AuditEntry, tx?: Tx): Promise<void> {
    await (tx ?? this.prisma.client).auditLog.create({
      data: {
        actorType: auth?.kind ?? 'system',
        actorId: auth?.actorId ?? null,
        ip: auth?.ip ?? null,
        action: entry.action,
        entityType: entry.entity.type,
        entityId: entry.entity.id,
        customerId: entry.customerId ?? null,
        details: entry.details as Prisma.InputJsonValue | undefined,
      },
    });
  }
}
