import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CancelSaleSchema,
  CheckoutSchema,
  CreateSaleReturnSchema,
  DeliverSaleSchema,
  QuoteSaleSchema,
  SalePaymentSchema,
  SaleQuerySchema,
  SaleReturnQuerySchema,
  SaveSaleSchema,
  UpdateSaleSchema,
  UpdateSalesSettingsSchema,
  type CancelSale,
  type Checkout,
  type CreateSaleReturn,
  type DeliverSale,
  type QuoteSale,
  type SalePayment,
  type SaleQuery,
  type SaleReturnQuery,
  type SaveSale,
  type UpdateSale,
  type UpdateSalesSettings,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { StockService } from '../inventory/stock.service';
import { SaleReturnsService } from './returns.service';
import { SalesService } from './sales.service';

const Id = new ZodPipe(z.string().uuid());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Ventas, pedidos, POS, entregas y devoluciones (02 §5, Etapa 5). */
@Controller('sales')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly returns: SaleReturnsService,
    private readonly stock: StockService,
  ) {}

  /** Depósitos donde el miembro puede vender, sin exigir permisos de inventario. */
  @Get('warehouses')
  @RequirePermission('sales.create')
  warehouses() {
    return this.stock.warehouses('sales.create');
  }

  @Get('settings')
  @RequirePermission('sales.view')
  settings() {
    return this.sales.settings();
  }

  @Patch('settings')
  @RequirePermission('settings.organization.manage')
  updateSettings(@body(UpdateSalesSettingsSchema) input: UpdateSalesSettings) {
    return this.sales.updateSettings(input);
  }

  @Post('quote')
  @RequirePermission('sales.create')
  quote(@body(QuoteSaleSchema) input: QuoteSale) {
    return this.sales.quote(input);
  }

  @Post('checkout')
  @RequirePermission('sales.create')
  checkout(@body(CheckoutSchema) input: Checkout) {
    return this.sales.checkout(input);
  }

  @Get('returns')
  @RequirePermission('sales.view')
  returnList(@query(SaleReturnQuerySchema) q: SaleReturnQuery) {
    return this.returns.list(q);
  }

  @Get('returns/:id')
  @RequirePermission('sales.view')
  returnDetail(@Param('id', Id) id: string) {
    return this.returns.detail(id);
  }

  @Get()
  @RequirePermission('sales.view')
  list(@query(SaleQuerySchema) q: SaleQuery) {
    return this.sales.list(q);
  }

  /** Pedido o carrito suspendido (borrador). */
  @Post()
  @RequirePermission('sales.create')
  save(@body(SaveSaleSchema) input: SaveSale) {
    return this.sales.save(input);
  }

  @Get(':id')
  @RequirePermission('sales.view')
  detail(@Param('id', Id) id: string) {
    return this.sales.detail(id);
  }

  @Patch(':id')
  @RequirePermission('sales.create')
  update(@Param('id', Id) id: string, @body(UpdateSaleSchema) input: UpdateSale) {
    return this.sales.update(id, input);
  }

  @Post(':id/payments')
  @RequirePermission('sales.create')
  pay(@Param('id', Id) id: string, @body(SalePaymentSchema) input: SalePayment) {
    return this.sales.pay(id, input);
  }

  @Post(':id/deliveries')
  @RequirePermission('sales.create')
  deliver(@Param('id', Id) id: string, @body(DeliverSaleSchema) input: DeliverSale) {
    return this.sales.deliver(id, input);
  }

  /** Un borrador lo descarta quien puede crear; una venta confirmada exige `sales.cancel`. */
  @Post(':id/cancel')
  @RequirePermission('sales.view')
  cancel(@Param('id', Id) id: string, @body(CancelSaleSchema) input: CancelSale) {
    return this.sales.cancel(id, input);
  }

  @Post(':id/returns')
  @RequirePermission('sales.return')
  createReturn(@Param('id', Id) id: string, @body(CreateSaleReturnSchema) input: CreateSaleReturn) {
    return this.returns.create(id, input);
  }
}
