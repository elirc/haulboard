import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { InboundWebhooksController } from './inbound/inbound-webhooks.controller';
import { InboundWebhooksService } from './inbound/inbound-webhooks.service';
import { TrackingService } from './tracking.service';

@Module({
  imports: [ShipmentsModule],
  controllers: [InboundWebhooksController],
  providers: [TrackingService, InboundWebhooksService],
  exports: [TrackingService],
})
export class TrackingModule {}
