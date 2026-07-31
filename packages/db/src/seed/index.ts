import { createPrismaClient, hashPassword } from '../index';
import { seedDriverDay } from './driver-day';
import { seedFleet } from './fleet';
import { seedDefaultRateCard } from './rate-cards';
import { seedWarehouses } from './warehouses';

/** Local logins. Every account uses this password. */
export const DEV_PASSWORD = 'haulboard-dev';

const CARRIERS = [
  { id: 'pronghorn', name: 'Pronghorn Express' },
  { id: 'tidewater', name: 'Tidewater Freight' },
  { id: 'kestrel', name: 'Kestrel Courier' },
  { id: 'own_fleet', name: 'Haulboard Fleet' },
];

const STAFF = [
  { email: 'admin@haulboard.example', name: 'Avery Admin', role: 'admin' },
  { email: 'dispatch@haulboard.example', name: 'Dana Dispatch', role: 'dispatcher' },
  { email: 'warehouse@haulboard.example', name: 'Wren Warehouse', role: 'warehouse' },
  { email: 'driver@haulboard.example', name: 'Devon Driver', role: 'driver' },
  { email: 'billing@haulboard.example', name: 'Blair Billing', role: 'billing' },
] as const;

const CUSTOMERS = [
  { code: 'FERNWOOD', name: 'Fernwood Kitchenware', email: 'ops@fernwood.example' },
  { code: 'QUILLON', name: 'Quillon Books', email: 'ops@quillon.example' },
];

async function main(): Promise<void> {
  const prisma = createPrismaClient();
  try {
    const passwordHash = await hashPassword(DEV_PASSWORD);

    for (const carrier of CARRIERS) {
      await prisma.carrier.upsert({ where: { id: carrier.id }, create: carrier, update: {} });
    }
    for (const user of STAFF) {
      await prisma.user.upsert({
        where: { email: user.email },
        create: { ...user, passwordHash },
        update: {},
      });
    }
    for (const { code, name, email } of CUSTOMERS) {
      const customer = await prisma.customer.upsert({
        where: { code },
        create: { code, name, billingEmail: email },
        update: {},
      });
      await prisma.user.upsert({
        where: { email },
        create: {
          email,
          name: `${name} Operations`,
          role: 'customer',
          customerId: customer.id,
          passwordHash,
        },
        update: {},
      });
    }
    await seedDefaultRateCard(prisma);
    await seedWarehouses(prisma);
    await seedFleet(prisma);
    await seedDriverDay(prisma);
    console.log(
      `Seeded carriers, staff, prices, ${CUSTOMERS.length} customers, two warehouses and a small fleet.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
