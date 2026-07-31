import type { PrismaClient } from '../index';

const VEHICLES = [
  { code: 'VAN-01', licensePlate: 'HB 1001' },
  { code: 'VAN-02', licensePlate: 'HB 1002' },
  { code: 'TRUCK-01', licensePlate: 'HB 2001' },
];

export const DEVON = 'driver@haulboard.example';
const DRIVERS = [{ email: DEVON, phone: '+1 312 555 0142' }];

/** Vehicles, and the driver behind the login with the role `driver`. */
export async function seedFleet(prisma: PrismaClient): Promise<void> {
  for (const vehicle of VEHICLES) {
    await prisma.vehicle.upsert({
      where: { code: vehicle.code },
      create: vehicle,
      update: {},
    });
  }
  for (const { email, phone } of DRIVERS) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.driver.upsert({
      where: { userId: user.id },
      create: { userId: user.id, phone },
      update: {},
    });
  }
}
