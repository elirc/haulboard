import type {
  Address,
  CustomerRef,
  EventPlace,
  ShipmentDetail,
  ShipmentHistoryEntry,
  ShipmentSummary,
  StatusSource,
} from '@haulboard/contracts';
import type { Prisma, ShipmentStatusHistory } from '@haulboard/db';

export const summaryFields = {
  id: true,
  reference: true,
  customerId: true,
  customerRef: true,
  status: true,
  statusOccurredAt: true,
  serviceLevel: true,
  origin: true,
  destination: true,
  promisedAt: true,
  estimatedAt: true,
  deliveredAt: true,
  createdAt: true,
} satisfies Prisma.ShipmentSelect;

export const detailFields = {
  ...summaryFields,
  bookedAt: true,
  priceCents: true,
  fuelCents: true,
  currency: true,
  // Only the name. Anything more about a carrier comes from its own module.
  legs: {
    where: { replacedAt: null },
    orderBy: { sequence: 'asc' },
    include: { carrier: { select: { id: true, name: true } } },
  },
  parcels: { orderBy: { id: 'asc' } },
  history: { orderBy: { id: 'asc' } },
} satisfies Prisma.ShipmentSelect;

type SummaryRow = Prisma.ShipmentGetPayload<{ select: typeof summaryFields }>;
type DetailRow = Prisma.ShipmentGetPayload<{ select: typeof detailFields }>;

/** Addresses were checked with `addressSchema` when they were written. */
export const addressOf = (value: Prisma.JsonValue): Address => value as unknown as Address;

export function placeOf(value: Prisma.JsonValue): EventPlace {
  const { city, region, postalCode, country } = addressOf(value);
  return { city, region, postalCode, country };
}

export function toSummary(row: SummaryRow, customer: CustomerRef): ShipmentSummary {
  return {
    id: row.id,
    reference: row.reference,
    customer,
    customerRef: row.customerRef,
    status: row.status,
    statusOccurredAt: row.statusOccurredAt.toISOString(),
    serviceLevel: row.serviceLevel,
    origin: addressOf(row.origin),
    destination: addressOf(row.destination),
    promisedAt: row.promisedAt?.toISOString() ?? null,
    estimatedAt: row.estimatedAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toDetail(row: DetailRow, customer: CustomerRef): ShipmentDetail {
  return {
    ...toSummary(row, customer),
    bookedAt: row.bookedAt?.toISOString() ?? null,
    priceCents: row.priceCents,
    fuelCents: row.fuelCents,
    currency: row.currency,
    legs: row.legs.map((leg, index) => ({
      id: leg.id,
      // The numbers in the table go on after a replacement, and carriers know those.
      sequence: index + 1,
      carrier: leg.carrier,
      carrierService: leg.carrierService,
      trackingNumber: leg.trackingNumber,
      status: leg.status,
      statusOccurredAt: leg.statusOccurredAt.toISOString(),
      origin: addressOf(leg.origin),
      destination: addressOf(leg.destination),
    })),
    parcels: row.parcels.map(({ id, weightGrams, lengthMm, widthMm, heightMm, description }) => ({
      id,
      weightGrams,
      lengthMm,
      widthMm,
      heightMm,
      description,
    })),
    history: row.history.map(toHistoryEntry),
  };
}

export function toHistoryEntry(row: ShipmentStatusHistory): ShipmentHistoryEntry {
  return {
    id: row.id.toString(),
    from: row.fromStatus,
    to: row.toStatus,
    source: row.source as StatusSource,
    reason: row.reason,
    occurredAt: row.occurredAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
  };
}
