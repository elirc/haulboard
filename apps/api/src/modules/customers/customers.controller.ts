import {
  createCustomerSchema,
  listCustomersQuerySchema,
  pageQuerySchema,
  saveAddressSchema,
  suspendCustomerSchema,
  type CreateCustomerInput,
  type CustomerView,
  type ListCustomersQuery,
  type Page,
  type PageQuery,
  type SaveAddressInput,
  type SavedAddress,
  type SuspendCustomerInput,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { AddressesService } from './addresses.service';
import { CustomersService } from './customers.service';

const customerParam = new IdPipe('Customer');
const addressParam = new IdPipe('Address');

@Controller('api/customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly addresses: AddressesService,
  ) {}

  @Roles('dispatcher', 'warehouse', 'billing')
  @Get()
  list(
    @Query(new ZodPipe(listCustomersQuerySchema)) query: ListCustomersQuery,
  ): Promise<Page<CustomerView>> {
    return this.customers.list(query);
  }

  @Roles('admin')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createCustomerSchema)) input: CreateCustomerInput,
  ): Promise<CustomerView> {
    return this.customers.create(auth, input);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', customerParam) id: string): Promise<CustomerView> {
    return this.customers.get(auth, id);
  }

  @Roles('admin')
  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
    @Body(new ZodPipe(suspendCustomerSchema)) { reason }: SuspendCustomerInput,
  ): Promise<CustomerView> {
    return this.customers.suspend(auth, id, reason);
  }

  @Roles('admin')
  @Post(':id/reactivate')
  @HttpCode(200)
  reactivate(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
  ): Promise<CustomerView> {
    return this.customers.reactivate(auth, id);
  }

  @Roles('customer', 'dispatcher')
  @Get(':id/addresses')
  listAddresses(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
    @Query(new ZodPipe(pageQuerySchema)) query: PageQuery,
  ): Promise<Page<SavedAddress>> {
    return this.addresses.list(auth, id, query);
  }

  @Roles('customer')
  @Post(':id/addresses')
  createAddress(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
    @Body(new ZodPipe(saveAddressSchema)) input: SaveAddressInput,
  ): Promise<SavedAddress> {
    return this.addresses.create(auth, id, input);
  }

  @Roles('customer')
  @Put(':id/addresses/:addressId')
  replaceAddress(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
    @Param('addressId', addressParam) addressId: string,
    @Body(new ZodPipe(saveAddressSchema)) input: SaveAddressInput,
  ): Promise<SavedAddress> {
    return this.addresses.replace(auth, id, addressId, input);
  }

  @Roles('customer')
  @Post(':id/addresses/:addressId/archive')
  @HttpCode(204)
  archiveAddress(
    @Auth() auth: AuthContext,
    @Param('id', customerParam) id: string,
    @Param('addressId', addressParam) addressId: string,
  ): Promise<void> {
    return this.addresses.archive(auth, id, addressId);
  }
}
