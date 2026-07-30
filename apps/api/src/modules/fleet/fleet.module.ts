import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { WarehousesModule } from '../warehouses/warehouses.module';
import { DriverController } from './driver.controller';
import { DriverRoutesService } from './driver-routes.service';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';
import { ProofsController } from './proofs.controller';
import { ProofsService } from './proofs.service';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';
import { DiskFileStorage } from './storage/disk-file-storage';
import { FileStorage } from './storage/file-storage';
import { VehiclesController } from './vehicles.controller';
import { VehiclesService } from './vehicles.service';

@Module({
  imports: [IdentityModule, ShipmentsModule, WarehousesModule],
  controllers: [
    VehiclesController,
    DriversController,
    RoutesController,
    DriverController,
    ProofsController,
  ],
  providers: [
    VehiclesService,
    DriversService,
    RoutesService,
    DriverRoutesService,
    ProofsService,
    { provide: FileStorage, useClass: DiskFileStorage },
  ],
})
export class FleetModule {}
