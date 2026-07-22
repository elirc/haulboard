import {
  MAX_ACTIVE_API_KEYS,
  type ApiKeyView,
  type ApiScope,
  type CreateApiKeyInput,
  type CreatedApiKey,
  type ListApiKeysQuery,
  type Page,
} from '@haulboard/contracts';
import type { ApiKey } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';

/** The start tells people, and the scanners of code hosts, what they have found. */
const KEY_FORMAT = /^hbk_live_[\w-]{43}$/;
const newKey = (): string => `hbk_live_${randomBytes(32).toString('base64url')}`;

/** How stale `last_used_at` may get before we write it again. */
const TOUCH_INTERVAL_MS = 60 * 1000;

/** What a request with a key may do. */
export interface ApiKeyAccess {
  id: string;
  customerId: string;
  scopes: ApiScope[];
}

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserDirectoryService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, query: ListApiKeysQuery): Promise<Page<ApiKeyView>> {
    const { customerId, cursor, limit } = query;
    const rows = await this.prisma.client.apiKey.findMany({
      where: { ...scopeToTenant(auth, { customerId }), ...afterCursor(cursor) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = toPage(rows, limit);
    return { ...page, items: await this.toViews(page.items) };
  }

  /**
   * Only the customer creates keys. One that our staff created would have to be sent to
   * the customer, and then it is in an inbox.
   */
  async create(auth: AuthContext, { name, scopes }: CreateApiKeyInput): Promise<CreatedApiKey> {
    if (auth.role !== 'customer') throw new ForbiddenError('Only the customer can create a key');
    const customerId = customerForWrite(auth);
    const row = await this.prisma.transaction(async (tx) => {
      await lockKeysOf(tx, customerId);
      const active = await tx.apiKey.count({ where: { customerId, revokedAt: null } });
      if (active >= MAX_ACTIVE_API_KEYS) {
        const message = `An account can have ${MAX_ACTIVE_API_KEYS} keys. Revoke one that you no longer use`;
        throw new ConflictError(message, 'too_many_keys');
      }
      const created = await tx.apiKey.create({
        data: { customerId, name, key: newKey(), scopes, createdById: auth.actorId },
      });
      await this.record(tx, auth, 'api_key.created', created);
      return created;
    });
    const [view] = await this.toViews([row]);
    return { ...view!, key: row.key };
  }

  /** Works from the next request on. Revoking twice changes nothing. */
  async revoke(auth: AuthContext, id: string): Promise<ApiKeyView> {
    const row = await this.prisma.transaction(async (tx) => {
      const { count } = await tx.apiKey.updateMany({
        where: scopeToTenant(auth, { id, revokedAt: null }),
        data: { revokedAt: new Date() },
      });
      const key = await tx.apiKey.findFirst({ where: scopeToTenant(auth, { id }) });
      if (!key) throw new NotFoundError('API key');
      if (count === 1) await this.record(tx, auth, 'api_key.revoked', key);
      return key;
    });
    const [view] = await this.toViews([row]);
    return view!;
  }

  /** The account behind a key, or null when the key is unknown or revoked. */
  async resolve(key: string, now = new Date()): Promise<ApiKeyAccess | null> {
    if (!KEY_FORMAT.test(key)) return null;
    const row = await this.prisma.client.apiKey.findUnique({ where: { key } });
    if (!row || row.revokedAt) return null;

    const { id, customerId, scopes, lastUsedAt } = row;
    const old = new Date(now.getTime() - TOUCH_INTERVAL_MS);
    if (!lastUsedAt || lastUsedAt < old) {
      // The age again, because of many requests at once only the first has to write.
      await this.prisma.client.apiKey.updateMany({
        where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: old } }] },
        data: { lastUsedAt: now },
      });
    }
    return { id, customerId, scopes };
  }

  private record(tx: Tx, auth: AuthContext, action: string, key: ApiKey): Promise<void> {
    const { id, customerId, name, scopes } = key;
    const entity = { type: 'api_key', id };
    return this.audit.record(auth, { action, entity, customerId, details: { name, scopes } }, tx);
  }

  private async toViews(rows: ApiKey[]): Promise<ApiKeyView[]> {
    const people = await this.users.findNames([...new Set(rows.map((row) => row.createdById))]);
    return rows.map((row) => ({
      id: row.id,
      customerId: row.customerId,
      name: row.name,
      lastFour: row.key.slice(-4),
      scopes: row.scopes,
      createdBy: { id: row.createdById, name: people.get(row.createdById)!.name },
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    }));
  }
}

/** One new key of an account at a time, so that two at once cannot both be the last one. */
async function lockKeysOf(tx: Tx, customerId: string): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`api_keys:${customerId}`}, 0))`;
}
