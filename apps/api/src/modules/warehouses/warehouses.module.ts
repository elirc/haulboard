import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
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
  imports: [CustomersModule],
  controllers: [
    WarehousesController,
    SkusController,
    StockController,
    ReceiptsController,
    PutawayController,
    OrdersController,
    PickingController,
  ],
  providers: [
    WarehousesService,
    SkusService,
    StockService,
    ReceiptsService,
    PutawayService,
    OrdersService,
    PickingService,
  ],
  exports: [WarehousesService, SkusService, StockService],
})
export class WarehousesModule {}
