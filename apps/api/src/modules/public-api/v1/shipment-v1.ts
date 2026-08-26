import type {
  Address,
  AddressV1,
  CreateShipmentInput,
  CreateShipmentV1,
  NewAddressV1,
  ShipmentDetail,
  ShipmentDetailV1,
  ShipmentSummary,
  ShipmentV1,
} from '@haulboard/contracts';

/*
 * Every field is named here, and nothing is spread. So a new field of the web app does not
 * become public by itself, and a renamed one does not compile. Nor does a status or a
 * service level that `v1` does not have: decide here what it is called for customers.
 */

export function toShipmentV1(shipment: ShipmentSummary): ShipmentV1 {
  return {
    id: shipment.id,
    reference: shipment.reference,
    customerRef: shipment.customerRef,
    status: shipment.status,
    statusSince: shipment.statusOccurredAt,
    serviceLevel: shipment.serviceLevel,
    origin: toAddressV1(shipment.origin),
    destination: toAddressV1(shipment.destination),
    promisedAt: shipment.promisedAt,
    estimatedAt: shipment.estimatedAt,
    deliveredAt: shipment.deliveredAt,
    createdAt: shipment.createdAt,
  };
}

export function toShipmentDetailV1(shipment: ShipmentDetail): ShipmentDetailV1 {
  const { priceCents, currency } = shipment;
  return {
    ...toShipmentV1(shipment),
    bookedAt: shipment.bookedAt,
    price: priceCents === null ? null : { amountCents: priceCents, currency },
    legs: shipment.legs.map((leg) => ({
      carrier: { id: leg.carrier.id, name: leg.carrier.name },
      service: leg.carrierService,
      trackingNumber: leg.trackingNumber,
      status: leg.status,
    })),
    parcels: shipment.parcels.map((parcel) => ({
      id: parcel.id,
      weightGrams: parcel.weightGrams,
      lengthMm: parcel.lengthMm,
      widthMm: parcel.widthMm,
      heightMm: parcel.heightMm,
      description: parcel.description,
    })),
    history: shipment.history.map((entry) => ({
      status: entry.to,
      occurredAt: entry.occurredAt,
      reason: entry.reason,
    })),
  };
}

export function fromCreateV1(input: CreateShipmentV1): CreateShipmentInput {
  return {
    serviceLevel: input.serviceLevel,
    origin: fromAddressV1(input.origin),
    destination: fromAddressV1(input.destination),
    parcels: input.parcels.map((parcel) => ({
      weightGrams: parcel.weightGrams,
      lengthMm: parcel.lengthMm,
      widthMm: parcel.widthMm,
      heightMm: parcel.heightMm,
      description: parcel.description ?? undefined,
    })),
    customerRef: input.customerRef ?? undefined,
  };
}

function fromAddressV1(address: NewAddressV1): Address {
  return {
    name: address.name,
    line1: address.line1,
    line2: address.line2 ?? undefined,
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    country: address.country,
    phone: address.phone ?? undefined,
  };
}

function toAddressV1(address: Address): AddressV1 {
  return {
    name: address.name,
    line1: address.line1,
    line2: address.line2 ?? null,
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    country: address.country,
    phone: address.phone ?? null,
  };
}
