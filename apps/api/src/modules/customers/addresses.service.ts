import type { Page, PageQuery, SaveAddressInput, SavedAddress } from '@haulboard/contracts';
import type { CustomerAddress } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { assertOwnAccount, CustomersService } from './customers.service';

/** Saved addresses. They are archived and never deleted, and archived ones are not shown. */
@Injectable()
export class AddressesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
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
    const address = await this.prisma.client.customerAddress.create({
      data: { ...input, customerId },
    });
    return toSavedAddress(address);
  }

  /** Replaces the whole address, so a line that is left out is removed. */
  async replace(
    auth: AuthContext,
    customerId: string,
    id: string,
    input: SaveAddressInput,
  ): Promise<SavedAddress> {
    assertOwnAccount(auth, customerId);
    const [address] = await this.prisma.client.customerAddress.updateManyAndReturn({
      where: { id, customerId, archivedAt: null },
      data: { ...input, line2: input.line2 ?? null, phone: input.phone ?? null },
    });
    if (!address) throw new NotFoundError('Address');
    return toSavedAddress(address);
  }

  async archive(auth: AuthContext, customerId: string, id: string): Promise<void> {
    assertOwnAccount(auth, customerId);
    const { count } = await this.prisma.client.customerAddress.updateMany({
      where: { id, customerId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundError('Address');
  }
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
