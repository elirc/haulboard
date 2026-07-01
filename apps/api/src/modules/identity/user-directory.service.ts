import type { Role } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { Tx } from '../../platform/prisma/prisma.service';

/** Customer users are always asked for by account, so nobody reaches all of them by accident. */
export type UserGroup =
  { role: 'customer'; customerId: string } | { role: Exclude<Role, 'customer'> };

/** What other modules may ask about users, so that they do not read our tables. */
@Injectable()
export class UserDirectoryService {
  /** Ids of the users in the group who can still sign in. */
  async activeUserIds(tx: Tx, group: UserGroup): Promise<string[]> {
    const users = await tx.user.findMany({
      where: { ...group, disabledAt: null },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }
}
