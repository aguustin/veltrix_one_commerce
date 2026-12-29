import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { DashboardService } from './dashboard.service';
import { ReportExportsService } from './exports.service';
import { OperationsReportsService } from './operations-reports.service';
import { ReportsController } from './reports.controller';
import { SalesReportsService } from './sales-reports.service';

@Module({
  imports: [AuditModule, AccessModule],
  controllers: [ReportsController],
  providers: [
    SalesReportsService,
    OperationsReportsService,
    DashboardService,
    ReportExportsService,
  ],
})
export class ReportsModule {}
