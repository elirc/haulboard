import { Module } from '@nestjs/common';
import { PricingModule } from '../billing/pricing.module';
import { CarriersModule } from '../carriers/carriers.module';
import { CustomersModule } from '../customers/customers.module';
import { IdentityModule } from '../identity/identity.module';
import { EstimatesService } from './estimates/estimates.service';
import { RecountJob } from './estimates/recount.job';
import { ExceptionsController } from './exceptions/exceptions.controller';
import { ExceptionsService } from './exceptions/exceptions.service';
import { LegDirectoryService } from './leg-directory.service';
import { LegsService } from './legs.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';
import { ShipmentStatusService } from './shipment-status.service';
import { ShipmentsConsumer } from './shipments.consumer';
import { ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

@Module({
  imports: [CarriersModule, CustomersModule, IdentityModule, PricingModule],
  controllers: [QuotesController, ShipmentsController, ExceptionsController],
  providers: [
    QuotesService,
    ShipmentsService,
    ShipmentStatusService,
    LegDirectoryService,
    LegsService,
    ExceptionsService,
    ShipmentsConsumer,
    EstimatesService,
    RecountJob,
  ],
  exports: [ShipmentsService, ShipmentStatusService, LegDirectoryService, LegsService],
})
export class ShipmentsModule {}
