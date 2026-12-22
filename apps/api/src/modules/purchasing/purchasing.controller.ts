import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CloseOrderSchema,
  CreateInvoiceSchema,
  CreateOrderSchema,
  CreateReceiptSchema,
  CreateReturnSchema,
  CreateSupplierProductSchema,
  CreateSupplierSchema,
  DecideOrderSchema,
  InvoiceQuerySchema,
  OrderQuerySchema,
  ReceiptQuerySchema,
  ReturnQuerySchema,
  ReverseReceiptSchema,
  SettleReturnSchema,
  SupplierProductQuerySchema,
  SupplierQuerySchema,
  UninvoicedQuerySchema,
  UpdateOrderSchema,
  UpdatePurchasingSettingsSchema,
  UpdateSupplierProductSchema,
  UpdateSupplierSchema,
  VersionOnlySchema,
  VoidInvoiceSchema,
  type CloseOrder,
  type CreateInvoice,
  type CreateOrder,
  type CreateReceipt,
  type CreateReturn,
  type CreateSupplier,
  type CreateSupplierProduct,
  type DecideOrder,
  type InvoiceQuery,
  type OrderQuery,
  type ReceiptQuery,
  type ReturnQuery,
  type ReverseReceipt,
  type SettleReturn,
  type SupplierProductQuery,
  type SupplierQuery,
  type UpdateOrder,
  type UpdatePurchasingSettings,
  type UpdateSupplier,
  type UpdateSupplierProduct,
  type VersionOnly,
  type VoidInvoice,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { StockService } from '../inventory/stock.service';
import { InvoicesService } from './invoices.service';
import { OrdersService } from './orders.service';
import { ReceiptsService } from './receipts.service';
import { ReturnsService } from './returns.service';
import { SuppliersService } from './suppliers.service';

const Id = new ZodPipe(z.string().uuid());
const SearchQuery = new ZodPipe(z.object({ q: z.string().trim().max(100).default('') }).strict());
const body = <T extends z.ZodTypeAny>(schema: T) => Body(new ZodPipe(schema));
const query = <T extends z.ZodTypeAny>(schema: T) => Query(new ZodPipe(schema));

/** Compras y proveedores (02 §4, Etapa 4). Sucursal y alcance se validan en cada servicio. */
@Controller('purchasing')
export class PurchasingController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly orders: OrdersService,
    private readonly receipts: ReceiptsService,
    private readonly invoices: InvoicesService,
    private readonly returns: ReturnsService,
    private readonly stock: StockService,
  ) {}

  /** Depósitos donde se puede recibir o devolver, sin exigir permisos de inventario. */
  @Get('warehouses')
  @RequirePermission('purchasing.view')
  warehouses() {
    return this.stock.warehouses('purchasing.view');
  }

  // ── Proveedores ────────────────────────────────────────────
  @Get('suppliers')
  @RequirePermission('purchasing.view')
  supplierList(@query(SupplierQuerySchema) q: SupplierQuery) {
    return this.suppliers.list(q);
  }

  @Get('suppliers/search')
  @RequirePermission('purchasing.view')
  supplierSearch(@Query(SearchQuery) q: { q: string }) {
    return this.suppliers.search(q.q);
  }

  @Post('suppliers')
  @RequirePermission('suppliers.manage')
  createSupplier(@body(CreateSupplierSchema) input: CreateSupplier) {
    return this.suppliers.create(input);
  }

  @Get('suppliers/:id')
  @RequirePermission('purchasing.view')
  supplier(@Param('id', Id) id: string) {
    return this.suppliers.detail(id);
  }

  @Patch('suppliers/:id')
  @RequirePermission('suppliers.manage')
  updateSupplier(@Param('id', Id) id: string, @body(UpdateSupplierSchema) input: UpdateSupplier) {
    return this.suppliers.update(id, input);
  }

  @Get('supplier-products')
  @RequirePermission('purchasing.view')
  supplierProducts(@query(SupplierProductQuerySchema) q: SupplierProductQuery) {
    return this.suppliers.products(q);
  }

  @Post('suppliers/:id/products')
  @RequirePermission('suppliers.manage')
  addSupplierProduct(
    @Param('id', Id) id: string,
    @body(CreateSupplierProductSchema) input: CreateSupplierProduct,
  ) {
    return this.suppliers.addProduct(id, input);
  }

  @Patch('supplier-products/:id')
  @RequirePermission('suppliers.manage')
  updateSupplierProduct(
    @Param('id', Id) id: string,
    @body(UpdateSupplierProductSchema) input: UpdateSupplierProduct,
  ) {
    return this.suppliers.updateProduct(id, input);
  }

  @Delete('supplier-products/:id')
  @HttpCode(204)
  @RequirePermission('suppliers.manage')
  removeSupplierProduct(@Param('id', Id) id: string) {
    return this.suppliers.removeProduct(id);
  }

  // ── Órdenes ────────────────────────────────────────────────
  @Get('orders')
  @RequirePermission('purchasing.view')
  orderList(@query(OrderQuerySchema) q: OrderQuery) {
    return this.orders.list(q);
  }

  @Post('orders')
  @RequirePermission('purchasing.manage')
  createOrder(@body(CreateOrderSchema) input: CreateOrder) {
    return this.orders.create(input);
  }

  @Get('orders/:id')
  @RequirePermission('purchasing.view')
  order(@Param('id', Id) id: string) {
    return this.orders.detail(id);
  }

  @Patch('orders/:id')
  @RequirePermission('purchasing.manage')
  updateOrder(@Param('id', Id) id: string, @body(UpdateOrderSchema) input: UpdateOrder) {
    return this.orders.update(id, input);
  }

  @Post('orders/:id/submit')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  submitOrder(@Param('id', Id) id: string, @body(VersionOnlySchema) input: VersionOnly) {
    return this.orders.submit(id, input);
  }

  @Post('orders/:id/approve')
  @HttpCode(200)
  @RequirePermission('purchasing.approve')
  approveOrder(@Param('id', Id) id: string, @body(DecideOrderSchema) input: DecideOrder) {
    return this.orders.approve(id, input);
  }

  @Post('orders/:id/reject')
  @HttpCode(200)
  @RequirePermission('purchasing.approve')
  rejectOrder(@Param('id', Id) id: string, @body(DecideOrderSchema) input: DecideOrder) {
    return this.orders.reject(id, input);
  }

  @Post('orders/:id/close')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  closeOrder(@Param('id', Id) id: string, @body(CloseOrderSchema) input: CloseOrder) {
    return this.orders.close(id, input);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  cancelOrder(@Param('id', Id) id: string, @body(CloseOrderSchema) input: CloseOrder) {
    return this.orders.cancel(id, input);
  }

  // ── Recepciones y compras directas ─────────────────────────
  @Get('receipts')
  @RequirePermission('purchasing.view')
  receiptList(@query(ReceiptQuerySchema) q: ReceiptQuery) {
    return this.receipts.list(q);
  }

  @Get('receipts/uninvoiced')
  @RequirePermission('purchasing.view')
  uninvoiced(@query(UninvoicedQuerySchema) q: { supplierId: string }) {
    return this.receipts.uninvoiced(q.supplierId);
  }

  @Post('receipts')
  @RequirePermission('purchasing.receive')
  createReceipt(@body(CreateReceiptSchema) input: CreateReceipt) {
    return this.receipts.create(input);
  }

  @Get('receipts/:id')
  @RequirePermission('purchasing.view')
  receipt(@Param('id', Id) id: string) {
    return this.receipts.detail(id);
  }

  @Post('receipts/:id/reverse')
  @HttpCode(200)
  @RequirePermission('purchasing.approve')
  reverseReceipt(@Param('id', Id) id: string, @body(ReverseReceiptSchema) input: ReverseReceipt) {
    return this.receipts.reverse(id, input);
  }

  // ── Comprobantes ───────────────────────────────────────────
  @Get('invoices')
  @RequirePermission('purchasing.view')
  invoiceList(@query(InvoiceQuerySchema) q: InvoiceQuery) {
    return this.invoices.list(q);
  }

  @Post('invoices')
  @RequirePermission('purchasing.manage')
  createInvoice(@body(CreateInvoiceSchema) input: CreateInvoice) {
    return this.invoices.create(input);
  }

  @Get('invoices/:id')
  @RequirePermission('purchasing.view')
  invoice(@Param('id', Id) id: string) {
    return this.invoices.detail(id);
  }

  @Post('invoices/:id/void')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  voidInvoice(@Param('id', Id) id: string, @body(VoidInvoiceSchema) input: VoidInvoice) {
    return this.invoices.void(id, input);
  }

  // ── Devoluciones ───────────────────────────────────────────
  @Get('returns')
  @RequirePermission('purchasing.view')
  returnList(@query(ReturnQuerySchema) q: ReturnQuery) {
    return this.returns.list(q);
  }

  @Post('returns')
  @RequirePermission('purchasing.manage')
  createReturn(@body(CreateReturnSchema) input: CreateReturn) {
    return this.returns.create(input);
  }

  @Get('returns/:id')
  @RequirePermission('purchasing.view')
  purchaseReturn(@Param('id', Id) id: string) {
    return this.returns.detail(id);
  }

  @Post('returns/:id/settle')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  settleReturn(@Param('id', Id) id: string, @body(SettleReturnSchema) input: SettleReturn) {
    return this.returns.settle(id, input);
  }

  // ── Configuración ──────────────────────────────────────────
  @Get('settings')
  @RequirePermission('purchasing.view', 'settings.organization.manage')
  settings() {
    return this.suppliers.settings();
  }

  @Patch('settings')
  @RequirePermission('settings.organization.manage')
  updateSettings(@body(UpdatePurchasingSettingsSchema) input: UpdatePurchasingSettings) {
    return this.suppliers.updateSettings(input);
  }
}
