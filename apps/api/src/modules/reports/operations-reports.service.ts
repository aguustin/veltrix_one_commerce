import { Inject, Injectable } from '@nestjs/common';
import type {
  CashReport,
  FinanceReport,
  InventoryReport,
  PurchasingReport,
  ReportQuery,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService } from '../access/access.service';
import { supplierRefs } from '../purchasing/purchasing-common';
import { addDays, D, ZERO, type Dec } from '../ops/ops-common';
import {
  between,
  currencyIs,
  fx,
  fxToday,
  bucketSql,
  buckets,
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
const pair = (w: string, v: string) => `${w}:${v}`;

/**
 * Reportes de Inventario, Compras, Caja y pagos, y Finanzas (02 §10). Leen lo que registran sus
 * módulos, con la definición de cada indicador en el contrato (`@commerce/contracts` reports).
 */
@Injectable()
export class OperationsReportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Inventario ──────────────────────────────────────────────
  inventory(query: ReportQuery): Promise<InventoryReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'inventory', query);
      const today = localDate(this.clock.now(), r.tz);
      const cutoff = addDays(today, -query.idleDays);
      const warehouses = await tx.$queryRaw<{ id: string; name: string }[]>`
        SELECT w.id, w.name FROM warehouse w
        WHERE ${scopeSql(r, sql`w.branch_id`, null)}
          ${query.warehouseId ? sql`AND w.id = ${query.warehouseId}::uuid` : Prisma.empty}
        ORDER BY w.name`;
      const whIds = warehouses.map((w) => w.id);
      const balances = whIds.length
        ? await tx.$queryRaw<
            { warehouse_id: string; variant_id: string; on_hand: string; sellable: string }[]
          >`
            SELECT b.warehouse_id, b.variant_id, sum(b.quantity)::text AS on_hand,
              coalesce(sum(b.quantity) FILTER (WHERE b.status = 'sellable'), 0)::text AS sellable
            FROM stock_balance b WHERE b.warehouse_id = ANY(${whIds}::uuid[])
            GROUP BY 1, 2 HAVING sum(b.quantity) <> 0`
        : [];
      const reserved = whIds.length
        ? await tx.$queryRaw<{ warehouse_id: string; variant_id: string; quantity: string }[]>`
            SELECT warehouse_id, variant_id, sum(quantity)::text AS quantity
            FROM stock_reservation WHERE status = 'active' AND warehouse_id = ANY(${whIds}::uuid[])
            GROUP BY 1, 2`
        : [];
      const rules = whIds.length
        ? await tx.replenishmentRule.findMany({ where: { warehouseId: { in: whIds } } })
        : [];
      const variantIds = [
        ...new Set([...balances.map((b) => b.variant_id), ...rules.map((x) => x.variantId)]),
      ];
      const [costs, lastSale, lastIn, info] = variantIds.length
        ? [
            await tx.stockCost.findMany({
              where: { variantId: { in: variantIds } },
              select: { variantId: true, averageCost: true },
            }),
            await tx.$queryRaw<{ variant_id: string; on: string }[]>`
              SELECT variant_id, max(${localDay(r, sql`occurred_at`)})::text AS on
              FROM stock_valuation_entry
              WHERE kind = 'sale' AND warehouse_id = ANY(${whIds}::uuid[])
              GROUP BY 1`,
            await tx.$queryRaw<{ variant_id: string; on: string }[]>`
              SELECT variant_id, max(${localDay(r, sql`occurred_at`)})::text AS on
              FROM stock_cost_layer
              WHERE quantity > 0 AND warehouse_id = ANY(${whIds}::uuid[])
              GROUP BY 1`,
            await variantInfo(tx, variantIds),
          ]
        : [[], [], [], new Map()];
      const avg = new Map(costs.map((c) => [c.variantId, c.averageCost]));
      const res = new Map(
        reserved.map((x) => [pair(x.warehouse_id, x.variant_id), new D(x.quantity)]),
      );
      const soldOn = new Map(lastSale.map((x) => [x.variant_id, x.on]));
      const inOn = new Map(lastIn.map((x) => [x.variant_id, x.on]));
      const whName = new Map(warehouses.map((w) => [w.id, w.name]));

      const byVariant = new Map<string, { onHand: Dec; available: Dec }>();
      const byWarehouse = new Map<string, { units: Dec; value: Dec }>();
      const available = new Map<string, Dec>();
      for (const b of balances) {
        const onHand = new D(b.on_hand);
        const avail = new D(b.sellable).minus(res.get(pair(b.warehouse_id, b.variant_id)) ?? 0);
        available.set(pair(b.warehouse_id, b.variant_id), avail);
        const v = byVariant.get(b.variant_id) ?? { onHand: ZERO, available: ZERO };
        byVariant.set(b.variant_id, {
          onHand: v.onHand.plus(onHand),
          available: v.available.plus(avail),
        });
        const cost = avg.get(b.variant_id);
        const w = byWarehouse.get(b.warehouse_id) ?? { units: ZERO, value: ZERO };
        byWarehouse.set(b.warehouse_id, {
          units: w.units.plus(onHand),
          value: cost ? w.value.plus(onHand.times(cost)) : w.value,
        });
      }
      const item = (variantId: string, onHand: Dec, avail: Dec) => {
        const i = infoOf(info, variantId);
        const cost = avg.get(variantId) ?? null;
        return {
          variantId,
          productId: i.productId,
          name: i.name,
          sku: i.sku,
          onHand: qty(onHand),
          available: qty(avail),
          averageCost: cost === null ? null : new D(cost).toDecimalPlaces(4).toFixed(4),
          value: cost === null ? null : money(onHand.times(cost)),
          category: i.category,
          categoryId: i.categoryId,
        };
      };
      const items = [...byVariant.entries()].map(([id, v]) => item(id, v.onHand, v.available));
      const valueOf = (x: { value: string | null }) => Number(x.value ?? 0);
      items.sort((a, b) => valueOf(b) - valueOf(a));
      const categories = new Map<
        string,
        { id: string | null; name: string; units: Dec; value: Dec }
      >();
      for (const x of items) {
        const key = x.categoryId ?? '-';
        const c = categories.get(key) ?? {
          id: x.categoryId,
          name: x.category ?? '—',
          units: ZERO,
          value: ZERO,
        };
        categories.set(key, {
          ...c,
          units: c.units.plus(x.onHand),
          value: c.value.plus(x.value ?? 0),
        });
      }
      const shortages = rules
        .map((rule) => {
          const avail = available.get(pair(rule.warehouseId, rule.variantId)) ?? ZERO;
          return { rule, avail };
        })
        .filter((x) => x.avail.lt(x.rule.minQuantity))
        .map(({ rule, avail }) => {
          const onHand = new D(
            balances.find(
              (b) => b.warehouse_id === rule.warehouseId && b.variant_id === rule.variantId,
            )?.on_hand ?? 0,
          );
          const { category: _c, categoryId: _i, ...x } = item(rule.variantId, onHand, avail);
          return {
            ...x,
            warehouse: { id: rule.warehouseId, name: whName.get(rule.warehouseId) ?? '—' },
            minQuantity: qty(rule.minQuantity),
            targetQuantity: qty(rule.targetQuantity),
          };
        });
      // Inmovilizado: con existencia y sin ventas ni ingresos en el plazo elegido.
      const idle = items
        .filter((x) => new D(x.onHand).gt(0))
        .filter(
          (x) => (soldOn.get(x.variantId) ?? '') < cutoff && (inOn.get(x.variantId) ?? '') < cutoff,
        )
        .map(({ category: _c, categoryId: _i, ...x }) => ({
          ...x,
          lastSaleOn: soldOn.get(x.variantId) ?? null,
        }));
      const strip = ({ category: _c, categoryId: _i, ...x }: (typeof items)[number]) => x;
      return {
        meta: {
          ...(await meta(tx, r, [], this.clock.now())),
          currency: r.base,
          from: r.from,
          to: r.to,
        },
        totals: {
          items: items.length,
          units: qty(items.reduce((a, x) => a.plus(x.onHand), ZERO)),
          value: money(items.reduce((a, x) => a.plus(x.value ?? 0), ZERO)),
          withoutCost: items.filter((x) => x.value === null && new D(x.onHand).gt(0)).length,
          idleValue: money(idle.reduce((a, x) => a.plus(x.value ?? 0), ZERO)),
          shortages: shortages.length,
        },
        byWarehouse: warehouses
          .filter((w) => byWarehouse.has(w.id))
          .map((w) => ({
            id: w.id,
            name: w.name,
            units: qty(byWarehouse.get(w.id)!.units),
            value: money(byWarehouse.get(w.id)!.value),
          })),
        byCategory: [...categories.values()]
          .sort((a, b) => b.value.comparedTo(a.value))
          .map((c) => ({ id: c.id, name: c.name, units: qty(c.units), value: money(c.value) })),
        top: items.slice(0, 100).map(strip),
        shortages: shortages.slice(0, 200),
        idle: idle.slice(0, 200),
      };
    });
  }

  // ── Compras ─────────────────────────────────────────────────
  purchasing(query: ReportQuery): Promise<PurchasingReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'purchasing', query);
      const where = (from: string, to: string) =>
        sql`i.status = 'posted' AND ${currencyIs(r, sql`i.currency`)}
          AND ${between(sql`i.issued_on`, from, to)}
          AND ${scopeSql(r, sql`i.branch_id`, null)}`;
      // Cada comprobante se convierte con su propia tasa o, si no la tiene, con la de su fecha.
      const invoiceFx = fx(r, sql`i.currency`, sql`i.issued_on`, sql`i.exchange_rate`);
      const signed = (col: Prisma.Sql) =>
        sql`(CASE WHEN i.kind = 'credit_note' THEN -${col} ELSE ${col} END) * ${invoiceFx}`;
      const totals = async (from: string, to: string) => {
        const [a] = await tx.$queryRaw<{ count: number; net: string; total: string }[]>`
          SELECT count(*)::int AS count, coalesce(sum(${signed(sql`i.net_total`)}), 0)::text AS net,
            coalesce(sum(${signed(sql`i.total`)}), 0)::text AS total
          FROM purchase_invoice i WHERE ${where(from, to)}`;
        const [b] = await tx.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM purchase_receipt p
          WHERE p.status = 'posted' AND ${between(sql`p.received_on`, from, to)}
            AND ${scopeSql(r, sql`p.branch_id`, null)}`;
        return {
          invoices: a!.count,
          net: new D(a!.net),
          total: new D(a!.total),
          receipts: b!.count,
        };
      };
      const cur = await totals(r.from, r.to);
      const prev = r.compare ? await totals(r.compare.from, r.compare.to) : null;
      const main = await tx.$queryRaw<{ period: string; total: string }[]>`
        SELECT ${bucketSql(r, sql`i.issued_on`)}::text AS period, sum(${signed(sql`i.total`)})::text AS total
        FROM purchase_invoice i WHERE ${where(r.from, r.to)} GROUP BY 1`;
      const comp = r.compare
        ? await tx.$queryRaw<{ period: string; total: string }[]>`
            SELECT ${bucketSql(r, sql`i.issued_on`, true)}::text AS period,
              sum(${signed(sql`i.total`)})::text AS total
            FROM purchase_invoice i WHERE ${where(r.compare.from, r.compare.to)} GROUP BY 1`
        : [];
      const bySupplier = await tx.$queryRaw<{ id: string; count: number; total: string }[]>`
        SELECT i.supplier_id AS id, count(*)::int AS count, sum(${signed(sql`i.total`)})::text AS total
        FROM purchase_invoice i WHERE ${where(r.from, r.to)} GROUP BY 1 ORDER BY 3 DESC LIMIT 50`;
      const suppliers = await supplierRefs(
        tx,
        bySupplier.map((s) => s.id),
      );
      const changes = await tx.$queryRaw<
        { variant_id: string; n: number; first: string; last: string }[]
      >`
        SELECT c.variant_id, count(*)::int AS n,
          (array_agg(c.unit_cost_base ORDER BY c.occurred_at))[1]::text AS first,
          (array_agg(c.unit_cost_base ORDER BY c.occurred_at DESC))[1]::text AS last
        FROM stock_cost_layer c
        JOIN warehouse w ON w.organization_id = c.organization_id AND w.id = c.warehouse_id
        WHERE c.source_type = 'purchase_receipt' AND c.quantity > 0 AND c.unit_cost_base IS NOT NULL
          AND ${between(localDay(r, sql`c.occurred_at`), r.from, r.to)}
          AND ${scopeSql(r, sql`w.branch_id`, null)}
        GROUP BY c.variant_id`;
      const info = await variantInfo(
        tx,
        changes.map((c) => c.variant_id),
      );
      const currencies = await tx.$queryRaw<{ currency: string }[]>`
        SELECT DISTINCT i.currency FROM purchase_invoice i
        WHERE i.status = 'posted' AND ${between(sql`i.issued_on`, r.from, r.to)}
          AND ${scopeSql(r, sql`i.branch_id`, null)}`;
      const m = new Map(main.map((x) => [x.period, x.total]));
      const c = new Map(comp.map((x) => [x.period, x.total]));
      return {
        meta: await meta(
          tx,
          r,
          currencies.map((x) => x.currency),
          this.clock.now(),
        ),
        kpis: {
          net: kpi(cur.net, prev?.net ?? null),
          total: kpi(cur.total, prev?.total ?? null),
          invoices: kpi(cur.invoices, prev?.invoices ?? null, 0),
          receipts: kpi(cur.receipts, prev?.receipts ?? null, 0),
        },
        series: buckets(r.from, r.to, r.groupBy).map((period) => ({
          period,
          value: money(m.get(period)),
          compare: r.compare ? money(c.get(period)) : null,
        })),
        bySupplier: bySupplier.map((s) => ({
          id: s.id,
          name: suppliers.get(s.id)?.name ?? '—',
          count: s.count,
          total: money(s.total),
          share: share(new D(s.total), cur.total),
        })),
        costChanges: changes
          .map((x) => {
            const i = infoOf(info, x.variant_id);
            const first = new D(x.first);
            return {
              variantId: x.variant_id,
              productId: i.productId,
              name: i.name,
              sku: i.sku,
              receipts: x.n,
              firstCost: first.toDecimalPlaces(4).toFixed(4),
              lastCost: new D(x.last).toDecimalPlaces(4).toFixed(4),
              change: first.isZero() ? null : share(new D(x.last).minus(first), first),
            };
          })
          .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0))
          .slice(0, 100),
      };
    });
  }

  // ── Caja y pagos ────────────────────────────────────────────
  cash(query: ReportQuery): Promise<CashReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'cash', query);
      const byKind = await tx.$queryRaw<{ kind: string; count: number; amount: string }[]>`
        SELECT m.kind::text AS kind, count(*)::int AS count,
          sum(m.amount * ${fx(r, sql`m.currency`, localDay(r, sql`m.created_at`))})::text AS amount
        FROM cash_movement m
        JOIN cash_shift sh ON sh.organization_id = m.organization_id AND sh.id = m.shift_id
        WHERE ${currencyIs(r, sql`m.currency`)}
          AND ${between(localDay(r, sql`m.created_at`), r.from, r.to)}
          AND ${scopeSql(r, sql`sh.branch_id`, null)}
        GROUP BY 1 ORDER BY 1`;
      const [shifts] = await tx.$queryRaw<
        { shifts: number; with_difference: number; difference: string; pending: number }[]
      >`
        SELECT count(DISTINCT sh.id)::int AS shifts,
          count(DISTINCT sh.id) FILTER (WHERE c.difference <> 0)::int AS with_difference,
          coalesce(sum(c.difference * ${fx(r, sql`c.currency`, localDay(r, sql`sh.closed_at`))}), 0)::text AS difference,
          count(DISTINCT sh.id) FILTER (WHERE sh.difference_status = 'pending')::int AS pending
        FROM cash_shift sh
        LEFT JOIN cash_shift_count c ON c.organization_id = sh.organization_id
          AND c.shift_id = sh.id AND ${currencyIs(r, sql`c.currency`)}
        WHERE sh.closed_at IS NOT NULL
          AND ${between(localDay(r, sql`sh.closed_at`), r.from, r.to)}
          AND ${scopeSql(r, sql`sh.branch_id`, null)}`;
      const payWhere = (from: string, to: string, direction: 'inbound' | 'refund') =>
        sql`p.direction = ${direction}::payment_direction AND p.status = 'confirmed'
          AND ${currencyIs(r, sql`p.currency`)}
          AND ${between(localDay(r, sql`p.created_at`), from, to)}
          AND ${scopeSql(r, sql`p.branch_id`, sql`p.created_by`)}`;
      const pfx = fx(r, sql`p.currency`, localDay(r, sql`p.created_at`));
      const fees = sql`(p.fee_amount + p.financial_cost + p.withholding_amount) * ${pfx}`;
      const gross = sql`p.amount * ${pfx}`;
      const net = sql`coalesce(p.net_expected * ${pfx}, ${gross} - ${fees})`;
      const payTotals = async (from: string, to: string) => {
        const [a] = await tx.$queryRaw<{ amount: string; fees: string; net: string }[]>`
          SELECT coalesce(sum(${gross}), 0)::text AS amount, coalesce(sum(${fees}), 0)::text AS fees,
            coalesce(sum(${net}), 0)::text AS net
          FROM payment_transaction p WHERE ${payWhere(from, to, 'inbound')}`;
        return { amount: new D(a!.amount), fees: new D(a!.fees), net: new D(a!.net) };
      };
      const cur = await payTotals(r.from, r.to);
      const prev = r.compare ? await payTotals(r.compare.from, r.compare.to) : null;
      const byMethod = await tx.$queryRaw<
        { method: string; count: number; amount: string; fees: string; net: string }[]
      >`
        SELECT p.method::text AS method, count(*)::int AS count, sum(${gross})::text AS amount,
          sum(${fees})::text AS fees, sum(${net})::text AS net
        FROM payment_transaction p WHERE ${payWhere(r.from, r.to, 'inbound')}
        GROUP BY 1 ORDER BY 3 DESC`;
      const [refunds] = await tx.$queryRaw<{ amount: string }[]>`
        SELECT coalesce(sum(abs(${gross})), 0)::text AS amount
        FROM payment_transaction p WHERE ${payWhere(r.from, r.to, 'refund')}`;
      let credited: string | null = null;
      let pendingCredit: string | null = null;
      if (r.scope === 'org' && !r.branch) {
        // Lo pendiente de acreditar es un saldo abierto: cotización vigente (P07).
        const today = localDate(this.clock.now(), r.tz);
        const [c] = await tx.$queryRaw<{ amount: string }[]>`
          SELECT coalesce(sum(c.amount * ${fx(r, sql`s.currency`, sql`c.credited_on`)}), 0)::text AS amount
          FROM payment_settlement_credit c
          JOIN payment_settlement s ON s.organization_id = c.organization_id AND s.id = c.settlement_id
          WHERE ${currencyIs(r, sql`s.currency`)} AND ${between(sql`c.credited_on`, r.from, r.to)}`;
        const [p] = await tx.$queryRaw<{ amount: string }[]>`
          SELECT (
            coalesce((SELECT sum(coalesce(p.net_expected, p.amount) * ${fxToday(r, sql`p.currency`, today)})
              FROM payment_transaction p
              WHERE p.direction = 'inbound' AND p.status = 'confirmed' AND p.method <> 'cash'
                AND p.provider_id IS NOT NULL AND p.settlement_id IS NULL
                AND ${currencyIs(r, sql`p.currency`)}), 0)
            + coalesce((SELECT sum((s.net - s.credited_amount) * ${fxToday(r, sql`s.currency`, today)})
              FROM payment_settlement s
              WHERE s.status IN ('open', 'partially_credited') AND ${currencyIs(r, sql`s.currency`)}), 0)
          )::text AS amount`;
        credited = money(c!.amount);
        pendingCredit = money(p!.amount);
      }
      return {
        meta: await meta(tx, r, await this.payCurrencies(tx, r), this.clock.now()),
        cash: {
          byKind: byKind.map((k) => ({ kind: k.kind, count: k.count, amount: money(k.amount) })),
          shifts: shifts!.shifts,
          withDifference: shifts!.with_difference,
          difference: money(shifts!.difference),
          pendingApproval: shifts!.pending,
        },
        payments: {
          total: kpi(cur.amount, prev?.amount ?? null),
          fees: kpi(cur.fees, prev?.fees ?? null),
          netExpected: kpi(cur.net, prev?.net ?? null),
          refunds: money(refunds!.amount),
          byMethod: byMethod.map((m) => ({
            method: m.method,
            count: m.count,
            amount: money(m.amount),
            fees: money(m.fees),
            net: money(m.net),
            share: share(new D(m.amount), cur.amount),
          })),
          credited,
          pendingCredit,
        },
      };
    });
  }

  async payCurrencies(tx: Tx, r: Resolved) {
    const rows = await tx.$queryRaw<{ currency: string }[]>`
      SELECT DISTINCT p.currency FROM payment_transaction p
      WHERE p.status = 'confirmed' AND ${between(localDay(r, sql`p.created_at`), r.from, r.to)}
        AND ${scopeSql(r, sql`p.branch_id`, sql`p.created_by`)}`;
    return rows.map((x) => x.currency);
  }

  /** Cobros confirmados del período por medio (para el dashboard). */
  async collections(tx: Tx, r: Resolved, from: string, to: string) {
    const rows = await tx.$queryRaw<{ method: string; amount: string }[]>`
      SELECT p.method::text AS method,
        sum(p.amount * ${fx(r, sql`p.currency`, localDay(r, sql`p.created_at`))})::text AS amount
      FROM payment_transaction p
      WHERE p.direction = 'inbound' AND p.status = 'confirmed' AND ${currencyIs(r, sql`p.currency`)}
        AND ${between(localDay(r, sql`p.created_at`), from, to)}
        AND ${scopeSql(r, sql`p.branch_id`, sql`p.created_by`)}
      GROUP BY 1 ORDER BY 2 DESC`;
    return rows.map((x) => ({ method: x.method, amount: new D(x.amount) }));
  }

  /** Valor de la existencia visible con el costo promedio, en moneda base. */
  async stockValue(tx: Tx, r: Resolved): Promise<Dec> {
    const [row] = await tx.$queryRaw<{ value: string }[]>`
      SELECT coalesce(sum(b.quantity * c.average_cost), 0)::text AS value
      FROM stock_balance b
      JOIN warehouse w ON w.organization_id = b.organization_id AND w.id = b.warehouse_id
      JOIN stock_cost c ON c.organization_id = b.organization_id AND c.variant_id = b.variant_id
      WHERE c.average_cost IS NOT NULL AND ${scopeSql(r, sql`w.branch_id`, null)}`;
    return new D(row!.value);
  }

  // ── Finanzas ────────────────────────────────────────────────
  finance(query: ReportQuery): Promise<FinanceReport> {
    return this.tenantDb.run(async (tx) => {
      const r = await resolve(tx, this.access.current(), 'finance', query);
      const today = localDate(this.clock.now(), r.tz);
      const expWhere = (from: string, to: string) =>
        sql`e.status = 'recorded' AND ${currencyIs(r, sql`e.currency`)}
          AND ${between(sql`e.issued_on`, from, to)}
          ${r.branch ? sql`AND e.branch_id = ${r.branch.id}::uuid` : Prisma.empty}`;
      const incWhere = (from: string, to: string) =>
        sql`m.kind = 'income' AND ${currencyIs(r, sql`m.currency`)}
          AND ${between(sql`m.occurred_on`, from, to)}
          AND NOT EXISTS (SELECT 1 FROM finance_movement x
            WHERE x.organization_id = m.organization_id AND x.reversal_of_id = m.id)`;
      const paidWhere = (from: string, to: string) =>
        sql`p.status = 'recorded' AND p.direction = 'payable' AND p.method <> 'compensation'
          AND ${currencyIs(r, sql`p.currency`)} AND ${between(sql`p.occurred_on`, from, to)}`;
      const efx = fx(r, sql`e.currency`, sql`e.issued_on`);
      const mfx = fx(r, sql`m.currency`, sql`m.occurred_on`);
      const pfx = fx(r, sql`p.currency`, sql`p.occurred_on`);
      const totals = async (from: string, to: string) => {
        const [a] = await tx.$queryRaw<{ expenses: string; incomes: string; paid: string }[]>`
          SELECT
            (SELECT coalesce(sum(e.amount * ${efx}), 0) FROM finance_expense e WHERE ${expWhere(from, to)})::text AS expenses,
            (SELECT coalesce(sum(m.amount * ${mfx}), 0) FROM finance_movement m WHERE ${incWhere(from, to)})::text AS incomes,
            (SELECT coalesce(sum(p.amount * ${pfx}), 0) FROM finance_payment p WHERE ${paidWhere(from, to)})::text AS paid`;
        return { expenses: new D(a!.expenses), incomes: new D(a!.incomes), paid: new D(a!.paid) };
      };
      const cur = await totals(r.from, r.to);
      const prev = r.compare ? await totals(r.compare.from, r.compare.to) : null;
      const expCats = await tx.$queryRaw<{ id: string | null; amount: string }[]>`
        SELECT e.category_id AS id, sum(e.amount * ${efx})::text AS amount
        FROM finance_expense e WHERE ${expWhere(r.from, r.to)} GROUP BY 1 ORDER BY 2 DESC`;
      const incCats = await tx.$queryRaw<{ id: string | null; amount: string }[]>`
        SELECT m.category_id AS id, sum(m.amount * ${mfx})::text AS amount
        FROM finance_movement m WHERE ${incWhere(r.from, r.to)} GROUP BY 1 ORDER BY 2 DESC`;
      const catIds = [...expCats, ...incCats].map((c) => c.id).filter((x): x is string => !!x);
      const cats = catIds.length
        ? await tx.financeExpenseCategory.findMany({
            where: { id: { in: catIds } },
            select: { id: true, name: true },
          })
        : [];
      const catName = new Map(cats.map((c) => [c.id, c.name]));
      // Lo pendiente de las obligaciones es un saldo abierto: cotización vigente (P07).
      const open = sql`(o.amount - o.paid_amount) * ${fxToday(r, sql`o.currency`, today)}`;
      const obligations = await tx.$queryRaw<
        { direction: string; outstanding: string; overdue: string }[]
      >`
        SELECT o.direction::text AS direction, sum(${open})::text AS outstanding,
          coalesce(sum(${open}) FILTER (WHERE o.due_on < ${today}::date), 0)::text AS overdue
        FROM finance_obligation o
        WHERE o.status IN ('open', 'partially_paid') AND ${currencyIs(r, sql`o.currency`)}
        GROUP BY 1`;
      const ob = (d: string) => obligations.find((o) => o.direction === d);
      const period = async (table: 'e' | 'm' | 'p') => {
        const rows =
          table === 'e'
            ? await tx.$queryRaw<{ period: string; amount: string }[]>`
                SELECT ${bucketSql(r, sql`e.issued_on`)}::text AS period, sum(e.amount * ${efx})::text AS amount
                FROM finance_expense e WHERE ${expWhere(r.from, r.to)} GROUP BY 1`
            : table === 'm'
              ? await tx.$queryRaw<{ period: string; amount: string }[]>`
                  SELECT ${bucketSql(r, sql`m.occurred_on`)}::text AS period, sum(m.amount * ${mfx})::text AS amount
                  FROM finance_movement m WHERE ${incWhere(r.from, r.to)} GROUP BY 1`
              : await tx.$queryRaw<{ period: string; amount: string }[]>`
                  SELECT ${bucketSql(r, sql`p.occurred_on`)}::text AS period, sum(p.amount * ${pfx})::text AS amount
                  FROM finance_payment p WHERE ${paidWhere(r.from, r.to)} GROUP BY 1`;
        return new Map(rows.map((x) => [x.period, x.amount]));
      };
      const [se, sm, sp] = [await period('e'), await period('m'), await period('p')];
      const currencies = await tx.$queryRaw<{ currency: string }[]>`
        SELECT DISTINCT currency FROM finance_expense WHERE ${between(sql`issued_on`, r.from, r.to)}
        UNION SELECT DISTINCT currency FROM finance_movement WHERE ${between(sql`occurred_on`, r.from, r.to)}`;
      return {
        meta: await meta(
          tx,
          r,
          currencies.map((x) => x.currency),
          this.clock.now(),
        ),
        kpis: {
          expenses: kpi(cur.expenses, prev?.expenses ?? null),
          incomes: kpi(cur.incomes, prev?.incomes ?? null),
          paid: kpi(cur.paid, prev?.paid ?? null),
        },
        expensesByCategory: expCats.map((c) => ({
          id: c.id,
          name: (c.id && catName.get(c.id)) || '—',
          amount: money(c.amount),
          share: share(new D(c.amount), cur.expenses),
        })),
        incomesByCategory: incCats.map((c) => ({
          id: c.id,
          name: (c.id && catName.get(c.id)) || '—',
          amount: money(c.amount),
          share: share(new D(c.amount), cur.incomes),
        })),
        obligations: {
          payable: money(ob('payable')?.outstanding),
          payableOverdue: money(ob('payable')?.overdue),
          receivable: money(ob('receivable')?.outstanding),
          receivableOverdue: money(ob('receivable')?.overdue),
        },
        series: buckets(r.from, r.to, r.groupBy).map((p) => ({
          period: p,
          expenses: money(se.get(p)),
          incomes: money(sm.get(p)),
          paid: money(sp.get(p)),
        })),
      };
    });
  }
}
