import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { FinanceModule } from '../finance/finance.module';
import { InventoryModule } from '../inventory/inventory.module';
import { InvoicesService } from './invoices.service';
import { OrdersService } from './orders.service';
import { PurchasingController } from './purchasing.controller';
import { ReceiptsService } from './receipts.service';
import { ReturnsService } from './returns.service';
import { SuppliersService } from './suppliers.service';

/**
 * Compras y proveedores (02 §4, Etapa 4). Mueve stock sólo a través de `StockEngine` (Inventario)
 * y origina obligaciones sólo a través de `ObligationsService` (Finanzas).
 */
@Module({
  imports: [AuditModule, AccessModule, InventoryModule, FinanceModule],
  controllers: [PurchasingController],
  providers: [SuppliersService, OrdersService, ReceiptsService, InvoicesService, ReturnsService],
})
export class PurchasingModule {}
