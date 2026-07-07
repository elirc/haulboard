import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { CustomersModule } from './modules/customers/customers.module';
import { BillingModule } from './modules/billing/billing.module';
import { IdentityModule } from './modules/identity/identity.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OpsModule } from './modules/ops/ops.module';
import { ShipmentsModule } from './modules/shipments/shipments.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { PlatformModule } from './platform/platform.module';

/** Loaded by both processes. The worker starts the processors, the API does not. */
@Module({
  imports: [
    ConfigModule,
    PlatformModule,
    CustomersModule,
    IdentityModule,
    NotificationsModule,
    ShipmentsModule,
    WarehousesModule,
    BillingModule,
    OpsModule,
  ],
})
export class AppModule {}
