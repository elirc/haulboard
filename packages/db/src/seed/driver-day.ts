import type { Prisma, PrismaClient, ShipmentStatus } from '../index';
import { DEVON } from './fleet';

const MILL = {
  name: 'Fernwood Kitchenware',
  line1: '2100 Mill Street',
  line2: 'Dock 4',
  city: 'Chicago',
  region: 'IL',
  postalCode: '60608',
  country: 'US',
  phone: '312-555-0118',
};

/** In driving order. Goods without a pickup were loaded at the warehouse. */
const SHIPMENTS = [
  {
    customer: 'FERNWOOD',
    pickup: MILL,
    parcels: 3,
    destination: {
      name: 'Juniper Street Kitchen',
      line1: '418 Juniper Street',
      city: 'Chicago',
      region: 'IL',
      postalCode: '60614',
      country: 'US',
      phone: '312-555-0164',
    },
  },
  {
    customer: 'QUILLON',
    parcels: 1,
    destination: {
      name: 'Marlow Reading Room',
      line1: '77 Marlow Avenue',
      line2: 'Side entrance',
      city: 'Evanston',
      region: 'IL',
      postalCode: '60201',
      country: 'US',
      phone: '847-555-0127',
    },
  },
  {
    customer: 'QUILLON',
    parcels: 2,
    destination: {
      name: 'Lakeview Primary School',
      line1: '9 Schoolhouse Lane',
      city: 'Skokie',
      region: 'IL',
      postalCode: '60076',
      country: 'US',
    },
  },
];

const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

/**
 * A route that Devon Driver is in the middle of, so that the driver view has something to
 * show. A route is for one day, so the first start of another day adds a new one, unless
 * the last one is still open.
 */
export async function seedDriverDay(prisma: PrismaClient): Promise<void> {
  const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email: DEVON } } });
  const warehouse = await prisma.warehouse.findUniqueOrThrow({ where: { code: 'CHI1' } });
  // Swedish dates look like 2026-07-27.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: warehouse.timeZone }).format();
  const day = new Date(`${today}T00:00:00.000Z`);
  const name = 'North, morning';

  const planned = await prisma.route.findFirst({
    where: {
      OR: [
        { assignment: { driverId: driver.id }, status: 'started' },
        { assignment: { driverId: driver.id }, day },
        { warehouseId: warehouse.id, day, name },
      ],
    },
  });
  const vehicle = await prisma.vehicle.findFirst({
    where: { assignments: { none: { day } } },
    orderBy: { code: 'desc' },
  });
  if (planned || !vehicle) return;

  await prisma.$transaction(async (tx) => {
    const pickups: Prisma.RouteStopUncheckedCreateWithoutRouteInput[] = [];
    const deliveries: Prisma.RouteStopUncheckedCreateWithoutRouteInput[] = [];
    for (const { customer, pickup, destination, parcels } of SHIPMENTS) {
      const legId = await createShipment(tx, {
        customer,
        origin: pickup ?? (warehouse.address as Prisma.InputJsonObject),
        destination,
        parcels,
        status: pickup ? 'picked_up' : 'out_for_delivery',
        since: pickup ? minutesAgo(40) : minutesAgo(75),
      });
      if (pickup) {
        pickups.push({
          legId,
          kind: 'pickup',
          position: pickups.length + 1,
          status: 'completed',
          arrivedAt: minutesAgo(48),
          finishedAt: minutesAgo(40),
        });
      }
      deliveries.push({ legId, kind: 'delivery', position: 0 });
    }
    const assignment = await tx.driverAssignment.create({
      data: { driverId: driver.id, vehicleId: vehicle.id, day },
    });
    await tx.route.create({
      data: {
        day,
        name,
        warehouseId: warehouse.id,
        assignmentId: assignment.id,
        status: 'started',
        startedAt: minutesAgo(75),
        stops: {
          create: [
            ...pickups,
            ...deliveries.map((stop, index) => ({
              ...stop,
              position: pickups.length + index + 1,
            })),
          ],
        },
      },
    });
  });
}

/** Booked this morning, for our own fleet. Returns the id of its only leg. */
async function createShipment(
  tx: Prisma.TransactionClient,
  input: {
    customer: string;
    origin: Prisma.InputJsonObject;
    destination: Prisma.InputJsonObject;
    parcels: number;
    status: ShipmentStatus;
    since: Date;
  },
): Promise<string> {
  const { origin, destination, status, since } = input;
  const customer = await tx.customer.findUniqueOrThrow({ where: { code: input.customer } });
  const [createdAt, bookedAt] = [minutesAgo(180), minutesAgo(175)];
  const { legs } = await tx.shipment.create({
    data: {
      customerId: customer.id,
      origin,
      destination,
      status,
      statusOccurredAt: since,
      createdAt,
      bookedAt,
      priceCents: 1850,
      promisedAt: minutesAgo(-6 * 60),
      parcels: {
        create: Array.from({ length: input.parcels }, () => ({
          weightGrams: 4200,
          lengthMm: 400,
          widthMm: 300,
          heightMm: 200,
        })),
      },
      legs: {
        create: {
          sequence: 1,
          carrierId: 'own_fleet',
          origin,
          destination,
          status,
          statusOccurredAt: since,
          startedAt: since,
        },
      },
      history: {
        create: [
          { toStatus: 'created', source: 'system', occurredAt: createdAt },
          { fromStatus: 'created', toStatus: 'booked', source: 'system', occurredAt: bookedAt },
          { fromStatus: 'booked', toStatus: status, source: 'driver', occurredAt: since },
        ],
      },
    },
    select: { legs: { select: { id: true } } },
  });
  return legs[0]!.id;
}
