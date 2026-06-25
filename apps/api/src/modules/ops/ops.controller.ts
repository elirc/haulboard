import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public, Roles } from '../../platform/auth/decorators';
import { JobQueue, type QueueCounts } from '../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../platform/jobs/processor-registry';
import { PrismaService } from '../../platform/prisma/prisma.service';

const CHECK_TIMEOUT_MS = 2000;

@Controller()
export class OpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly processors: ProcessorRegistry,
  ) {}

  /** The process runs. It says nothing about the database or Redis. */
  @Public()
  @Get('health/live')
  live() {
    return { status: 'ok' };
  }

  /** The process can do its work. */
  @Public()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const [database, redis] = await Promise.all([
      isUp(() => this.prisma.client.$queryRaw`SELECT 1`),
      isUp(() => this.jobs.counts('outbox-relay')),
    ]);
    const ok = database && redis;
    res.status(ok ? 200 : 503);
    return { status: ok ? 'ok' : 'unavailable', checks: { database, redis } };
  }

  @Roles('admin')
  @Get('internal/queues')
  async queues(): Promise<{ items: ({ name: string } & QueueCounts)[] }> {
    const items = await Promise.all(
      this.processors.queues().map(async (name) => ({ name, ...(await this.jobs.counts(name)) })),
    );
    return { items };
  }
}

async function isUp(check: () => PromiseLike<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
