import type { OffsetPageQuery } from '@haulboard/contracts';
import type { Charge, ChargeType, Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

export interface NewCharge {
  customerId: string;
  shipmentId: string;
  type: ChargeType;
  description: string;
  amountCents: number;
  currency: string;
  incurredAt: Date;
}

/** The only place that reads and writes `charges`. A charge is never updated. */
@Injectable()
export class ChargesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Latest first. */
  async findPage(
    where: Prisma.ChargeWhereInput,
    { page, pageSize }: OffsetPageQuery,
  ): Promise<{ rows: Charge[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.client.charge.findMany({
        where,
        orderBy: [{ incurredAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.client.charge.count({ where }),
    ]);
    return { rows, total };
  }

  add(charge: NewCharge, tx: Tx): Promise<Charge> {
    return tx.charge.create({ data: charge });
  }

  /**
   * For base, fuel and cancellation, which a shipment can have once. Returns false when
   * it has one. If somebody is adding it at this moment, it waits to see how that ends.
   */
  async addOnce(charge: NewCharge, tx: Tx): Promise<boolean> {
    // ON CONFLICT DO NOTHING covers the charges_once_per_shipment_key index.
    const { count } = await tx.charge.createMany({ data: [charge], skipDuplicates: true });
    return count === 1;
  }

  async hasBaseCharge(shipmentId: string): Promise<boolean> {
    const where = { shipmentId, type: 'base' } as const;
    return (await this.prisma.client.charge.count({ where })) > 0;
  }
}
