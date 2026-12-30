import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_DASHBOARD,
  DashboardWidget,
  type DashboardDto,
  type ReportQuery,
  type UpdateDashboard,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { ZERO } from '../ops/ops-common';
import { OperationsReportsService } from './operations-reports.service';
import {
  infoOf,
  kpi,
  meta,
  money,
  qty,
  resolve,
  scopeSql,
  share,
  variantInfo,
  type Resolved,
} from './report-common';
import { SalesReportsService } from './sales-reports.service';

const sql = Prisma.sql;

/** Widgets que necesitan ver más que las ventas propias. */
const BRANCH_WIDGETS = new Set<DashboardWidget>([
  'collections',
  'stock_value',
  'payment_methods',
  'alerts',
]);

/**
 * Dashboard general configurable (02 §10): reúne indicadores de los reportes con las mismas
 * definiciones. Cada miembro elige qué widgets ve y en qué orden (preferencia personal).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly sales: SalesReportsService,
    private readonly ops: OperationsReportsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private available(r: Resolved): DashboardWidget[] {
    return DashboardWidget.options.filter((w) => r.scope !== 'own' || !BRANCH_WIDGETS.has(w));
  }

  dashboard(query: ReportQuery): Promise<DashboardDto> {
    return this.tenantDb.run(async (tx) => {
      const ctx = this.access.current();
      const r = await resolve(tx, ctx, 'dashboard', query);
      const available = this.available(r);
      const pref = await tx.userPreference.findUnique({
        where: { memberId: ctx.memberId },
        select: { dashboardWidgets: true },
      });
      const chosen = (
        pref?.dashboardWidgets?.length ? pref.dashboardWidgets : DEFAULT_DASHBOARD
      ).filter((w): w is DashboardWidget => (available as string[]).includes(w));
      const wants = (w: DashboardWidget) => chosen.includes(w);

      const cur = await this.sales.totals(tx, r, r.from, r.to);
      const prev = r.compare ? await this.sales.totals(tx, r, r.compare.from, r.compare.to) : null;
      const avg = (t: { count: number; total: Prisma.Decimal }) =>
        t.count ? t.total.div(t.count) : ZERO;
      const branchLevel = r.scope !== 'own';

      let collections: DashboardDto['kpis']['collections'] = null;
      let paymentMethods: DashboardDto['paymentMethods'] = [];
      if (branchLevel && (wants('collections') || wants('payment_methods'))) {
        const methods = await this.ops.collections(tx, r, r.from, r.to);
        const total = methods.reduce((a, m) => a.plus(m.amount), ZERO);
        const before = r.compare
          ? (await this.ops.collections(tx, r, r.compare.from, r.compare.to)).reduce(
              (a, m) => a.plus(m.amount),
              ZERO,
            )
          : null;
        collections = kpi(total, before);
        paymentMethods = methods.map((m) => ({
          method: m.method,
          amount: money(m.amount),
          share: share(m.amount, total),
        }));
      }

      let margin: DashboardDto['kpis']['margin'] = null;
      let topProducts: DashboardDto['topProducts'] = [];
      if (wants('margin') || wants('top_products')) {
        const lines = await this.sales.productLines(tx, r);
        const known = lines.filter((l) => l.cost !== null);
        if (wants('margin') && known.length) {
          const m = known.reduce((a, l) => a.plus(l.net).minus(l.cost!), ZERO);
          let before: Prisma.Decimal | null = null;
          if (r.compare) {
            const prevLines = await this.sales.productLines(tx, {
              ...r,
              from: r.compare.from,
              to: r.compare.to,
            });
            const k = prevLines.filter((l) => l.cost !== null);
            before = k.length ? k.reduce((a, l) => a.plus(l.net).minus(l.cost!), ZERO) : null;
          }
          margin = kpi(m, before);
        }
        const top = [...lines].sort((a, b) => b.net.comparedTo(a.net)).slice(0, 5);
        const info = await variantInfo(
          tx,
          top.map((l) => l.variantId),
        );
        topProducts = top.map((l) => ({
          variantId: l.variantId,
          productId: infoOf(info, l.variantId).productId,
          name: infoOf(info, l.variantId).name,
          units: qty(l.units.minus(l.returnedUnits)),
          net: money(l.net),
        }));
      }

      return {
        meta: await meta(tx, r, await this.sales.currencies(tx, r), this.clock.now()),
        widgets: chosen,
        available,
        kpis: {
          sales: kpi(cur.total, prev?.total ?? null),
          tickets: kpi(cur.count, prev?.count ?? null, 0),
          averageTicket: kpi(avg(cur), prev ? avg(prev) : null),
          units: kpi(cur.units, prev?.units ?? null, 4),
          collections,
          margin,
          stockValue:
            branchLevel && wants('stock_value') ? money(await this.ops.stockValue(tx, r)) : null,
        },
        series: wants('sales_trend')
          ? (await this.sales.series(tx, r)).map(({ count: _c, ...p }) => p)
          : [],
        topProducts,
        paymentMethods,
        alerts: branchLevel && wants('alerts') ? await this.alerts(tx, ctx, r) : [],
      };
    });
  }

  /** Lo que necesita atención, sólo de los módulos que el miembro puede abrir. */
  private async alerts(tx: Tx, ctx: AccessContext, r: Resolved): Promise<DashboardDto['alerts']> {
    const today = localDate(this.clock.now(), r.tz);
    const out: DashboardDto['alerts'] = [];
    const add = (type: DashboardDto['alerts'][number]['type'], count: number, href: string) => {
      if (count > 0) out.push({ type, count, href });
    };
    const one = async (q: Prisma.Sql) => (await tx.$queryRaw<{ n: number }[]>(q))[0]?.n ?? 0;
    if (this.access.has(ctx, 'inventory.view')) {
      add(
        'low_stock',
        await one(sql`SELECT count(*)::int AS n FROM replenishment_rule x
          JOIN warehouse w ON w.organization_id = x.organization_id AND w.id = x.warehouse_id
          WHERE x.below_since IS NOT NULL AND ${scopeSql(r, sql`w.branch_id`, null)}`),
        '/inventory/replenishment',
      );
    }
    if (this.access.has(ctx, 'cash.view')) {
      add(
        'cash_differences',
        await one(sql`SELECT count(*)::int AS n FROM cash_shift sh
          WHERE sh.difference_status = 'pending' AND ${scopeSql(r, sql`sh.branch_id`, null)}`),
        '/cash/treasury',
      );
    }
    if (this.access.has(ctx, 'payments.view')) {
      add(
        'pending_payments',
        await one(sql`SELECT count(*)::int AS n FROM payment_transaction p
          WHERE p.status = 'pending' AND ${scopeSql(r, sql`p.branch_id`, sql`p.created_by`)}`),
        '/payments',
      );
    }
    if (this.access.has(ctx, 'customers.view') && r.scope === 'org') {
      add(
        'receivable_overdue',
        await one(sql`SELECT count(DISTINCT e.customer_id)::int AS n FROM customer_account_entry e
          WHERE e.side = 'debit' AND e.open_amount > 0 AND e.due_on < ${today}::date`),
        '/customers',
      );
    }
    if (this.access.has(ctx, 'finance.view') && r.scope === 'org') {
      add(
        'payable_overdue',
        await one(sql`SELECT count(*)::int AS n FROM finance_obligation o
          WHERE o.direction = 'payable' AND o.status IN ('open', 'partially_paid')
            AND o.due_on < ${today}::date`),
        '/finance/obligations',
      );
      add(
        'statement_unmatched',
        await one(sql`SELECT count(*)::int AS n FROM finance_statement_line l
          WHERE l.status = 'unmatched'`),
        '/finance/reconciliation',
      );
    }
    return out;
  }

  /** Guarda la selección y el orden de widgets del miembro (lista vacía = predeterminados). */
  updateWidgets(input: UpdateDashboard): Promise<{ widgets: DashboardWidget[] }> {
    return this.tenantDb.run(async (tx) => {
      const ctx = this.access.current();
      const before = await tx.userPreference.findUnique({
        where: { memberId: ctx.memberId },
        select: { dashboardWidgets: true },
      });
      await tx.userPreference.upsert({
        where: { memberId: ctx.memberId },
        create: {
          memberId: ctx.memberId,
          organizationId: currentOrganizationId(),
          dashboardWidgets: input.widgets,
        },
        update: { dashboardWidgets: input.widgets, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'member.dashboard_updated',
        entityType: 'member',
        entityId: ctx.memberId,
        changes: { widgets: { from: before?.dashboardWidgets ?? [], to: input.widgets } },
      });
      return { widgets: input.widgets };
    });
  }
}
