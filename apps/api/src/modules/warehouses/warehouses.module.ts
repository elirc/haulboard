import { Module } from '@nestjs/common';
import { SkusController } from './skus.controller';
import { SkusService } from './skus.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';
import { WarehousesController } from './warehouses.controller';
import { WarehousesService } from './warehouses.service';

@Module({
  controllers: [WarehousesController, SkusController, StockController],
  providers: [WarehousesService, SkusService, StockService],
  exports: [WarehousesService, SkusService, StockService],
})
export class WarehousesModule {}
