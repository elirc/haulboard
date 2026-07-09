import type { PrismaClient, ServiceLevel } from '../generated/client';

/** Top of each weight band, in pounds. */
const BANDS = [1, 2, 5, 10, 20, 50, 100, 150, 500, 1000, 2500, 5000];

const SERVICES: { serviceLevel: ServiceLevel; factor: number; maxZone: number }[] = [
  { serviceLevel: 'economy', factor: 0.85, maxZone: 8 },
  { serviceLevel: 'standard', factor: 1, maxZone: 8 },
  { serviceLevel: 'express', factor: 1.9, maxZone: 8 },
  { serviceLevel: 'same_day', factor: 2.4, maxZone: 2 },
];

/** A made-up price list that grows with zone and weight, with cheaper pounds above 150. */
function priceCents(zone: number, pounds: number, factor: number): number {
  const parcelPounds = Math.min(pounds, 150);
  const freightPounds = pounds - parcelPounds;
  const perPound = 35 + 9 * zone;
  const cents = 700 + 120 * zone + perPound * (parcelPounds + freightPounds * 0.4);
  return Math.round(cents * factor);
}

/** The card for customers without their own. Leaves an existing one alone. */
export async function seedDefaultRateCard(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.rateCard.findFirst({ where: { customerId: null } });
  if (existing) return;
  await prisma.rateCard.create({
    data: {
      name: 'Standard prices 2026',
      currency: 'USD',
      validFrom: new Date('2026-01-01T00:00:00Z'),
      fuelSurchargeBps: 1250,
      lines: {
        create: SERVICES.flatMap(({ serviceLevel, factor, maxZone }) =>
          Array.from({ length: maxZone }, (_, i) => i + 1).flatMap((zone) =>
            BANDS.map((maxWeightLb) => ({
              serviceLevel,
              zone,
              maxWeightLb,
              priceCents: priceCents(zone, maxWeightLb, factor),
            })),
          ),
        ),
      },
    },
  });
}
