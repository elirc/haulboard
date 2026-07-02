import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { ShipmentStatusService } from './shipment-status.service';
import { ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

@Module({
  imports: [CustomersModule],
  controllers: [ShipmentsController],
  providers: [ShipmentsService, ShipmentStatusService],
  exports: [ShipmentsService, ShipmentStatusService],
})
export class ShipmentsModule {}
