import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomersModule } from '../customers/customers.module';
import { FiscalModule } from '../fiscal/fiscal.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentsModule } from '../payments/payments.module';
import { SaleReturnsService } from './returns.service';
import { SalePricing } from './sale-pricing';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

/**
 * Ventas, pedidos y POS (02 §5, Etapa 5). Precios por Catálogo, stock por `StockEngine`,
 * cobros por Pagos (y Caja), cuenta corriente por Clientes y comprobantes por Facturación: todo
 * por contrato, dentro de la misma transacción.
 */
@Module({
  imports: [
    AuditModule,
    AccessModule,
    CatalogModule,
    InventoryModule,
    CustomersModule,
    PaymentsModule,
    FiscalModule,
  ],
  controllers: [SalesController],
  providers: [SalePricing, SalesService, SaleReturnsService],
  exports: [SalePricing, SalesService],
})
export class SalesModule {}
