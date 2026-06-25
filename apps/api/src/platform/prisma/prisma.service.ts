import { createPrismaClient, type Prisma, type PrismaClient } from '@haulboard/db';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';

/** A client inside `$transaction`, or the plain client. Services accept either. */
export type Tx = Prisma.TransactionClient;

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = createPrismaClient({ databaseUrl: config.DATABASE_URL });
  }

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.client.$transaction(work, { timeout: 15_000 });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
