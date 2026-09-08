import { PrismaPg } from '@prisma/adapter-pg';
import { databaseUrl } from './database-url';
import { PrismaClient } from './generated/client';

export * from './generated/client';
export { hashPassword, verifyPassword } from './password';

export interface CreateClientOptions {
  databaseUrl?: string;
  /** Connections in the pool. */
  max?: number;
}

export function createPrismaClient(options: CreateClientOptions = {}): PrismaClient {
  const connectionString = options.databaseUrl ?? databaseUrl();
  const adapter = new PrismaPg({ connectionString, max: options.max ?? 10 });
  return new PrismaClient({ adapter });
}
