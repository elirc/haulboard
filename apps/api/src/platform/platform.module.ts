import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from './audit/audit.service';
import { Housekeeping } from './housekeeping/housekeeping';
import { BullJobQueue } from './jobs/bull-job-queue';
import { JobQueue } from './jobs/job-queue';
import { MemoryJobQueue } from './jobs/memory-job-queue';
import { ProcessorRegistry } from './jobs/processor-registry';
import { EventConsumers } from './outbox/event-consumers';
import { OutboxCleanup } from './outbox/outbox-cleanup';
import { OutboxRelay } from './outbox/outbox-relay';
import { OutboxService } from './outbox/outbox.service';
import { PrismaService } from './prisma/prisma.service';
import { MemoryRateLimiter } from './rate-limit/memory-rate-limiter';
import { RateLimiter } from './rate-limit/rate-limiter';
import { RedisRateLimiter } from './rate-limit/redis-rate-limiter';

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
    {
      provide: RateLimiter,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        config.JOB_DRIVER === 'memory'
          ? new MemoryRateLimiter()
          : new RedisRateLimiter(config.REDIS_URL),
    },
    ProcessorRegistry,
    EventConsumers,
    OutboxService,
    OutboxRelay,
    OutboxCleanup,
    Housekeeping,
    AuditService,
  ],
  exports: [
    PrismaService,
    JobQueue,
    RateLimiter,
    ProcessorRegistry,
    EventConsumers,
    OutboxService,
    Housekeeping,
    AuditService,
  ],
})
export class PlatformModule implements OnApplicationShutdown {
  constructor(
    private readonly jobs: JobQueue,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    // Runs after HTTP has closed. Jobs still need the database until they are done.
    await this.jobs.close();
    await this.prisma.client.$disconnect();
  }
}
