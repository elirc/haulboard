import type { CustomerRef, MissingCarrierView, ParcelInput, QuoteView } from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { addressOf } from './shipment-views';

export const quoteFields = {
  options: {
    include: { carrier: { select: { id: true, name: true } } },
    orderBy: [{ priceCents: 'asc' }, { transitHours: 'asc' }, { id: 'asc' }],
  },
  shipment: { select: { id: true } },
} satisfies Prisma.QuoteInclude;

type QuoteRow = Prisma.QuoteGetPayload<{ include: typeof quoteFields }>;

/** Parcels were checked with `parcelSchema` when they were written. */
export const parcelsOf = (value: Prisma.JsonValue): ParcelInput[] =>
  value as unknown as ParcelInput[];

/** `showCost` is for staff. A customer must not see what we pay the carrier. */
export function toQuote(
  row: QuoteRow,
  customer: CustomerRef,
  { showCost }: { showCost: boolean },
): QuoteView {
  return {
    id: row.id,
    customer,
    origin: addressOf(row.origin),
    destination: addressOf(row.destination),
    parcels: parcelsOf(row.parcels),
    options: row.options.map((option) => ({
      id: option.id,
      carrier: option.carrier,
      carrierService: option.carrierService,
      serviceLevel: option.serviceLevel,
      priceCents: option.priceCents,
      fuelCents: option.fuelCents,
      currency: option.currency,
      transitHours: option.transitHours,
      ...(showCost && { cost: { cents: option.costCents, currency: option.costCurrency } }),
    })),
    missing: row.missingCarriers as unknown as MissingCarrierView[],
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    forShipmentId: row.forShipmentId,
    shipmentId: row.shipment?.id ?? null,
  };
}
