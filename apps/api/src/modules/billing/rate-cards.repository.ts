import type { RateCardLineInput } from '@haulboard/contracts';
import type { Prisma, RateCard, RateCardLine, ServiceLevel } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import type { CreateRateCardDto } from './dto/create-rate-card.dto';
import type { ListRateCardsDto } from './dto/list-rate-cards.dto';

export type RateCardWithLines = RateCard & { lines: RateCardLine[] };

const BY_BAND = [
  { serviceLevel: 'asc' },
  { zone: 'asc' },
  { maxWeightLb: 'asc' },
] satisfies Prisma.RateCardLineOrderByWithRelationInput[];

/** The only place that reads and writes `rate_cards` and `rate_card_lines`. */
@Injectable()
export class RateCardsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPage(filter: ListRateCardsDto): Promise<{ rows: RateCard[]; total: number }> {
    const where: Prisma.RateCardWhereInput = {
      customerId: filter.customerId,
      ...(filter.activeOn && validOn(filter.activeOn)),
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.rateCard.findMany({
        where,
        orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      this.prisma.client.rateCard.count({ where }),
    ]);
    return { rows, total };
  }

  findById(id: string, db: Tx = this.prisma.client): Promise<RateCardWithLines | null> {
    return db.rateCard.findUnique({
      where: { id },
      include: { lines: { orderBy: BY_BAND } },
    });
  }

  /** The customer's own card for that day, or else the default card. Lines are lightest first. */
  async findForPricing(query: {
    customerId: string;
    currency: string;
    serviceLevel: ServiceLevel;
    day: Date;
  }): Promise<RateCardWithLines | null> {
    const cards = await this.prisma.client.rateCard.findMany({
      where: {
        currency: query.currency,
        OR: [{ customerId: query.customerId }, { customerId: null }],
        ...validOn(query.day),
      },
      include: { lines: { where: { serviceLevel: query.serviceLevel }, orderBy: BY_BAND } },
    });
    return cards.find((card) => card.customerId !== null) ?? cards[0] ?? null;
  }

  /** Returns null when the card would overlap another one, also when both are saved at once. */
  async create(dto: CreateRateCardDto, tx: Tx): Promise<string | null> {
    // ON CONFLICT DO NOTHING covers the rate_cards_no_overlap constraint too.
    const [card] = await tx.rateCard.createManyAndReturn({
      data: [
        {
          customerId: dto.customerId,
          name: dto.name,
          currency: dto.currency,
          validFrom: dto.validFrom,
          validTo: dto.validTo,
          fuelSurchargeBps: dto.fuelSurchargeBps,
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!card) return null;
    await this.addLines(card.id, dto.lines, tx);
    return card.id;
  }

  findOverlapping(dto: CreateRateCardDto, tx: Tx): Promise<RateCard | null> {
    return tx.rateCard.findFirst({
      where: {
        customerId: dto.customerId,
        currency: dto.currency,
        validFrom: dto.validTo === null ? undefined : { lte: dto.validTo },
        OR: [{ validTo: null }, { validTo: { gte: dto.validFrom } }],
      },
      orderBy: { validFrom: 'asc' },
    });
  }

  /** Locks the card until the transaction ends. */
  async lock(id: string, tx: Tx): Promise<RateCard | null> {
    await tx.$queryRaw`SELECT id FROM rate_cards WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.rateCard.findUnique({ where: { id } });
  }

  async replaceLines(id: string, lines: RateCardLineInput[], tx: Tx): Promise<void> {
    await tx.rateCardLine.deleteMany({ where: { rateCardId: id } });
    await this.addLines(id, lines, tx);
    await tx.rateCard.update({ where: { id }, data: { updatedAt: new Date() } });
  }

  async setLastDay(id: string, validTo: Date, tx: Tx): Promise<void> {
    await tx.rateCard.update({ where: { id }, data: { validTo } });
  }

  private async addLines(id: string, lines: RateCardLineInput[], tx: Tx): Promise<void> {
    await tx.rateCardLine.createMany({
      data: lines.map(({ serviceLevel, zone, maxWeightLb, priceCents }) => ({
        rateCardId: id,
        serviceLevel,
        zone,
        maxWeightLb,
        priceCents,
      })),
    });
  }
}

/** Sits under `AND`, so that it can be spread next to a filter with an `OR` of its own. */
function validOn(day: Date): Prisma.RateCardWhereInput {
  return {
    validFrom: { lte: day },
    AND: [{ OR: [{ validTo: null }, { validTo: { gte: day } }] }],
  };
}
