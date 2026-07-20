import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { PricingService } from './pricing.service';
import { RateCardsController } from './rate-cards.controller';
import { RateCardsRepository } from './rate-cards.repository';
import { RateCardsService } from './rate-cards.service';

/**
 * Rate cards and prices, apart from the rest of billing: shipments ask here for a
 * price, and billing reads shipments. In one module, those two would import each other.
 */
@Module({
  imports: [CustomersModule],
  controllers: [RateCardsController],
  providers: [RateCardsRepository, RateCardsService, PricingService],
  exports: [PricingService],
})
export class PricingModule {}
