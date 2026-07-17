import type {
  CreateShipmentInput,
  ListShipmentsQuery,
  Page,
  ShipmentDetail,
  ShipmentSummary,
} from '@haulboard/contracts';
import type { Prisma, Shipment } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { containsText } from '../../platform/prisma/search';
import { CustomersService } from '../customers/customers.service';
import { ShipmentStatusService } from './shipment-status.service';
import { detailFields, summaryFields, toDetail, toSummary } from './shipment-views';

/** What was agreed before the shipment existed, when it comes from a quote. */
export type AgreedTerms = Pick<
  Prisma.ShipmentUncheckedCreateInput,
  'quoteId' | 'priceCents' | 'fuelCents' | 'currency' | 'promisedAt'
>;

@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly status: ShipmentStatusService,
  ) {}

  async create(caller: Caller, input: CreateShipmentInput): Promise<ShipmentDetail> {
    const { id } = await this.prisma.transaction((tx) => this.createIn(tx, caller, input));
    return this.get(caller, id);
  }

  /** For modules that create a shipment together with something of their own. */
  async createIn(
    tx: Tx,
    caller: Caller,
    input: CreateShipmentInput,
    terms: AgreedTerms = {},
  ): Promise<Shipment> {
    const customer = await this.customers.requireActive(
      customerForWrite(caller, input.customerId),
      tx,
    );
    const shipment = await tx.shipment.create({
      data: {
        customerId: customer.id,
        currency: customer.currency,
        serviceLevel: input.serviceLevel,
        origin: input.origin,
        destination: input.destination,
        customerRef: input.customerRef,
        createdById: caller.kind === 'user' ? caller.actorId : null,
        parcels: { create: input.parcels },
        ...terms,
      },
    });
    await this.status.start(tx, caller, shipment);
    return shipment;
  }

  async list(caller: Caller, query: ListShipmentsQuery): Promise<Page<ShipmentSummary>> {
    const filter: Prisma.ShipmentWhereInput = {
      status: query.status,
      customerId: query.customerId,
      createdAt: { gte: query.createdFrom, lt: query.createdTo },
      ...afterCursor(query.cursor),
    };
    if (query.q) {
      const text = containsText(query.q);
      filter.OR = [{ reference: text }, { customerRef: text }];
    }
    const rows = await this.prisma.client.shipment.findMany({
      where: scopeToTenant(caller, filter),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: summaryFields,
    });
    const { items, nextCursor } = toPage(rows, query.limit);
    const customers = await this.customers.refs(items.map((row) => row.customerId));
    return {
      items: items.map((row) => toSummary(row, customers.get(row.customerId)!)),
      nextCursor,
    };
  }

  async get(caller: Caller, id: string): Promise<ShipmentDetail> {
    const row = await this.prisma.client.shipment.findFirst({
      where: scopeToTenant(caller, { id }),
      select: detailFields,
    });
    if (!row) throw new NotFoundError('Shipment');
    const customers = await this.customers.refs([row.customerId]);
    return toDetail(row, customers.get(row.customerId)!);
  }

  async cancel(caller: Caller, id: string, reason?: string): Promise<ShipmentDetail> {
    await this.prisma.transaction((tx) =>
      this.status.transition(tx, caller, { shipmentId: id, to: 'cancelled', reason }),
    );
    return this.get(caller, id);
  }
}
