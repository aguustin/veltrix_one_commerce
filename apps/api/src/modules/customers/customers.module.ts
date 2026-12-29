import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { PaymentsModule } from '../payments/payments.module';
import { AccountService } from './account.service';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

/**
 * Clientes y cuenta corriente (02 §6, Etapa 5). Ventas registra los cargos y los créditos por
 * contrato (`AccountService.post`); los cobros pasan por Pagos.
 */
@Module({
  imports: [AuditModule, AccessModule, PaymentsModule],
  controllers: [CustomersController],
  providers: [CustomersService, AccountService],
  exports: [CustomersService, AccountService],
})
export class CustomersModule {}
