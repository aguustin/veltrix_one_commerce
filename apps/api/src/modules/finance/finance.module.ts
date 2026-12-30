import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { AccountsService } from './accounts.service';
import { CashFlowService } from './cash-flow.service';
import { ExchangeRatesService } from './exchange-rates.service';
import { ExpensesService } from './expenses.service';
import { FinanceBridge } from './finance-common';
import { FinancePaymentsService } from './finance-payments.service';
import { FinanceController } from './finance.controller';
import { ObligationsService } from './obligations.service';
import { ReconciliationService } from './reconciliation.service';

/**
 * Finanzas (02 §9). `ObligationsService`, `ExpensesService` y `AccountsService` son los contratos
 * con los que los otros módulos originan y anulan obligaciones, gastos y movimientos sin tocar sus
 * filas. `FinanceBridge` recibe de Caja lo que Finanzas necesita del efectivo.
 */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [FinanceController],
  providers: [
    ObligationsService,
    ExpensesService,
    AccountsService,
    FinancePaymentsService,
    ReconciliationService,
    CashFlowService,
    ExchangeRatesService,
    FinanceBridge,
  ],
  exports: [
    ObligationsService,
    ExpensesService,
    AccountsService,
    ExchangeRatesService,
    FinanceBridge,
  ],
})
export class FinanceModule {}
