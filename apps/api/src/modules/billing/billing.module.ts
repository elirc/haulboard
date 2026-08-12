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
import { MockPaymentProvider } from './mock-payment-provider';
import { PaymentProvider } from './payment-provider';
import { PaymentRun } from './payment-run';
import { PaymentsController } from './payments.controller';
import { PaymentsRepository } from './payments.repository';
import { PaymentsService } from './payments.service';
import { PricingModule } from './pricing.module';

/** Charges, invoices and payments. Prices are in `PricingModule`, which shipments can import. */
@Module({
  imports: [CustomersModule, PricingModule, ShipmentsModule],
  controllers: [ChargesController, InvoicesController, PaymentsController],
  providers: [
    BillingConsumer,
    ChargesRepository,
    ChargesService,
    InvoiceRun,
    InvoicesRepository,
    InvoicesService,
    PaymentRun,
    PaymentsRepository,
    PaymentsService,
    { provide: PaymentProvider, useClass: MockPaymentProvider },
  ],
})
export class BillingModule {}
