import { createPrismaClient, type Prisma, type PrismaClient } from '@haulboard/db';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';

/** A client inside `$transaction`, or the plain client. Services accept either. */
export type Tx = Prisma.TransactionClient;

/** `PlatformModule` disconnects it last, after requests and jobs have finished. */
@Injectable()
export class PrismaService {
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = createPrismaClient({
      databaseUrl: config.DATABASE_URL,
      max: config.DATABASE_POOL_MAX,
    });
  }

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.client.$transaction(work, { timeout: 15_000, maxWait: 10_000 });
  }
}
