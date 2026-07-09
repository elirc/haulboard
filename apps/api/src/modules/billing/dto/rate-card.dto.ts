import type { RateCardDetail, RateCardLineInput, RateCardSummary } from '@haulboard/contracts';
import type { RateCard } from '@haulboard/db';
import { formatDay } from '../days';
import type { RateCardWithLines } from '../rate-cards.repository';

/** What the API returns for a card in a list. */
export class RateCardSummaryDto implements RateCardSummary {
  id!: string;
  customerId!: string | null;
  name!: string;
  currency!: string;
  validFrom!: string;
  validTo!: string | null;
  fuelSurchargeBps!: number;
  withdrawnAt!: string | null;
  createdAt!: string;

  static fromRow(row: RateCard): RateCardSummaryDto {
    return fill(new RateCardSummaryDto(), row);
  }
}

export class RateCardDetailDto extends RateCardSummaryDto implements RateCardDetail {
  lines!: RateCardLineInput[];

  static override fromRow(row: RateCardWithLines): RateCardDetailDto {
    const dto = fill(new RateCardDetailDto(), row);
    dto.lines = row.lines.map(({ serviceLevel, zone, maxWeightLb, priceCents }) => ({
      serviceLevel,
      zone,
      maxWeightLb,
      priceCents,
    }));
    return dto;
  }
}

function fill<T extends RateCardSummaryDto>(dto: T, row: RateCard): T {
  dto.id = row.id;
  dto.customerId = row.customerId;
  dto.name = row.name;
  dto.currency = row.currency;
  dto.validFrom = formatDay(row.validFrom);
  dto.validTo = row.validTo === null ? null : formatDay(row.validTo);
  dto.fuelSurchargeBps = row.fuelSurchargeBps;
  dto.withdrawnAt = row.withdrawnAt?.toISOString() ?? null;
  dto.createdAt = row.createdAt.toISOString();
  return dto;
}
