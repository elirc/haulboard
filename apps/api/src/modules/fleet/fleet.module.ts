import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { WarehousesModule } from '../warehouses/warehouses.module';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';
import { VehiclesController } from './vehicles.controller';
import { VehiclesService } from './vehicles.service';

@Module({
  imports: [IdentityModule, ShipmentsModule, WarehousesModule],
  controllers: [VehiclesController, DriversController, RoutesController],
  providers: [VehiclesService, DriversService, RoutesService],
})
export class FleetModule {}
