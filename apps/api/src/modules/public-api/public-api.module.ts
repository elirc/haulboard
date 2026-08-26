import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { IdempotencyService } from './idempotency.service';
import { ShipmentsV1Controller } from './v1/shipments-v1.controller';

@Module({
  imports: [IdentityModule, ShipmentsModule],
  controllers: [ApiKeysController, ShipmentsV1Controller],
  providers: [ApiKeysService, IdempotencyService],
})
export class PublicApiModule {}
