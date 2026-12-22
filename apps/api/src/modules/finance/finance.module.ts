import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FinanceController } from './finance.controller';
import { ObligationsService } from './obligations.service';

/**
 * Finanzas (02 §9). Etapa 4: obligación mínima (P01). `ObligationsService` es el contrato con el
 * que los otros módulos originan y anulan obligaciones sin tocar sus filas.
 */
@Module({
  imports: [AuditModule],
  controllers: [FinanceController],
  providers: [ObligationsService],
  exports: [ObligationsService],
})
export class FinanceModule {}
