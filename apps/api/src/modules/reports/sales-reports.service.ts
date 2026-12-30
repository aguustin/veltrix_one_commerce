import { Inject, Injectable } from '@nestjs/common';
import type {
  CustomersReport,
  ProductsReport,
  ReportQuery,
  SalesReport,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService } from '../access/access.service';
import { memberRefs } from '../inventory/inventory-common';
import { branchRefs } from '../purchasing/purchasing-common';
import { D, ZERO, type Dec } from '../ops/ops-common';
import {
  between,
  currencyIs,
  fx,
  fxToday,
  bucketSql,
  buckets,
  days,
  infoOf,
  kpi,
  localDay,
  meta,
  money,
  qty,
  resolve,
  scopeSql,
  share,
  variantInfo,
  type Resolved,
} from './report-common';

const sql = Prisma.sql;

/** Venta confirmada del período, en la moneda elegida y dentro del alcance. */
export const saleWhere = (r: Resolved, from: string, to: string) =>
  sql`s.status = 'confirmed' AND ${currencyIs(r, sql`s.currency`)} AND ${between(
    localDay(r, sql`s.confirmed_at`),
    from,
    to,
  )} AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}`;

/** Factor de conversión de una venta (por su fecha de confirmación) y de una devolución. */
export const saleFx = (r: Resolved) => fx(r, sql`s.currency`, localDay(r, sql`s.confirmed_at`));
const returnFx = (r: Resolved) => fx(r, sql`rt.currency`, localDay(r, sql`rt.created_at`));

/** Depósitos visibles para cruzar existencias: la sucursal elegida o las asignadas. */
export const warehouseScope = (r: Resolved) =>
  r.scope === 'own' && !r.branch ? sql`TRUE` : scopeSql(r, sql`w.branch_id`, null);

interface SaleTotals {
  count: number;
  total: Dec;
  net: Dec;
  discounts: Dec;
  units: Dec;
  returns: Dec;
}

export interface ProductLine {
  variantId: string;
  units: Dec;
  returnedUnits: Dec;
  net: Dec;
  cost: Dec | null;
  onHand: Dec;
}

/**
 * Reportes que nacen de las ventas (02 §10). Venta = venta confirmada, por su fecha de
 * confirmación y con impuestos; neto = sin impuestos; devolución = por su fecha. No son cobros
 * (Pagos) ni facturación (Fiscal).
 */
@Injectable()
export class SalesReportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Ventas ──────────────────────────────────────────────────
  sales(query: ReportQuery): Promise<SalesReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'sales', query);
      const cur = await this.totals(tx, r, r.from, r.to);
      const prev = r.compare ? await this.totals(tx, r, r.compare.from, r.compare.to) : null;
      const avg = (t: SaleTotals) => (t.count ? t.total.div(t.count) : ZERO);
      const [series, returnSeries, byBranch, byChannel, bySeller] = [
        await this.series(tx, r),
        await this.returnSeries(tx, r),
        await tx.$queryRaw<{ id: string; count: number; total: string }[]>`
          SELECT s.branch_id AS id, count(*)::int AS count, sum(s.total * ${saleFx(r)})::text AS total
          FROM sale s WHERE ${saleWhere(r, r.from, r.to)} GROUP BY s.branch_id ORDER BY 3 DESC`,
        await tx.$queryRaw<{ channel: string; count: number; total: string }[]>`
          SELECT s.channel, count(*)::int AS count, sum(s.total * ${saleFx(r)})::text AS total
          FROM sale s WHERE ${saleWhere(r, r.from, r.to)} GROUP BY s.channel ORDER BY 3 DESC`,
        await tx.$queryRaw<{ id: string | null; count: number; total: string }[]>`
          SELECT s.created_by AS id, count(*)::int AS count, sum(s.total * ${saleFx(r)})::text AS total
          FROM sale s WHERE ${saleWhere(r, r.from, r.to)} GROUP BY s.created_by ORDER BY 3 DESC
          LIMIT 50`,
      ];
      const branches = await branchRefs(
        tx,
        byBranch.map((b) => b.id),
      );
      const members = await memberRefs(
        tx,
        bySeller.map((s) => s.id),
      );
      return {
        meta: await meta(tx, r, await this.currencies(tx, r), this.clock.now()),
        kpis: {
          total: kpi(cur.total, prev?.total ?? null),
          net: kpi(cur.net, prev?.net ?? null),
          count: kpi(cur.count, prev?.count ?? null, 0),
          averageTicket: kpi(avg(cur), prev ? avg(prev) : null),
          units: kpi(cur.units, prev?.units ?? null, 4),
          discounts: kpi(cur.discounts, prev?.discounts ?? null),
          returns: kpi(cur.returns, prev?.returns ?? null),
          netOfReturns: kpi(
            cur.total.minus(cur.returns),
            prev ? prev.total.minus(prev.returns) : null,
          ),
        },
        series: series.map((p) => ({
          ...p,
          returns: money(returnSeries.get(p.period)),
        })),
        byBranch: byBranch.map((b) => ({
          id: b.id,
          name: branches.get(b.id)?.name ?? '—',
          count: b.count,
          total: money(b.total),
          share: share(new D(b.total), cur.total),
        })),
        byChannel: byChannel.map((c) => ({
          channel: c.channel,
          count: c.count,
          total: money(c.total),
          share: share(new D(c.total), cur.total),
        })),
        bySeller: bySeller.map((s) => ({
          id: s.id,
          name: (s.id && members.get(s.id)?.name) || '—',
          count: s.count,
          total: money(s.total),
          averageTicket: money(new D(s.total).div(s.count || 1)),
        })),
      };
    });
  }

  async totals(tx: Tx, r: Resolved, from: string, to: string): Promise<SaleTotals> {
    const [a] = await tx.$queryRaw<
      { count: number; total: string; net: string; discounts: string }[]
    >`SELECT count(*)::int AS count, coalesce(sum(s.total * ${saleFx(r)}), 0)::text AS total,
        coalesce(sum(s.net_total * ${saleFx(r)}), 0)::text AS net,
        coalesce(sum(s.discount_total * ${saleFx(r)}), 0)::text AS discounts
      FROM sale s WHERE ${saleWhere(r, from, to)}`;
    const [u] = await tx.$queryRaw<{ units: string }[]>`
      SELECT coalesce(sum(l.quantity * l.factor), 0)::text AS units
      FROM sale_line l JOIN sale s ON s.organization_id = l.organization_id AND s.id = l.sale_id
      WHERE ${saleWhere(r, from, to)}`;
    const [ret] = await tx.$queryRaw<{ amount: string }[]>`
      SELECT coalesce(sum(rt.amount * ${returnFx(r)}), 0)::text AS amount
      FROM sale_return rt JOIN sale s ON s.organization_id = rt.organization_id AND s.id = rt.sale_id
      WHERE ${currencyIs(r, sql`rt.currency`)}
        AND ${between(localDay(r, sql`rt.created_at`), from, to)}
        AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}`;
    return {
      count: a!.count,
      total: new D(a!.total),
      net: new D(a!.net),
      discounts: new D(a!.discounts),
      units: new D(u!.units),
      returns: new D(ret!.amount),
    };
  }

  /** Total vendido por período, con el período de comparación alineado. */
  async series(tx: Tx, r: Resolved) {
    const main = await tx.$queryRaw<{ period: string; total: string; count: number }[]>`
      SELECT ${bucketSql(r, localDay(r, sql`s.confirmed_at`))}::text AS period,
        sum(s.total * ${saleFx(r)})::text AS total, count(*)::int AS count
      FROM sale s WHERE ${saleWhere(r, r.from, r.to)} GROUP BY 1`;
    const compare = r.compare
      ? await tx.$queryRaw<{ period: string; total: string }[]>`
          SELECT ${bucketSql(r, localDay(r, sql`s.confirmed_at`), true)}::text AS period,
            sum(s.total * ${saleFx(r)})::text AS total
          FROM sale s WHERE ${saleWhere(r, r.compare.from, r.compare.to)} GROUP BY 1`
      : [];
    const m = new Map(main.map((x) => [x.period, x]));
    const c = new Map(compare.map((x) => [x.period, x.total]));
    return buckets(r.from, r.to, r.groupBy).map((period) => ({
      period,
      value: money(m.get(period)?.total),
      compare: r.compare ? money(c.get(period)) : null,
      count: m.get(period)?.count ?? 0,
    }));
  }

  private async returnSeries(tx: Tx, r: Resolved) {
    const rows = await tx.$queryRaw<{ period: string; amount: string }[]>`
      SELECT ${bucketSql(r, localDay(r, sql`rt.created_at`))}::text AS period,
        sum(rt.amount * ${returnFx(r)})::text AS amount
      FROM sale_return rt JOIN sale s ON s.organization_id = rt.organization_id AND s.id = rt.sale_id
      WHERE ${currencyIs(r, sql`rt.currency`)}
        AND ${between(localDay(r, sql`rt.created_at`), r.from, r.to)}
        AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}
      GROUP BY 1`;
    return new Map(rows.map((x) => [x.period, x.amount]));
  }

  async currencies(tx: Tx, r: Resolved): Promise<string[]> {
    const rows = await tx.$queryRaw<{ currency: string }[]>`
      SELECT DISTINCT s.currency FROM sale s
      WHERE s.status = 'confirmed'
        AND ${between(localDay(r, sql`s.confirmed_at`), r.from, r.to)}
        AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}`;
    return rows.map((x) => x.currency);
  }

  // ── Productos ───────────────────────────────────────────────
  products(query: ReportQuery): Promise<ProductsReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'products', query);
      const lines = await this.productLines(tx, r);
      const info = await variantInfo(
        tx,
        lines.map((l) => l.variantId),
      );
      const period = days(r.from, r.to);
      const items = lines.map((l) => {
        const i = infoOf(info, l.variantId);
        const margin = l.cost === null ? null : l.net.minus(l.cost);
        const perDay = l.units.minus(l.returnedUnits).div(period);
        return {
          variantId: l.variantId,
          productId: i.productId,
          name: i.name,
          sku: i.sku,
          category: i.category,
          categoryId: i.categoryId,
          units: qty(l.units),
          returnedUnits: qty(l.returnedUnits),
          net: money(l.net),
          cost: l.cost === null ? null : money(l.cost),
          margin: margin === null ? null : money(margin),
          marginPercent: margin === null || l.net.isZero() ? null : share(margin, l.net),
          onHand: qty(l.onHand),
          coverageDays: perDay.gt(0) ? l.onHand.div(perDay).toDecimalPlaces(1).toNumber() : null,
          raw: { net: l.net, margin },
        };
      });
      const sortKey = (x: (typeof items)[number]) =>
        query.sort === 'units'
          ? Number(x.units)
          : query.sort === 'margin'
            ? Number(x.margin ?? -Infinity)
            : Number(x.net);
      items.sort((a, b) => sortKey(b) - sortKey(a));
      const known = items.filter((x) => x.raw.margin !== null);
      const net = items.reduce((a, x) => a.plus(x.raw.net), ZERO);
      const knownNet = known.reduce((a, x) => a.plus(x.raw.net), ZERO);
      const margin = known.length ? known.reduce((a, x) => a.plus(x.raw.margin!), ZERO) : null;
      const categories = new Map<
        string,
        { id: string | null; name: string; units: Dec; net: Dec; margin: Dec | null }
      >();
      for (const x of items) {
        const key = x.categoryId ?? '-';
        const c = categories.get(key) ?? {
          id: x.categoryId,
          name: x.category ?? '—',
          units: ZERO,
          net: ZERO,
          margin: ZERO as Dec | null,
        };
        categories.set(key, {
          ...c,
          units: c.units.plus(x.units),
          net: c.net.plus(x.raw.net),
          margin: c.margin === null || x.raw.margin === null ? null : c.margin.plus(x.raw.margin),
        });
      }
      return {
        meta: await meta(tx, r, await this.currencies(tx, r), this.clock.now()),
        totals: {
          units: qty(lines.reduce((a, l) => a.plus(l.units).minus(l.returnedUnits), ZERO)),
          net: money(net),
          cost: margin === null ? null : money(knownNet.minus(margin)),
          margin: margin === null ? null : money(margin),
          marginPercent: margin === null || knownNet.isZero() ? null : share(margin, knownNet),
          netWithoutCost: money(net.minus(knownNet)),
        },
        items: items.slice(0, 200).map(({ raw: _raw, categoryId: _c, ...x }) => x),
        byCategory: [...categories.values()]
          .sort((a, b) => b.net.comparedTo(a.net))
          .map((c) => ({
            id: c.id,
            name: c.name,
            units: qty(c.units),
            net: money(c.net),
            margin: c.margin === null ? null : money(c.margin),
          })),
      };
    });
  }

  /**
   * Unidades, neto sin impuestos (menos devoluciones) y costo estimado por variante. El costo
   * unitario es el de las entregas de esas mismas ventas, valorizadas con el promedio ponderado al
   * entregar (P05). Lo que todavía no se entregó se estima con el promedio vigente. Sólo hay costo
   * si la moneda es la base.
   */
  async productLines(tx: Tx, r: Resolved): Promise<ProductLine[]> {
    const sold = await tx.$queryRaw<{ variant_id: string; units: string; net: string }[]>`
      SELECT l.variant_id, sum(l.quantity * l.factor)::text AS units, sum(l.net * ${saleFx(r)})::text AS net
      FROM sale_line l JOIN sale s ON s.organization_id = l.organization_id AND s.id = l.sale_id
      WHERE ${saleWhere(r, r.from, r.to)} GROUP BY l.variant_id`;
    const returned = await tx.$queryRaw<{ variant_id: string; units: string; net: string }[]>`
      SELECT sl.variant_id, sum(rl.quantity * sl.factor)::text AS units,
        sum(CASE WHEN sl.total = 0 THEN 0 ELSE rl.amount * sl.net / sl.total END * ${returnFx(r)})::text AS net
      FROM sale_return_line rl
      JOIN sale_return rt ON rt.organization_id = rl.organization_id AND rt.id = rl.return_id
      JOIN sale_line sl ON sl.organization_id = rl.organization_id AND sl.id = rl.sale_line_id
      JOIN sale s ON s.organization_id = rt.organization_id AND s.id = rt.sale_id
      WHERE ${currencyIs(r, sql`rt.currency`)}
        AND ${between(localDay(r, sql`rt.created_at`), r.from, r.to)}
        AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}
      GROUP BY sl.variant_id`;
    const ids = [...new Set([...sold, ...returned].map((x) => x.variant_id))];
    if (!ids.length) return [];
    // El costo está en moneda base: hay margen en la base o con todo convertido a ella.
    const withCost = r.convert || (r.currency !== null && r.currency === r.base);
    const delivered = withCost
      ? await tx.$queryRaw<
          { variant_id: string; units: string; cost: string | null; missing: number }[]
        >`
          SELECT e.variant_id, (-sum(e.quantity))::text AS units, (-sum(e.amount))::text AS cost,
            count(*) FILTER (WHERE e.unit_cost IS NULL)::int AS missing
          FROM stock_valuation_entry e
          JOIN sale_delivery d ON d.organization_id = e.organization_id AND d.id = e.source_id
          JOIN sale s ON s.organization_id = d.organization_id AND s.id = d.sale_id
          WHERE e.source_type = 'sale_delivery' AND ${saleWhere(r, r.from, r.to)}
          GROUP BY e.variant_id`
      : [];
    const averages = withCost
      ? await tx.stockCost.findMany({
          where: { variantId: { in: ids } },
          select: { variantId: true, averageCost: true },
        })
      : [];
    const onHand = await tx.$queryRaw<{ variant_id: string; quantity: string }[]>`
      SELECT b.variant_id, sum(b.quantity)::text AS quantity
      FROM stock_balance b JOIN warehouse w ON w.organization_id = b.organization_id AND w.id = b.warehouse_id
      WHERE b.variant_id = ANY(${ids}::uuid[]) AND ${warehouseScope(r)}
      GROUP BY b.variant_id`;
    const soldOf = new Map(sold.map((x) => [x.variant_id, x]));
    const retOf = new Map(returned.map((x) => [x.variant_id, x]));
    const delOf = new Map(delivered.map((x) => [x.variant_id, x]));
    const avgOf = new Map(averages.map((x) => [x.variantId, x.averageCost]));
    const handOf = new Map(onHand.map((x) => [x.variant_id, new D(x.quantity)]));
    return ids.map((variantId) => {
      const units = new D(soldOf.get(variantId)?.units ?? 0);
      const returnedUnits = new D(retOf.get(variantId)?.units ?? 0);
      const net = new D(soldOf.get(variantId)?.net ?? 0).minus(retOf.get(variantId)?.net ?? 0);
      let unitCost: Dec | null = null;
      const del = delOf.get(variantId);
      if (del && !del.missing && new D(del.units).gt(0) && del.cost !== null) {
        unitCost = new D(del.cost).div(del.units);
      } else if (avgOf.get(variantId)) {
        unitCost = new D(avgOf.get(variantId)!);
      }
      return {
        variantId,
        units,
        returnedUnits,
        net,
        cost: withCost && unitCost ? units.minus(returnedUnits).times(unitCost) : null,
        onHand: handOf.get(variantId) ?? ZERO,
      };
    });
  }

  // ── Clientes ────────────────────────────────────────────────
  customers(query: ReportQuery): Promise<CustomersReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'customers', query);
      const cur = await this.customerStats(tx, r, r.from, r.to);
      const prev = r.compare ? await this.customerStats(tx, r, r.compare.from, r.compare.to) : null;
      const top = cur.rows
        .filter((x) => x.customer_id)
        .sort((a, b) => Number(b.total) - Number(a.total))
        .slice(0, 50);
      const names = await customerNames(
        tx,
        top.map((x) => x.customer_id!),
      );
      let debt: CustomersReport['debt'] = null;
      if (r.scope === 'org') {
        const today = localDate(this.clock.now(), r.tz);
        // Saldo abierto: se convierte con la cotización vigente (P07).
        const now = fxToday(r, sql`e.currency`, today);
        const entry = sql`(CASE WHEN e.side = 'debit' THEN e.amount ELSE -e.amount END) * ${now}`;
        const rows = await tx.$queryRaw<
          { id: string; balance: string; overdue: string; oldest: string | null }[]
        >`
          SELECT e.customer_id AS id,
            sum(${entry})::text AS balance,
            coalesce(sum(e.open_amount * ${now}) FILTER (
              WHERE e.side = 'debit' AND e.due_on < ${today}::date), 0)::text AS overdue,
            min(e.due_on) FILTER (WHERE e.side = 'debit' AND e.open_amount > 0)::text AS oldest
          FROM customer_account_entry e
          WHERE ${currencyIs(r, sql`e.currency`)}
            ${r.branch ? sql`AND e.branch_id = ${r.branch.id}::uuid` : Prisma.empty}
          GROUP BY e.customer_id
          HAVING sum(${entry}) > 0
          ORDER BY sum(${entry}) DESC`;
        const debtNames = await customerNames(
          tx,
          rows.slice(0, 50).map((x) => x.id),
        );
        debt = {
          total: money(rows.reduce((a, x) => a.plus(x.balance), ZERO)),
          overdue: money(rows.reduce((a, x) => a.plus(x.overdue), ZERO)),
          customers: rows.slice(0, 50).map((x) => ({
            id: x.id,
            name: debtNames.get(x.id) ?? '—',
            balance: money(x.balance),
            overdue: money(x.overdue),
            oldestDueOn: x.oldest,
          })),
        };
      }
      return {
        meta: await meta(tx, r, await this.currencies(tx, r), this.clock.now()),
        kpis: {
          active: kpi(cur.active, prev?.active ?? null, 0),
          new: kpi(cur.new, prev?.new ?? null, 0),
          recurring: kpi(cur.recurring, prev?.recurring ?? null, 0),
          frequency: kpi(cur.frequency, prev?.frequency ?? null),
          averageValue: kpi(cur.averageValue, prev?.averageValue ?? null),
          anonymousShare: kpi(cur.anonymousShare, prev?.anonymousShare ?? null, 4),
        },
        top: top.map((x) => ({
          id: x.customer_id!,
          name: names.get(x.customer_id!) ?? '—',
          count: x.count,
          total: money(x.total),
          lastOn: x.last,
        })),
        debt,
      };
    });
  }

  private async customerStats(tx: Tx, r: Resolved, from: string, to: string) {
    const rows = await tx.$queryRaw<
      { customer_id: string | null; count: number; total: string; last: string }[]
    >`
      SELECT s.customer_id, count(*)::int AS count, sum(s.total * ${saleFx(r)})::text AS total,
        max(${localDay(r, sql`s.confirmed_at`)})::text AS last
      FROM sale s WHERE ${saleWhere(r, from, to)} GROUP BY s.customer_id`;
    const [fresh] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM (
        SELECT s.customer_id, min(${localDay(r, sql`s.confirmed_at`)}) AS first
        FROM sale s
        WHERE s.status = 'confirmed' AND s.customer_id IS NOT NULL
          AND ${scopeSql(r, sql`s.branch_id`, sql`s.created_by`)}
        GROUP BY s.customer_id
      ) x WHERE x.first BETWEEN ${from}::date AND ${to}::date
        AND x.customer_id IN (
          SELECT s.customer_id FROM sale s WHERE ${saleWhere(r, from, to)})`;
    const known = rows.filter((x) => x.customer_id);
    const anonymous = rows.find((x) => !x.customer_id);
    const total = rows.reduce((a, x) => a.plus(x.total), ZERO);
    const knownTotal = known.reduce((a, x) => a.plus(x.total), ZERO);
    const knownCount = known.reduce((a, x) => a + x.count, 0);
    return {
      rows,
      active: known.length,
      new: fresh!.count,
      recurring: known.filter((x) => x.count > 1).length,
      frequency: known.length ? new D(knownCount).div(known.length) : ZERO,
      averageValue: known.length ? knownTotal.div(known.length) : ZERO,
      anonymousShare: total.isZero() ? ZERO : new D(anonymous?.total ?? 0).div(total),
    };
  }
}

export async function customerNames(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await tx.customer.findMany({
        where: { id: { in: unique } },
        select: { id: true, name: true, tradeName: true },
      })
    : [];
  return new Map(rows.map((c) => [c.id, c.tradeName ?? c.name]));
}
