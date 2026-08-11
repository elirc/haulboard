import type { Address, CustomerRef, ShipmentStatus } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { DAY_MS } from '../../platform/housekeeping/housekeeping';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { addressOf } from './shipment-views';

/** Where a carrier's parcel belongs. */
export interface LegOfParcel {
  legId: string;
  shipmentId: string;
  customerId: string;
}

/** What other modules need to know about a leg. */
export interface LegRef {
  id: string;
  status: ShipmentStatus;
  carrier: { id: string; name: string };
  origin: Address;
  destination: Address;
  shipment: { id: string; reference: string };
  parcelCount: number;
  customer: CustomerRef;
}

export interface LegUnderWay extends LegOfParcel {
  trackingNumber: string;
}

const ON_THE_WAY: ShipmentStatus[] = [
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'exception',
];

/** Nothing new for so long means that nothing more will come. */
const SILENT_MS = 60 * DAY_MS;

/** Scans that a driver made without a connection can come after the delivery. */
const AFTER_DELIVERY_MS = 2 * DAY_MS;

/** Finds legs for other modules, so that they do not read our tables. */
@Injectable()
export class LegDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * For modules that hear from carriers, and know a tracking number and no more. It looks
   * across all accounts, so do not show the result to a user without a check.
   */
  async findByTrackingNumber(
    carrierId: string,
    trackingNumber: string,
  ): Promise<LegOfParcel | null> {
    const leg = await this.prisma.client.shipmentLeg.findUnique({
      where: { carrierId_trackingNumber: { carrierId, trackingNumber } },
      select: { id: true, shipmentId: true, shipment: { select: { customerId: true } } },
    });
    if (!leg) return null;
    return { legId: leg.id, shipmentId: leg.shipmentId, customerId: leg.shipment.customerId };
  }

  /** The legs of a carrier that can still have news, across all accounts. */
  async findUnderWay(carrierId: string): Promise<LegUnderWay[]> {
    const after = (ageMs: number) => ({ gt: new Date(Date.now() - ageMs) });
    const legs = await this.prisma.client.shipmentLeg.findMany({
      where: {
        carrierId,
        trackingNumber: { not: null },
        OR: [
          { status: { in: ON_THE_WAY }, statusOccurredAt: after(SILENT_MS) },
          { status: 'delivered', statusOccurredAt: after(AFTER_DELIVERY_MS) },
        ],
      },
      select: {
        id: true,
        shipmentId: true,
        trackingNumber: true,
        shipment: { select: { customerId: true } },
      },
    });
    return legs.flatMap(({ id, shipmentId, trackingNumber, shipment: { customerId } }) =>
      trackingNumber ? [{ legId: id, shipmentId, customerId, trackingNumber }] : [],
    );
  }

  /**
   * Legs by id, for modules that only stored the id. It does not check who is asking:
   * only pass ids from rows that the caller may see, or ask for staff.
   */
  async refs(ids: readonly string[], db: Tx = this.prisma.client): Promise<Map<string, LegRef>> {
    const legs = await db.shipmentLeg.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: {
        id: true,
        status: true,
        origin: true,
        destination: true,
        carrier: { select: { id: true, name: true } },
        shipment: {
          select: {
            id: true,
            reference: true,
            customer: { select: { id: true, code: true, name: true } },
            _count: { select: { parcels: true } },
          },
        },
      },
    });
    return new Map(
      legs.map(({ shipment: { customer, _count, ...shipment }, ...leg }) => [
        leg.id,
        {
          ...leg,
          origin: addressOf(leg.origin),
          destination: addressOf(leg.destination),
          shipment,
          parcelCount: _count.parcels,
          customer,
        },
      ]),
    );
  }
}
