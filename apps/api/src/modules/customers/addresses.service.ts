import type { Page, PageQuery, SaveAddressInput, SavedAddress } from '@haulboard/contracts';
import type { CustomerAddress } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { assertOwnAccount, CustomersService } from './customers.service';

/**
 * Saved addresses. They are archived and never deleted, and archived ones are not shown.
 * Every change has an audit row, and a replaced address is kept in it.
 */
@Injectable()
export class AddressesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, customerId: string, query: PageQuery): Promise<Page<SavedAddress>> {
    await this.customers.get(auth, customerId);
    const rows = await this.prisma.client.customerAddress.findMany({
      where: { customerId, archivedAt: null, ...afterCursor(query.cursor) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const { items, nextCursor } = toPage(rows, query.limit);
    return { items: items.map(toSavedAddress), nextCursor };
  }

  async create(
    auth: AuthContext,
    customerId: string,
    input: SaveAddressInput,
  ): Promise<SavedAddress> {
    await this.customers.get(auth, customerId);
    return this.prisma.transaction(async (tx) => {
      const address = await tx.customerAddress.create({ data: { ...input, customerId } });
      await this.record(tx, auth, 'address.created', address);
      return toSavedAddress(address);
    });
  }

  /** Replaces the whole address, so a line that is left out is removed. */
  async replace(
    auth: AuthContext,
    customerId: string,
    id: string,
    input: SaveAddressInput,
  ): Promise<SavedAddress> {
    assertOwnAccount(auth, customerId);
    return this.prisma.transaction(async (tx) => {
      const previous = await this.lock(tx, customerId, id);
      const address = await tx.customerAddress.update({
        where: { id },
        data: { ...input, line2: input.line2 ?? null, phone: input.phone ?? null },
      });
      await this.record(tx, auth, 'address.replaced', address, previous);
      return toSavedAddress(address);
    });
  }

  async archive(auth: AuthContext, customerId: string, id: string): Promise<void> {
    assertOwnAccount(auth, customerId);
    await this.prisma.transaction(async (tx) => {
      const address = await this.lock(tx, customerId, id);
      await tx.customerAddress.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.record(tx, auth, 'address.archived', address);
    });
  }

  /** With the lock, two changes at once each remember the address that they replaced. */
  private async lock(tx: Tx, customerId: string, id: string): Promise<CustomerAddress> {
    await tx.$queryRaw`
      SELECT 1 FROM customer_addresses
      WHERE id = ${id}::uuid AND customer_id = ${customerId}::uuid
      FOR NO KEY UPDATE`;
    const address = await tx.customerAddress.findFirst({
      where: { id, customerId, archivedAt: null },
    });
    if (!address) throw new NotFoundError('Address');
    return address;
  }

  private record(
    tx: Tx,
    auth: AuthContext,
    action: string,
    { id, customerId, label }: CustomerAddress,
    previous?: CustomerAddress,
  ): Promise<void> {
    const entity = { type: 'customer_address', id };
    const details = previous ? { label, previous: contentOf(previous) } : { label };
    return this.audit.record(auth, { action, entity, customerId, details }, tx);
  }
}

function contentOf(row: CustomerAddress) {
  const { label, name, line1, line2, city, region, postalCode, country, phone } = row;
  return { label, name, line1, line2, city, region, postalCode, country, phone };
}

function toSavedAddress(row: CustomerAddress): SavedAddress {
  return {
    id: row.id,
    label: row.label,
    name: row.name,
    line1: row.line1,
    line2: row.line2 ?? undefined,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    phone: row.phone ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}
