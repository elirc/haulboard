import type { OffsetPage, PriceBreakdown } from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { CreateRateCardDto } from './dto/create-rate-card.dto';
import { EndRateCardDto } from './dto/end-rate-card.dto';
import { ListRateCardsDto } from './dto/list-rate-cards.dto';
import { PriceCheckDto } from './dto/price-check.dto';
import type { RateCardDetailDto, RateCardSummaryDto } from './dto/rate-card.dto';
import { PricingService } from './pricing.service';
import { RateCardsService } from './rate-cards.service';

/** Billing staff only. Customers see prices through their quotes, never the card itself. */
@Roles('billing')
@Controller('api/billing')
export class RateCardsController {
  constructor(
    private readonly rateCards: RateCardsService,
    private readonly pricing: PricingService,
  ) {}

  @Get('rate-cards')
  list(@Query() query: unknown): Promise<OffsetPage<RateCardSummaryDto>> {
    return this.rateCards.list(ListRateCardsDto.fromQuery(query));
  }

  @Get('rate-cards/:id')
  read(@Param('id', new IdPipe('Rate card')) id: string): Promise<RateCardDetailDto> {
    return this.rateCards.read(id);
  }

  @Post('rate-cards')
  create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<RateCardDetailDto> {
    return this.rateCards.create(auth, CreateRateCardDto.fromBody(body));
  }

  /** Takes back a card that has not started yet, so that the right one can take its place. */
  @Post('rate-cards/:id/withdraw')
  @HttpCode(200)
  withdraw(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Rate card')) id: string,
  ): Promise<RateCardDetailDto> {
    return this.rateCards.withdraw(auth, id);
  }

  @Post('rate-cards/:id/end')
  @HttpCode(200)
  end(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Rate card')) id: string,
    @Body() body: unknown,
  ): Promise<RateCardDetailDto> {
    return this.rateCards.end(auth, id, EndRateCardDto.fromBody(body));
  }

  /** Answers "what would this customer pay?" without making a quote. */
  @Post('price-check')
  @HttpCode(200)
  priceCheck(@Body() body: unknown): Promise<PriceBreakdown> {
    return this.pricing.price(PriceCheckDto.fromBody(body));
  }
}
