import type { CreateDriverInput, Page, PageQuery } from '@haulboard/contracts';
import type { Driver } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { ConflictError, InvalidInputError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';
import { isUniqueViolation } from '../warehouses/db-errors';

/** The name and the role belong to the user. Both can change without us. */
export type DriverWithUser = Driver & { name: string; active: boolean };

@Injectable()
export class DriversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserDirectoryService,
  ) {}

  async create({ userId, phone }: CreateDriverInput): Promise<DriverWithUser> {
    const users = await this.users.withRole('driver', [userId]);
    if (!users.has(userId)) {
      throw new InvalidInputError('Choose a user who has the role driver and can sign in', [
        { path: 'userId', message: 'Not an active user with the role driver' },
      ]);
    }
    try {
      const driver = await this.prisma.client.driver.create({ data: { userId, phone } });
      return (await this.withUsers([driver]))[0]!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError('This user is a driver already', 'driver_exists');
      }
      throw error;
    }
  }

  async list({ cursor, limit }: PageQuery): Promise<Page<DriverWithUser>> {
    const rows = await this.prisma.client.driver.findMany({
      where: afterCursor(cursor),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: await this.withUsers(items), nextCursor };
  }

  /** Before a driver gets a route, and again before the route starts. */
  async requireActive(id: string, tx: Tx): Promise<Driver> {
    const driver = await tx.driver.findUnique({ where: { id } });
    if (!driver) throw new InvalidInputError('This driver does not exist');
    const active = await this.users.withRole('driver', [driver.userId], tx);
    if (!active.has(driver.userId)) {
      throw new ConflictError(
        'This driver can no longer sign in. Choose another one',
        'driver_not_active',
      );
    }
    return driver;
  }

  private async withUsers(drivers: Driver[]): Promise<DriverWithUser[]> {
    const ids = drivers.map(({ userId }) => userId);
    const [names, active] = await Promise.all([
      this.users.findNames(ids),
      this.users.withRole('driver', ids),
    ]);
    return drivers.map((driver) => ({
      ...driver,
      name: names.get(driver.userId)!.name,
      active: active.has(driver.userId),
    }));
  }
}
