import { Module } from '@nestjs/common';
import { PricingModule } from '../billing/pricing.module';
import { CarriersModule } from '../carriers/carriers.module';
import { CustomersModule } from '../customers/customers.module';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';
import { ShipmentStatusService } from './shipment-status.service';
import { ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

@Module({
  imports: [CarriersModule, CustomersModule, PricingModule],
  controllers: [QuotesController, ShipmentsController],
  providers: [QuotesService, ShipmentsService, ShipmentStatusService],
  exports: [ShipmentsService, ShipmentStatusService],
})
export class ShipmentsModule {}
