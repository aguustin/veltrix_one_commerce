import { Body, Controller, Get, Param, Patch, Query, Res } from '@nestjs/common';
import {
  ErrorCode,
  ReportArea,
  ReportExportQuerySchema,
  ReportQuerySchema,
  UpdateDashboardSchema,
  type ReportExportQuery,
  type ReportQuery,
  type UpdateDashboard,
} from '@commerce/contracts';
import type { FastifyReply } from 'fastify';
import { RequirePermission } from '../../core/auth/access.decorators';
import { AppError } from '../../core/errors/app-error';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { DashboardService } from './dashboard.service';
import { ReportExportsService } from './exports.service';
import { OperationsReportsService } from './operations-reports.service';
import type { ExportableArea } from './report-export';
import { SalesReportsService } from './sales-reports.service';

const query = new ZodPipe(ReportQuerySchema);

/** Reportes (02 §10). El alcance de `reports.view` decide qué áreas y qué datos se ven. */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly dashboardService: DashboardService,
    private readonly salesReports: SalesReportsService,
    private readonly ops: OperationsReportsService,
    private readonly exports: ReportExportsService,
  ) {}

  @Get('dashboard')
  @RequirePermission('reports.view')
  dashboard(@Query(query) q: ReportQuery) {
    return this.dashboardService.dashboard(q);
  }

  @Patch('dashboard')
  @RequirePermission('reports.view')
  updateDashboard(@Body(new ZodPipe(UpdateDashboardSchema)) body: UpdateDashboard) {
    return this.dashboardService.updateWidgets(body);
  }

  @Get('sales')
  @RequirePermission('reports.view')
  sales(@Query(query) q: ReportQuery) {
    return this.salesReports.sales(q);
  }

  @Get('products')
  @RequirePermission('reports.view')
  products(@Query(query) q: ReportQuery) {
    return this.salesReports.products(q);
  }

  @Get('customers')
  @RequirePermission('reports.view')
  customers(@Query(query) q: ReportQuery) {
    return this.salesReports.customers(q);
  }

  @Get('inventory')
  @RequirePermission('reports.view')
  inventory(@Query(query) q: ReportQuery) {
    return this.ops.inventory(q);
  }

  @Get('purchasing')
  @RequirePermission('reports.view')
  purchasing(@Query(query) q: ReportQuery) {
    return this.ops.purchasing(q);
  }

  @Get('cash')
  @RequirePermission('reports.view')
  cash(@Query(query) q: ReportQuery) {
    return this.ops.cash(q);
  }

  @Get('finance')
  @RequirePermission('reports.view')
  finance(@Query(query) q: ReportQuery) {
    return this.ops.finance(q);
  }

  @Get(':area/export')
  @RequirePermission('reports.export')
  async export(
    @Param('area') area: string,
    @Query(new ZodPipe(ReportExportQuerySchema)) q: ReportExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = ReportArea.safeParse(area);
    if (!parsed.success || parsed.data === 'dashboard') throw new AppError(ErrorCode.notFound);
    const file = await this.exports.export(parsed.data as ExportableArea, q);
    void reply
      .header('content-type', file.contentType)
      .header('content-disposition', `attachment; filename="${file.filename}"`)
      .header('cache-control', 'no-store');
    return file.body;
  }
}
