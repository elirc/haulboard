import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from './audit/audit.service';
import { BullJobQueue } from './jobs/bull-job-queue';
import { JobQueue } from './jobs/job-queue';
import { MemoryJobQueue } from './jobs/memory-job-queue';
import { ProcessorRegistry } from './jobs/processor-registry';
import { EventConsumers } from './outbox/event-consumers';
import { OutboxRelay } from './outbox/outbox-relay';
import { OutboxService } from './outbox/outbox.service';
import { PrismaService } from './prisma/prisma.service';

@Global()
@Module({
  providers: [
    PrismaService,
    {
      provide: JobQueue,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        config.JOB_DRIVER === 'memory' ? new MemoryJobQueue() : new BullJobQueue(config.REDIS_URL),
    },
    ProcessorRegistry,
    EventConsumers,
    OutboxService,
    OutboxRelay,
    AuditService,
  ],
  exports: [
    PrismaService,
    JobQueue,
    ProcessorRegistry,
    EventConsumers,
    OutboxService,
    AuditService,
  ],
})
export class PlatformModule implements OnApplicationShutdown {
  constructor(private readonly jobs: JobQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.jobs.close();
  }
}
