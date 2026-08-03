import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { AuditModule } from './modules/audit/audit.module';
import { BillingModule } from './modules/billing/billing.module';
import { CarriersModule } from './modules/carriers/carriers.module';
import { LabelsModule } from './modules/carriers/labels/labels.module';
import { CustomersModule } from './modules/customers/customers.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { IdentityModule } from './modules/identity/identity.module';
import { MessagesModule } from './modules/messages/messages.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OpsModule } from './modules/ops/ops.module';
import { PublicApiModule } from './modules/public-api/public-api.module';
import { ShipmentsModule } from './modules/shipments/shipments.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PlatformModule } from './platform/platform.module';

/** Loaded by both processes. The worker starts the processors, the API does not. */
@Module({
  imports: [
    ConfigModule,
    PlatformModule,
    AuditModule,
    BillingModule,
    CarriersModule,
    CustomersModule,
    FleetModule,
    IdentityModule,
    LabelsModule,
    MessagesModule,
    NotificationsModule,
    OpsModule,
    PublicApiModule,
    ShipmentsModule,
    TrackingModule,
    WarehousesModule,
    WebhooksModule,
  ],
})
export class AppModule {}
