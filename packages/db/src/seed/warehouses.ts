import type { BinKind, PrismaClient } from '../index';

const WAREHOUSES = [
  {
    code: 'CHI1',
    name: 'Chicago',
    timeZone: 'America/Chicago',
    address: {
      name: 'Haulboard Chicago',
      line1: '400 Canal Yard',
      city: 'Chicago',
      region: 'IL',
      postalCode: '60607',
      country: 'US',
    },
  },
  {
    code: 'DEN1',
    name: 'Denver',
    timeZone: 'America/Denver',
    address: {
      name: 'Haulboard Denver',
      line1: '18 Railhead Road',
      city: 'Denver',
      region: 'CO',
      postalCode: '80216',
      country: 'US',
    },
  },
];

/** The same bins in each warehouse. */
const BINS: { code: string; zone: string; kind: BinKind }[] = [
  { code: 'DOCK-1', zone: 'DOCK', kind: 'dock' },
  { code: 'DOCK-2', zone: 'DOCK', kind: 'dock' },
  ...['A', 'B'].flatMap((zone) =>
    [1, 2, 3, 4, 5, 6].map((n) => ({ code: `${zone}-0${n}`, zone, kind: 'storage' as const })),
  ),
  { code: 'PACK-1', zone: 'PACK', kind: 'packing' },
];

const SKUS = [
  { customer: 'FERNWOOD', code: 'MUG-BLUE', name: 'Stoneware mug, blue' },
  { customer: 'FERNWOOD', code: 'PAN-28', name: 'Frying pan, 28 cm' },
  { customer: 'FERNWOOD', code: 'KETTLE-17', name: 'Kettle, 1.7 l' },
  { customer: 'FERNWOOD', code: 'BOARD-OAK', name: 'Oak cutting board' },
  { customer: 'QUILLON', code: 'ATLAS-26', name: 'Road atlas 2026' },
  { customer: 'QUILLON', code: 'NOVEL-SALT', name: 'Salt and Sleepers, paperback' },
  { customer: 'QUILLON', code: 'NOTEBOOK-A5', name: 'Notebook A5, dotted' },
];

/** Some of it still stands on the dock, so that there is something to put away. */
const STOCK = [
  { warehouse: 'CHI1', bin: 'A-01', sku: 'MUG-BLUE', quantity: 240 },
  { warehouse: 'CHI1', bin: 'A-02', sku: 'MUG-BLUE', quantity: 36 },
  { warehouse: 'CHI1', bin: 'A-03', sku: 'PAN-28', quantity: 80 },
  { warehouse: 'CHI1', bin: 'B-01', sku: 'ATLAS-26', quantity: 500 },
  { warehouse: 'CHI1', bin: 'B-02', sku: 'NOVEL-SALT', quantity: 320 },
  { warehouse: 'CHI1', bin: 'DOCK-1', sku: 'MUG-BLUE', quantity: 60 },
  { warehouse: 'CHI1', bin: 'DOCK-1', sku: 'KETTLE-17', quantity: 24 },
  { warehouse: 'DEN1', bin: 'A-01', sku: 'PAN-28', quantity: 45 },
  { warehouse: 'DEN1', bin: 'B-01', sku: 'NOTEBOOK-A5', quantity: 1200 },
];

/** All items of a receipt belong to one customer. */
const RECEIPTS = [
  {
    warehouse: 'CHI1',
    customerRef: 'PO-1042',
    dock: null,
    lines: [
      { sku: 'BOARD-OAK', quantity: 40 },
      { sku: 'PAN-28', quantity: 25 },
    ],
  },
  {
    warehouse: 'CHI1',
    customerRef: 'PO-77',
    dock: 'DOCK-2',
    lines: [
      { sku: 'NOTEBOOK-A5', quantity: 300 },
      { sku: 'NOVEL-SALT', quantity: 100 },
    ],
  },
];

/**
 * Runs on every start of the local stack. It adds what is missing and leaves alone what
 * people have changed since.
 */
export async function seedWarehouses(prisma: PrismaClient): Promise<void> {
  const binIds = new Map<string, string>();
  const warehouseIds = new Map<string, string>();
  for (const data of WAREHOUSES) {
    const { id: warehouseId, code } = await prisma.warehouse.upsert({
      where: { code: data.code },
      create: data,
      update: {},
    });
    warehouseIds.set(code, warehouseId);
    await prisma.bin.createMany({
      data: BINS.map((bin) => ({ ...bin, warehouseId })),
      skipDuplicates: true,
    });
    for (const bin of await prisma.bin.findMany({ where: { warehouseId } })) {
      binIds.set(`${code}/${bin.code}`, bin.id);
    }
  }

  const skus = new Map<string, { id: string; customerId: string }>();
  for (const { customer, code, name } of SKUS) {
    const { id: customerId } = await prisma.customer.findUniqueOrThrow({
      where: { code: customer },
    });
    const sku = await prisma.sku.upsert({
      where: { customerId_code: { customerId, code } },
      create: { customerId, code, name },
      update: {},
    });
    skus.set(code, sku);
  }

  for (const { warehouse, bin, sku, quantity } of STOCK) {
    const { id: skuId, customerId } = skus.get(sku)!;
    await putInStock(prisma, {
      skuId,
      customerId,
      binId: binIds.get(`${warehouse}/${bin}`)!,
      quantity,
    });
  }

  for (const { warehouse, customerRef, dock, lines } of RECEIPTS) {
    const items = lines.map(({ sku, quantity }) => {
      const { id: skuId, customerId } = skus.get(sku)!;
      return { skuId, customerId, expectedQuantity: quantity };
    });
    const { customerId } = items[0]!;
    if (await prisma.inboundReceipt.findFirst({ where: { customerId, customerRef } })) continue;
    await prisma.$transaction(async (tx) => {
      const receipt = await tx.inboundReceipt.create({
        data: {
          customerId,
          customerRef,
          warehouseId: warehouseIds.get(warehouse)!,
          expectedOn: new Date(Date.now() + (dock ? 0 : 24 * 60 * 60 * 1000)),
          ...(dock && {
            status: 'arrived' as const,
            arrivedAt: new Date(),
            dockBinId: binIds.get(`${warehouse}/${dock}`)!,
          }),
        },
      });
      await tx.inboundReceiptLine.createMany({
        data: items.map((item) => ({ ...item, receiptId: receipt.id })),
      });
    });
  }
}

/** A stock level never comes without its movement: the movements have to add up to it. */
async function putInStock(
  prisma: PrismaClient,
  line: { skuId: string; customerId: string; binId: string; quantity: number },
): Promise<void> {
  const { quantity, ...place } = line;
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.stockLevel.createMany({
      data: [{ ...place, onHand: quantity }],
      skipDuplicates: true,
    });
    if (count === 0) return;
    await tx.stockMovement.create({
      data: {
        ...place,
        kind: 'receive',
        onHandChange: quantity,
        reservedChange: 0,
        actorType: 'system',
        actorId: 'seed',
      },
    });
  });
}
