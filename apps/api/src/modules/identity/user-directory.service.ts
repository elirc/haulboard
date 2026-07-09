import type { Role } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

/** Customer users are always asked for by account, so nobody reaches all of them by accident. */
export type UserGroup =
  { role: 'customer'; customerId: string } | { role: Exclude<Role, 'customer'> };

/** What other modules may ask about users, so that they do not read our tables. */
@Injectable()
export class UserDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Ids of the users in the group who can still sign in. */
  async activeUserIds(tx: Tx, group: UserGroup): Promise<string[]> {
    const users = await tx.user.findMany({
      where: { ...group, disabledAt: null },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  /** Names and accounts by user id, also of disabled users. For modules that only stored an id. */
  async findNames(
    ids: string[],
  ): Promise<Map<string, { name: string; customerId: string | null }>> {
    const users = await this.prisma.client.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, customerId: true },
    });
    return new Map(users.map(({ id, ...user }) => [id, user]));
  }
}
