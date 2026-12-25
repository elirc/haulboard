import type {
  AssignExceptionInput,
  ExceptionDetail,
  ExceptionSummary,
  ListExceptionsQuery,
  Page,
  PersonRef,
} from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { scopeToTenant } from '../../../platform/auth/tenant';
import { ConflictError, InvalidInputError, NotFoundError } from '../../../platform/http/errors';
import { afterCursor, toPage } from '../../../platform/http/pagination';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { CustomersService } from '../../customers/customers.service';
import { UserDirectoryService } from '../../identity/user-directory.service';
import { ShipmentStatusService } from '../shipment-status.service';
import { detailFields, summaryFields, toDetail, toSummary } from './exception-views';

/** Who can take care of an exception. */
const WORKS_IN_DISPATCH = ['dispatcher', 'admin'] as const;

/**
 * What dispatchers do with an exception: take it, write down what they found out, and end it.
 * `ShipmentStatusService` opens and resolves them, because they follow the status.
 */
@Injectable()
export class ExceptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: ShipmentStatusService,
    private readonly customers: CustomersService,
    private readonly users: UserDirectoryService,
  ) {}

  async list(auth: AuthContext, query: ListExceptionsQuery): Promise<Page<ExceptionSummary>> {
    const { state, assignee, shipmentId, cursor, limit } = query;
    const isOpen = state === 'open';
    const order = isOpen ? 'asc' : 'desc';
    const rows = await this.prisma.client.shipmentException.findMany({
      where: scopeToTenant(auth, {
        shipmentId,
        resolvedAt: isOpen ? null : { not: null },
        assigneeId: assignee && (assignee === 'me' ? auth.actorId : null),
        ...afterCursor(cursor, order),
      }),
      orderBy: [{ createdAt: order }, { id: order }],
      take: limit + 1,
      select: summaryFields,
    });
    const { items, nextCursor } = toPage(rows, limit);
    const [customers, people] = await Promise.all([
      this.customers.refs(items.map((row) => row.customerId)),
      this.users.findNames(items.flatMap((row) => row.assigneeId ?? [])),
    ]);
    return {
      items: items.map((row) => toSummary(row, customers.get(row.customerId)!, people)),
      nextCursor,
    };
  }

  async get(auth: AuthContext, id: string): Promise<ExceptionDetail> {
    const row = await this.prisma.client.shipmentException.findFirst({
      where: scopeToTenant(auth, { id }),
      select: detailFields,
    });
    if (!row) throw new NotFoundError('Exception');
    const { assigneeId, resolvedById, notes } = row;
    const authors = notes.map(({ authorId }) => authorId);
    const [customers, people] = await Promise.all([
      this.customers.refs([row.customerId]),
      this.users.findNames([assigneeId, resolvedById, ...authors].flatMap((user) => user ?? [])),
    ]);
    return toDetail(row, customers.get(row.customerId)!, people);
  }

  /** Everybody who can take an exception, by name. */
  async assignees(): Promise<PersonRef[]> {
    const groups = await Promise.all(
      WORKS_IN_DISPATCH.map((role) => this.users.activeUsers(this.prisma.client, { role })),
    );
    return groups
      .flat()
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Asking for what is already so changes nothing, because people click twice. */
  async assign(
    auth: AuthContext,
    id: string,
    { assigneeId, previousId }: AssignExceptionInput,
  ): Promise<ExceptionDetail> {
    if (assigneeId) await this.requireDispatcher(assigneeId);
    // One statement, so two dispatchers who take it at the same moment cannot both get it.
    const { count } = await this.prisma.client.shipmentException.updateMany({
      where: scopeToTenant(auth, { id, resolvedAt: null, assigneeId: previousId }),
      data: { assigneeId },
    });
    const exception = await this.get(auth, id);
    const { assignee, resolvedAt } = exception;
    if (count > 0 || (!resolvedAt && (assignee?.id ?? null) === assigneeId)) return exception;
    if (resolvedAt) throw new ConflictError('This problem is already solved', 'exception_resolved');
    throw new ConflictError(
      assignee ? `${assignee.name} has it now` : 'Nobody has it any more',
      'assignee_changed',
      { assignee },
    );
  }

  /** Also after it is resolved: some answers come late. */
  async addNote(auth: AuthContext, id: string, text: string): Promise<ExceptionDetail> {
    await this.get(auth, id);
    await this.prisma.client.exceptionNote.create({
      data: { exceptionId: id, authorId: auth.actorId, text },
    });
    return this.get(auth, id);
  }

  async resume(auth: AuthContext, id: string): Promise<ExceptionDetail> {
    await this.prisma.transaction(async (tx) => {
      const row = await tx.shipmentException.findFirst({
        where: scopeToTenant(auth, { id }),
        select: { shipmentId: true },
      });
      if (!row) throw new NotFoundError('Exception');
      await this.status.resume(tx, auth, { shipmentId: row.shipmentId, exceptionId: id });
    });
    return this.get(auth, id);
  }

  private async requireDispatcher(id: string): Promise<void> {
    for (const role of WORKS_IN_DISPATCH) {
      if ((await this.users.withRole(role, [id])).has(id)) return;
    }
    throw new InvalidInputError('Some fields are not valid', [
      { path: 'assigneeId', message: 'Choose somebody who works in dispatch' },
    ]);
  }
}
