import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { InboundWebhooksController } from './inbound/inbound-webhooks.controller';
import { InboundWebhooksService } from './inbound/inbound-webhooks.service';
import { ReceiptCleanup } from './inbound/receipt-cleanup';
import { PublicTrackingController } from './links/public-tracking.controller';
import { TrackingLinksController } from './links/tracking-links.controller';
import { TrackingLinksService } from './links/tracking-links.service';
import { TrackingService } from './tracking.service';

@Module({
  imports: [ShipmentsModule],
  controllers: [InboundWebhooksController, TrackingLinksController, PublicTrackingController],
  providers: [TrackingService, InboundWebhooksService, ReceiptCleanup, TrackingLinksService],
  exports: [TrackingService],
})
export class TrackingModule {}
