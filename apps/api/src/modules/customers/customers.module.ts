import { Module } from '@nestjs/common';
import { AddressesService } from './addresses.service';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({
  controllers: [CustomersController],
  providers: [CustomersService, AddressesService],
  exports: [CustomersService],
})
export class CustomersModule {}
