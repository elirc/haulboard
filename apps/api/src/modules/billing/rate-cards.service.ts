import type { CustomerView, OffsetPage, PriceBreakdown } from '@haulboard/contracts';
import type { RateCard } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { CustomersService } from '../customers/customers.service';
import { dayOf, formatDay } from './days';
import type { CreateRateCardDto } from './dto/create-rate-card.dto';
import type { EndRateCardDto } from './dto/end-rate-card.dto';
import type { ListRateCardsDto } from './dto/list-rate-cards.dto';
import type { PriceCheckDto } from './dto/price-check.dto';
import { RateCardDetailDto, RateCardSummaryDto } from './dto/rate-card.dto';
import { PricingService } from './pricing.service';
import { RateCardsRepository } from './rate-cards.repository';

/**
 * Quotes and invoices refer to cards, so a saved card never changes, except that it can
 * end sooner. A mistake that has not started is withdrawn and saved again. New prices
 * are a new card that starts when the old one ends.
 */
@Injectable()
export class RateCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: RateCardsRepository,
    private readonly customers: CustomersService,
    private readonly pricing: PricingService,
    private readonly audit: AuditService,
  ) {}

  async list(filter: ListRateCardsDto): Promise<OffsetPage<RateCardSummaryDto>> {
    const { rows, total } = await this.cards.findPage(filter);
    return {
      items: rows.map((row) => RateCardSummaryDto.fromRow(row)),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
    };
  }

  async read(id: string, tx?: Tx): Promise<RateCardDetailDto> {
    const card = await this.cards.findById(id, tx);
    if (!card) throw new NotFoundError('Rate card');
    return RateCardDetailDto.fromRow(card);
  }

  async create(auth: AuthContext, dto: CreateRateCardDto): Promise<RateCardDetailDto> {
    if (dto.validFrom < dayOf(new Date())) {
      throw new InvalidInputError('New prices cannot start in the past', [
        { path: 'validFrom', message: 'Use today or a later day' },
      ]);
    }
    if (dto.customerId) {
      const { name, currency } = await this.customer(auth, dto.customerId);
      if (currency !== dto.currency) {
        throw new InvalidInputError(`${name} is billed in ${currency}`, [
          { path: 'currency', message: `Use ${currency}` },
        ]);
      }
    }
    return this.prisma.transaction(async (tx) => {
      const id = await this.cards.create(dto, tx);
      if (!id) throw await this.overlap(dto, tx);
      await this.audit.record(
        auth,
        {
          action: 'rate_card.created',
          entity: { type: 'rate_card', id },
          customerId: dto.customerId,
          details: { name: dto.name, lines: dto.lines.length },
        },
        tx,
      );
      return this.read(id, tx);
    });
  }

  /** For a card with a mistake in it. It stays readable, and its days are free again. */
  async withdraw(auth: AuthContext, id: string): Promise<RateCardDetailDto> {
    return this.prisma.transaction(async (tx) => {
      const card = await this.lock(id, tx);
      if (card.validFrom <= dayOf(new Date())) {
        throw new ConflictError(
          'This rate card has started. End it and create a new one',
          'rate_card_started',
        );
      }
      await this.cards.markWithdrawn(id, tx);
      await this.audit.record(
        auth,
        {
          action: 'rate_card.withdrawn',
          entity: { type: 'rate_card', id },
          customerId: card.customerId,
          details: { name: card.name },
        },
        tx,
      );
      return this.read(id, tx);
    });
  }

  /** Sets the last day. It can only move closer, so it never runs into the next card. */
  async end(auth: AuthContext, id: string, dto: EndRateCardDto): Promise<RateCardDetailDto> {
    return this.prisma.transaction(async (tx) => {
      const card = await this.lock(id, tx);
      if (card.validTo !== null && dto.validTo > card.validTo) {
        throw new ConflictError(
          `This rate card already ends on ${formatDay(card.validTo)}`,
          'rate_card_ended',
        );
      }
      if (dto.validTo < dayOf(new Date())) {
        throw new InvalidInputError('The last day cannot be in the past');
      }
      if (dto.validTo < card.validFrom) {
        throw new InvalidInputError('The last day is before the first day');
      }
      await this.cards.setLastDay(id, dto.validTo, tx);
      await this.audit.record(
        auth,
        {
          action: 'rate_card.ended',
          entity: { type: 'rate_card', id },
          customerId: card.customerId,
          details: { validTo: formatDay(dto.validTo) },
        },
        tx,
      );
      return this.read(id, tx);
    });
  }

  /** What this customer would pay today or on `shipDate`, in their own currency. */
  async priceCheck(auth: AuthContext, dto: PriceCheckDto): Promise<PriceBreakdown> {
    const { currency } = await this.customer(auth, dto.customerId);
    return this.pricing.price({ ...dto, currency });
  }

  /** The id comes from the body, so an unknown one is wrong input and not a missing page. */
  private async customer(auth: AuthContext, id: string): Promise<CustomerView> {
    try {
      return await this.customers.get(auth, id);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      throw new InvalidInputError('This customer does not exist', [
        { path: 'customerId', message: 'Unknown customer' },
      ]);
    }
  }

  /** Keeps others from changing the card until the transaction ends. */
  private async lock(id: string, tx: Tx): Promise<RateCard> {
    const card = await this.cards.lock(id, tx);
    if (!card) throw new NotFoundError('Rate card');
    if (card.withdrawnAt) {
      throw new ConflictError('This rate card was withdrawn', 'rate_card_withdrawn');
    }
    return card;
  }

  private async overlap(dto: CreateRateCardDto, tx: Tx): Promise<ConflictError> {
    const other = await this.cards.findOverlapping(dto, tx);
    const period = other
      ? `"${other.name}", which runs from ${formatDay(other.validFrom)} to ${
          other.validTo ? formatDay(other.validTo) : 'further notice'
        }`
      : 'another rate card';
    return new ConflictError(`The dates overlap ${period}`, 'rate_card_overlap', {
      rateCardId: other?.id,
    });
  }
}
