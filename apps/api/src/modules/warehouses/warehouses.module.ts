import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { DispatchService } from './dispatch.service';
import { MovementsController } from './movements.controller';
import { MovementsService } from './movements.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PackingController } from './packing.controller';
import { PackingService } from './packing.service';
import { PickingController } from './picking.controller';
import { PickingService } from './picking.service';
import { PutawayController } from './putaway.controller';
import { PutawayService } from './putaway.service';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';
import { SkusController } from './skus.controller';
import { SkusService } from './skus.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';
import { WarehousesController } from './warehouses.controller';
import { WarehousesService } from './warehouses.service';

@Module({
  imports: [CustomersModule, ShipmentsModule],
  controllers: [
    WarehousesController,
    SkusController,
    StockController,
    MovementsController,
    ReceiptsController,
    PutawayController,
    OrdersController,
    PickingController,
    PackingController,
  ],
  providers: [
    WarehousesService,
    SkusService,
    StockService,
    MovementsService,
    ReceiptsService,
    PutawayService,
    OrdersService,
    PickingService,
    PackingService,
    DispatchService,
  ],
  exports: [WarehousesService, SkusService, StockService],
})
export class WarehousesModule {}
