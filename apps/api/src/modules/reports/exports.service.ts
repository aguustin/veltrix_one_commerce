import { Inject, Injectable } from '@nestjs/common';
import type { ReportExportQuery } from '@commerce/contracts';
import { resolveLocale } from '@commerce/i18n';
import { localDate, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { OperationsReportsService } from './operations-reports.service';
import {
  metaLines,
  sheetsFor,
  translator,
  writeExport,
  type AreaReport,
  type ExportableArea,
  type ExportFile,
} from './report-export';
import { SalesReportsService } from './sales-reports.service';

/**
 * Exportación CSV, XLSX y PDF (02 §10) de los mismos datos que muestra cada reporte, con el
 * alcance del miembro. Cada exportación queda en la auditoría (intercambio de datos).
 */
@Injectable()
export class ReportExportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly sales: SalesReportsService,
    private readonly ops: OperationsReportsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private report<A extends ExportableArea>(area: A, q: ReportExportQuery): Promise<AreaReport[A]> {
    const { format: _f, ...query } = q;
    const run = {
      sales: () => this.sales.sales(query),
      products: () => this.sales.products(query),
      customers: () => this.sales.customers(query),
      inventory: () => this.ops.inventory(query),
      purchasing: () => this.ops.purchasing(query),
      cash: () => this.ops.cash(query),
      finance: () => this.ops.finance(query),
    }[area];
    return run() as Promise<AreaReport[A]>;
  }

  async export(
    area: ExportableArea,
    q: ReportExportQuery,
  ): Promise<ExportFile & { filename: string }> {
    const report = await this.report(area, q);
    const ctx = this.access.current();
    const { locale, tz } = await this.tenantDb.run(async (tx) => {
      const [pref, org] = await Promise.all([
        tx.userPreference.findUnique({
          where: { memberId: ctx.memberId },
          select: { locale: true },
        }),
        tx.orgSettings.findFirst({ select: { defaultLocale: true, timezone: true } }),
      ]);
      return {
        locale: resolveLocale(pref?.locale, org?.defaultLocale),
        tz: org?.timezone ?? 'UTC',
      };
    });
    const t = translator(locale);
    const title = `${t('reports.export.title')} · ${t(`reports.areas.${area}`)}`;
    const file = await writeExport(
      q.format,
      sheetsFor(area, report, t),
      {
        title,
        // Productos e inventario no comparan períodos: la línea de comparación confundiría.
        lines: metaLines(
          area === 'products' || area === 'inventory'
            ? { ...report.meta, compareFrom: null, compareTo: null }
            : report.meta,
          t,
          locale,
        ),
      },
      locale,
    );
    await this.tenantDb.run((tx) =>
      this.audit.record(tx, {
        category: 'data_exchange',
        action: 'report.exported',
        entityType: 'report',
        branchId: q.branchId ?? null,
        context: {
          area,
          format: q.format,
          from: q.from,
          to: q.to,
          currency: report.meta.currency,
        },
      }),
    );
    const stamp = localDate(this.clock.now(), tz);
    return { ...file, filename: `reporte-${area}-${q.from}-${q.to}-${stamp}.${file.extension}` };
  }
}
