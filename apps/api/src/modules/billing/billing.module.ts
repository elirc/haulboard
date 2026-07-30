import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { BillingConsumer } from './billing.consumer';
import { ChargesController } from './charges.controller';
import { ChargesRepository } from './charges.repository';
import { ChargesService } from './charges.service';
import { InvoiceRun } from './invoice-run';
import { InvoicesController } from './invoices.controller';
import { InvoicesRepository } from './invoices.repository';
import { InvoicesService } from './invoices.service';
import { PricingModule } from './pricing.module';

/** Charges and invoices. Prices are in `PricingModule`, which shipments can import. */
@Module({
  imports: [CustomersModule, PricingModule, ShipmentsModule],
  controllers: [ChargesController, InvoicesController],
  providers: [
    BillingConsumer,
    ChargesRepository,
    ChargesService,
    InvoiceRun,
    InvoicesRepository,
    InvoicesService,
  ],
})
export class BillingModule {}
