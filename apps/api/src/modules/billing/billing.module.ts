import { Module } from '@nestjs/common';
import { PricingService } from './pricing.service';
import { RateCardsController } from './rate-cards.controller';
import { RateCardsRepository } from './rate-cards.repository';
import { RateCardsService } from './rate-cards.service';

@Module({
  controllers: [RateCardsController],
  providers: [RateCardsRepository, RateCardsService, PricingService],
  exports: [PricingService],
})
export class BillingModule {}
