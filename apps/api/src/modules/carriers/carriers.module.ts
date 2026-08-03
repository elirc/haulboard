import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import type { CarrierAdapter } from './carrier-adapter';
import { CarrierCallLog } from './carrier-call-log';
import { CarrierCleanup } from './carrier-cleanup';
import { CARRIER_ADAPTERS, CarriersService } from './carriers.service';
import { KestrelAdapter } from './kestrel/kestrel.adapter';
import { PronghornAdapter } from './pronghorn/pronghorn.adapter';
import { TidewaterAdapter } from './tidewater/tidewater.adapter';

@Module({
  providers: [
    CarrierCallLog,
    CarrierCleanup,
    {
      provide: CARRIER_ADAPTERS,
      inject: [APP_CONFIG, CarrierCallLog],
      useFactory: (config: AppConfig, log: CarrierCallLog): CarrierAdapter[] => [
        new PronghornAdapter(
          { baseUrl: config.PRONGHORN_URL, apiKey: config.PRONGHORN_API_KEY },
          log,
        ),
        new TidewaterAdapter(
          {
            baseUrl: config.TIDEWATER_URL,
            user: config.TIDEWATER_USER,
            password: config.TIDEWATER_PASSWORD,
          },
          log,
        ),
        new KestrelAdapter(
          {
            baseUrl: config.KESTREL_URL,
            clientId: config.KESTREL_CLIENT_ID,
            clientSecret: config.KESTREL_CLIENT_SECRET,
          },
          log,
        ),
      ],
    },
    CarriersService,
  ],
  exports: [CarriersService],
})
export class CarriersModule {}
