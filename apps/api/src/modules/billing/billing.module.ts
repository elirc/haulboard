import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { BillingConsumer } from './billing.consumer';
import { ChargesController } from './charges.controller';
import { ChargesRepository } from './charges.repository';
import { ChargesService } from './charges.service';
import { PricingModule } from './pricing.module';

/** Charges, and later invoices. Prices are in `PricingModule`, which shipments can import. */
@Module({
  imports: [PricingModule, ShipmentsModule],
  controllers: [ChargesController],
  providers: [BillingConsumer, ChargesRepository, ChargesService],
})
export class BillingModule {}
