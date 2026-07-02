import type { CustomerRef } from '@haulboard/contracts';
import type { Customer } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { ConflictError, InvalidInputError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Names for ids that another module already holds. It does not check who is asking:
   * only pass ids from rows that the caller may see.
   */
  async refs(ids: readonly string[]): Promise<Map<string, CustomerRef>> {
    const customers = await this.prisma.client.customer.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, code: true, name: true },
    });
    return new Map(customers.map((customer) => [customer.id, customer]));
  }

  /** The account for new business. Refuses one that is unknown, suspended or closed. */
  async requireActive(id: string, tx?: Tx): Promise<Customer> {
    const customer = await (tx ?? this.prisma.client).customer.findUnique({ where: { id } });
    if (!customer) throw new InvalidInputError('This customer account does not exist');
    if (customer.status !== 'active') {
      throw new ConflictError(`This customer account is ${customer.status}`, 'customer_not_active');
    }
    return customer;
  }
}
