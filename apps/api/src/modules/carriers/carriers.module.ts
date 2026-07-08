import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import type { CarrierAdapter } from './carrier-adapter';
import { CarrierCallLog } from './carrier-call-log';
import { CARRIER_ADAPTERS, CarriersService } from './carriers.service';
import { PronghornAdapter } from './pronghorn/pronghorn.adapter';

@Module({
  providers: [
    CarrierCallLog,
    {
      provide: CARRIER_ADAPTERS,
      inject: [APP_CONFIG, CarrierCallLog],
      useFactory: (config: AppConfig, log: CarrierCallLog): CarrierAdapter[] => [
        new PronghornAdapter(
          { baseUrl: config.PRONGHORN_URL, apiKey: config.PRONGHORN_API_KEY },
          log,
        ),
      ],
    },
    CarriersService,
  ],
  exports: [CarriersService],
})
export class CarriersModule {}
