import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { StructureController } from './structure.controller';
import { StructureService } from './structure.service';

/** Estructura operativa: sucursales, depósitos y ubicaciones (02 §11). */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [StructureController],
  providers: [StructureService],
  exports: [StructureService],
})
export class StructureModule {}
