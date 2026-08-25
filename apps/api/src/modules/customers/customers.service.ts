import type {
  CreateCustomerInput,
  CustomerRef,
  CustomerView,
  ListCustomersQuery,
  Page,
} from '@haulboard/contracts';
import { Prisma, type Customer } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { seesAllAccounts, type AuthContext, type Caller } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { containsText } from '../../platform/prisma/search';

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** For staff. The endpoint keeps customers out. */
  async list(query: ListCustomersQuery): Promise<Page<CustomerView>> {
    const filter: Prisma.CustomerWhereInput = {
      status: query.status,
      ...afterCursor(query.cursor),
    };
    if (query.q) {
      const text = containsText(query.q);
      filter.OR = [{ code: text }, { name: text }];
    }
    const rows = await this.prisma.client.customer.findMany({
      where: filter,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const { items, nextCursor } = toPage(rows, query.limit);
    return { items: items.map(toView), nextCursor };
  }

  async get(caller: Caller, id: string): Promise<CustomerView> {
    assertOwnAccount(caller, id);
    const customer = await this.prisma.client.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundError('Customer');
    return toView(customer);
  }

  async create(auth: AuthContext, input: CreateCustomerInput): Promise<CustomerView> {
    try {
      const customer = await this.prisma.transaction(async (tx) => {
        const created = await tx.customer.create({ data: input });
        await this.record(tx, auth, 'customer.created', created);
        return created;
      });
      return toView(customer);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError(`The code ${input.code} is already in use`, 'code_taken');
      }
      throw error;
    }
  }

  /** Stops new business, see `requireActive`. What is booked goes on, and people can sign in. */
  suspend(auth: AuthContext, id: string, reason: string): Promise<CustomerView> {
    return this.changeStatus(auth, id, { from: 'active', to: 'suspended', reason });
  }

  reactivate(auth: AuthContext, id: string): Promise<CustomerView> {
    return this.changeStatus(auth, id, { from: 'suspended', to: 'active' });
  }

  /**
   * Names for ids that another module already holds. It does not check who is asking:
   * only pass ids from rows that the caller may see.
   */
  async refs(
    ids: readonly string[],
    db: Tx = this.prisma.client,
  ): Promise<Map<string, CustomerRef>> {
    const customers = await db.customer.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, code: true, name: true },
    });
    return new Map(customers.map((customer) => [customer.id, customer]));
  }

  /**
   * The account for new business: creating a shipment, and booking one that was created
   * before. Refuses an account that is unknown, suspended or closed.
   */
  async requireActive(id: string, tx?: Tx): Promise<Customer> {
    const customer = await (tx ?? this.prisma.client).customer.findUnique({ where: { id } });
    if (!customer) throw new InvalidInputError('This customer account does not exist');
    if (customer.status !== 'active') {
      throw new ConflictError(`This customer account is ${customer.status}`, 'customer_not_active');
    }
    return customer;
  }

  private changeStatus(
    auth: AuthContext,
    id: string,
    change: { from: Customer['status']; to: Customer['status']; reason?: string },
  ): Promise<CustomerView> {
    return this.prisma.transaction(async (tx) => {
      // The old status is part of the condition, so two admins cannot both succeed.
      const { count } = await tx.customer.updateMany({
        where: { id, status: change.from },
        data: { status: change.to },
      });
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer) throw new NotFoundError('Customer');
      if (count === 0) {
        throw new ConflictError(`This customer account is ${customer.status}`, 'invalid_status');
      }
      const action = change.to === 'suspended' ? 'customer.suspended' : 'customer.reactivated';
      await this.record(tx, auth, action, customer, change.reason);
      return toView(customer);
    });
  }

  private record(tx: Tx, auth: AuthContext, action: string, customer: Customer, reason?: string) {
    const entity = { type: 'customer', id: customer.id };
    const details = reason ? { code: customer.code, reason } : { code: customer.code };
    return this.audit.record(auth, { action, entity, customerId: customer.id, details }, tx);
  }
}

/**
 * `scopeToTenant` compares `customer_id`. Here the account is the row itself, so another
 * account has to look like one that does not exist.
 */
export function assertOwnAccount(caller: Caller, customerId: string): void {
  if (seesAllAccounts(caller)) return;
  if ((caller as AuthContext).customerId !== customerId) throw new NotFoundError('Customer');
}

function toView(customer: Customer): CustomerView {
  return {
    id: customer.id,
    code: customer.code,
    name: customer.name,
    status: customer.status,
    currency: customer.currency,
    billingEmail: customer.billingEmail,
    paymentTermsDays: customer.paymentTermsDays,
    billingCycle: customer.billingCycle,
    createdAt: customer.createdAt.toISOString(),
  };
}
