import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../../shipments/shipments.module';
import { CarriersModule } from '../carriers.module';
import { LabelWorker } from './label-worker';
import { LabelsConsumer } from './labels.consumer';
import { LabelsController } from './labels.controller';
import { LabelsService } from './labels.service';

/** Apart from `CarriersModule`, because labels need shipments and shipments need rates. */
@Module({
  imports: [CarriersModule, ShipmentsModule],
  controllers: [LabelsController],
  providers: [LabelsConsumer, LabelWorker, LabelsService],
})
export class LabelsModule {}
