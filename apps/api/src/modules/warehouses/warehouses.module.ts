import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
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
  controllers: [WarehousesController, SkusController, StockController, ReceiptsController],
  providers: [WarehousesService, SkusService, StockService, ReceiptsService],
  exports: [WarehousesService, SkusService, StockService],
})
export class WarehousesModule {}
