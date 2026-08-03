import type { CreateShipmentRequest } from '@haulboard/contracts';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import type { TestApp } from './app';

export const address = (name = 'Fernwood Kitchenware') => ({
  name,
  line1: '12 Mill Road',
  city: 'Chicago',
  region: 'IL',
  postalCode: '60607',
  country: 'US',
});

/** A body for `POST /api/shipments`. */
export const shipmentBody = (
  overrides: Partial<CreateShipmentRequest> = {},
): CreateShipmentRequest => ({
  origin: address(),
  destination: { ...address('Quillon Books'), city: 'Denver', region: 'CO', postalCode: '80202' },
  parcels: [{ weightGrams: 1200, lengthMm: 300, widthMm: 200, heightMm: 100 }],
  ...overrides,
});

/** One service of each outside carrier. */
const SERVICES: Record<string, string> = {
  pronghorn: 'GROUND',
  tidewater: 'LTL-STD',
  kestrel: 'SAMEDAY',
};

/** A booked shipment with one leg per carrier, for tests that start after the booking. */
export async function bookedShipment(
  t: TestApp,
  customerId: string,
  carrierIds: string[] = ['pronghorn'],
): Promise<{ id: string; reference: string; legIds: string[] }> {
  const caller = systemContext('test');
  const { origin, destination, parcels } = shipmentBody();
  const { id, reference } = await t.prisma.shipment.create({
    data: {
      customerId,
      origin,
      destination,
      priceCents: 2500,
      parcels: { create: parcels },
      legs: {
        create: carrierIds.map((carrierId, index) => ({
          carrierId,
          carrierService: SERVICES[carrierId],
          sequence: index + 1,
          origin,
          destination,
        })),
      },
    },
  });
  await t.app
    .get(PrismaService)
    .transaction((tx) =>
      t.app.get(ShipmentStatusService).transition(tx, caller, { shipmentId: id, to: 'booked' }),
    );
  const legs = await t.prisma.shipmentLeg.findMany({
    where: { shipmentId: id },
    orderBy: { sequence: 'asc' },
  });
  return { id, reference, legIds: legs.map((leg) => leg.id) };
}
