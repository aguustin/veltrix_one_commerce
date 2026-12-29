import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { FinanceModule } from '../finance/finance.module';
import { CashController } from './cash.controller';
import { CashService } from './cash.service';
import { TreasuryService } from './treasury.service';

/**
 * Caja y tesorería (02 §7). Pagos registra el efectivo por contrato; los gastos pagados desde
 * caja nacen en Finanzas por su contrato, en la misma transacción.
 */
@Module({
  imports: [AuditModule, AccessModule, FinanceModule],
  controllers: [CashController],
  providers: [CashService, TreasuryService],
  exports: [CashService],
})
export class CashModule {}
