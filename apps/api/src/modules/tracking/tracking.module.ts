import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { InboundWebhooksController } from './inbound/inbound-webhooks.controller';
import { InboundWebhooksService } from './inbound/inbound-webhooks.service';
import { ReceiptCleanup } from './inbound/receipt-cleanup';
import { PublicTrackingController } from './links/public-tracking.controller';
import { TrackingLinksController } from './links/tracking-links.controller';
import { TrackingLinksService } from './links/tracking-links.service';
import { CarrierPolling } from './polling/carrier-polling';
import { PollCleanup } from './polling/poll-cleanup';
import { TidewaterEventsService } from './polling/tidewater-events.service';
import { TimelineController } from './timeline/timeline.controller';
import { TimelineService } from './timeline/timeline.service';
import { TrackingService } from './tracking.service';

@Module({
  imports: [CarriersModule, ShipmentsModule],
  controllers: [
    InboundWebhooksController,
    TrackingLinksController,
    PublicTrackingController,
    TimelineController,
  ],
  providers: [
    TrackingService,
    InboundWebhooksService,
    ReceiptCleanup,
    TrackingLinksService,
    TidewaterEventsService,
    CarrierPolling,
    PollCleanup,
    TimelineService,
  ],
  exports: [TrackingService],
})
export class TrackingModule {}
