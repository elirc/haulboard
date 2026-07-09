import type { AuditActor, AuditLogEntry, AuditQuery, Page } from '@haulboard/contracts';
import type { AuditLog } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { InvalidInputError } from '../../platform/http/errors';
import { afterBigintCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';

type Names = Awaited<ReturnType<UserDirectoryService['findNames']>>;

@Injectable()
export class AuditLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserDirectoryService,
  ) {}

  async list(auth: AuthContext, query: AuditQuery): Promise<Page<AuditLogEntry>> {
    const { action, entityType, entityId, actorId, customerId, from, to, limit, cursor } = query;
    // The answer would tell a customer what we hide in the entries.
    if (actorId && auth.role === 'customer') {
      throw new InvalidInputError('Some fields are not valid', [
        { path: 'actorId', message: 'Only admins can filter by person' },
      ]);
    }
    const rows = await this.prisma.client.auditLog.findMany({
      where: {
        ...scopeToTenant(auth, { customerId }),
        action,
        entityType,
        entityId,
        actorId,
        createdAt: { gte: from, lt: to },
        ...afterBigintCursor(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = toPage(
      rows.map((row) => ({ ...row, id: row.id.toString() })),
      limit,
    );

    const userIds = page.items.flatMap((row) =>
      row.actorType === 'user' && row.actorId ? [row.actorId] : [],
    );
    const names = await this.users.findNames([...new Set(userIds)]);
    return { ...page, items: page.items.map((row) => toEntry(row, names, auth.customerId)) };
  }
}

/**
 * `viewer` is the account of a customer, or null for admins. Customers see that we
 * did something to their account. Who it was, from where, and the details that we
 * wrote down for ourselves stay with us.
 */
function toEntry(
  row: Omit<AuditLog, 'id'> & { id: string },
  names: Names,
  viewer: string | null,
): AuditLogEntry {
  const user = names.get(row.actorId ?? '');
  const type = row.actorType as AuditActor['type'];
  // API keys belong to a customer, and the row was already limited to this account.
  const hidden = viewer !== null && type !== 'api_key' && user?.customerId !== viewer;
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    entity: { type: row.entityType, id: row.entityId },
    customerId: row.customerId,
    actor: {
      type,
      id: hidden ? null : row.actorId,
      name: hidden ? null : (user?.name ?? null),
    },
    details: hidden ? null : (row.details as Record<string, unknown> | null),
    ip: hidden ? null : row.ip,
  };
}
