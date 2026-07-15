import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { BillingConsumer } from './billing.consumer';
import { ChargesRepository } from './charges.repository';
import { ChargesService } from './charges.service';
import { PricingModule } from './pricing.module';

/** Charges, and later invoices. Prices are in `PricingModule`, which shipments can import. */
@Module({
  imports: [PricingModule, ShipmentsModule],
  providers: [BillingConsumer, ChargesRepository, ChargesService],
})
export class BillingModule {}
