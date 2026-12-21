import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { DenialMonitor } from './denial-monitor';

/** Consulta de auditoría y eventos de seguridad (02 §12, 03 §13). */
@Module({
  imports: [AccessModule],
  controllers: [AuditLogController],
  providers: [AuditLogService, DenialMonitor],
  exports: [AuditLogService],
})
export class AuditLogModule {}
