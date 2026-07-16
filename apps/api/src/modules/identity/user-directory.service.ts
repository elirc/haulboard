import type { Role } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

/** Customer users are always asked for by account, so nobody reaches all of them by accident. */
export type UserGroup =
  { role: 'customer'; customerId: string } | { role: Exclude<Role, 'customer'> };

export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
}

/** What other modules may ask about users, so that they do not read our tables. */
@Injectable()
export class UserDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** The users in the group who are not disabled. */
  async activeUsers(tx: Tx, group: UserGroup): Promise<DirectoryUser[]> {
    return tx.user.findMany({
      where: { ...group, disabledAt: null },
      select: { id: true, name: true, email: true },
    });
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

  /** Which of these users can still sign in and have this role. */
  async withRole(
    role: Role,
    ids: readonly string[],
    db: Tx = this.prisma.client,
  ): Promise<Set<string>> {
    const users = await db.user.findMany({
      where: { id: { in: [...ids] }, role, disabledAt: null },
      select: { id: true },
    });
    return new Set(users.map(({ id }) => id));
  }
}
