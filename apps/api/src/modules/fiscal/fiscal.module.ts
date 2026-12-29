import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { FiscalController } from './fiscal.controller';
import { FiscalService } from './fiscal.service';

/** Facturación electrónica con ARCA (P02, Etapa 5): adaptador detrás de un puerto propio. */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [FiscalController],
  providers: [FiscalService],
  exports: [FiscalService],
})
export class FiscalModule {}
