import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  AccountAdjustmentSchema,
  AccountPaymentSchema,
  AccountQuerySchema,
  CreateCustomerGroupSchema,
  CreateCustomerSchema,
  CustomerDuplicatesQuerySchema,
  CustomerQuerySchema,
  CustomerSearchQuerySchema,
  MergeCustomerSchema,
  UpdateCustomerGroupSchema,
  UpdateCustomerSchema,
  type AccountAdjustment,
  type AccountPayment,
  type AccountQuery,
  type CreateCustomer,
  type CreateCustomerGroup,
  type CustomerDuplicatesQuery,
  type CustomerQuery,
  type MergeCustomer,
  type UpdateCustomer,
  type UpdateCustomerGroup,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccountService } from './account.service';
import { CustomersService } from './customers.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Clientes y cuenta corriente (02 §6, Etapa 5). */
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly account: AccountService,
  ) {}

  @Get()
  @RequirePermission('customers.view')
  list(@query(CustomerQuerySchema) q: CustomerQuery) {
    return this.customers.list(q);
  }

  @Get('search')
  @RequirePermission('customers.view')
  async search(@query(CustomerSearchQuerySchema) q: { q: string }) {
    return { items: await this.customers.search(q.q) };
  }

  @Get('duplicates')
  @RequirePermission('customers.view')
  async duplicates(@query(CustomerDuplicatesQuerySchema) q: CustomerDuplicatesQuery) {
    return { items: await this.customers.duplicates(q) };
  }

  @Get('groups')
  @RequirePermission('customers.view')
  async groups() {
    return { items: await this.customers.groups() };
  }

  @Post('groups')
  @RequirePermission('customers.manage')
  createGroup(@body(CreateCustomerGroupSchema) input: CreateCustomerGroup) {
    return this.customers.createGroup(input);
  }

  @Patch('groups/:id')
  @RequirePermission('customers.manage')
  updateGroup(
    @Param('id', Id) id: string,
    @body(UpdateCustomerGroupSchema) input: UpdateCustomerGroup,
  ) {
    return this.customers.updateGroup(id, input);
  }

  @Post()
  @RequirePermission('customers.manage')
  create(@body(CreateCustomerSchema) input: CreateCustomer) {
    return this.customers.create(input);
  }

  @Get(':id')
  @RequirePermission('customers.view')
  detail(@Param('id', Id) id: string) {
    return this.customers.detail(id);
  }

  /** Datos (`customers.manage`) o condiciones (`customers.credit.manage`): lo valida el servicio. */
  @Patch(':id')
  @RequirePermission('customers.view')
  update(@Param('id', Id) id: string, @body(UpdateCustomerSchema) input: UpdateCustomer) {
    return this.customers.update(id, input);
  }

  @Post(':id/merge')
  @RequirePermission('customers.merge')
  merge(@Param('id', Id) id: string, @body(MergeCustomerSchema) input: MergeCustomer) {
    return this.customers.merge(id, input);
  }

  @Get(':id/account')
  @RequirePermission('customers.view')
  statement(@Param('id', Id) id: string, @query(AccountQuerySchema) q: AccountQuery) {
    return this.account.statement(id, q);
  }

  /** Cobro de cuenta corriente: el efectivo exige `cash.operate` en un turno abierto. */
  @Post(':id/account/payments')
  @RequirePermission('customers.view')
  collect(@Param('id', Id) id: string, @body(AccountPaymentSchema) input: AccountPayment) {
    return this.account.collect(id, input);
  }

  @Post(':id/account/adjustments')
  @RequirePermission('customers.credit.exception')
  adjust(@Param('id', Id) id: string, @body(AccountAdjustmentSchema) input: AccountAdjustment) {
    return this.account.adjust(id, input);
  }
}
