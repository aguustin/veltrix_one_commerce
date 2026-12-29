import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CashModule } from '../cash/cash.module';
import { FinanceModule } from '../finance/finance.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { SettlementsService } from './settlements.service';

/** Pagos (02 §8): transacciones, proveedores, liquidaciones, reembolsos y contracargos. */
@Module({
  imports: [AuditModule, AccessModule, CashModule, FinanceModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, SettlementsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
