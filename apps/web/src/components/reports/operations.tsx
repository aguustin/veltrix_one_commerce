'use client';

import type {
  CashReport,
  FinanceReport,
  InventoryReport,
  PurchasingReport,
} from '@commerce/contracts';
import { Card, Field, Select } from '@commerce/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useWarehouses } from '@/components/inventory/common';
import { useSession } from '@/components/session';
import { useFormat } from '@/lib/use-format';
import { useMaybe } from './commercial';
import {
  BarList,
  KpiCard,
  KpiGrid,
  ReportShell,
  ReportTable,
  SourceLink,
  TrendChart,
  usePeriodLabel,
  useReport,
  useValue,
  type Column,
} from './common';

const plain = (value: string | number) => ({ value: String(value), previous: null, change: null });

/** Lista de valores sueltos (no comparables) en una tarjeta. */
function Stats({ title, items }: { title: string; items: { label: string; value: ReactNode }[] }) {
  return (
    <Card title={title}>
      <dl className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => (
          <div key={i.label} className="border-line rounded-md border p-3">
            <dt className="text-ink-3 text-xs">{i.label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{i.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

// ── Inventario ───────────────────────────────────────────────────────────────────

type StockRow = InventoryReport['top'][number];

export function InventoryReportPage() {
  const report = useReport<InventoryReport>('inventory');
  const t = useTranslations('reports');
  const value = useValue();
  const format = useFormat();
  const { can } = useSession();
  const warehouses = useWarehouses();
  const idleDays = report.filters.extra.idleDays ?? '90';
  return (
    <ReportShell
      area="inventory"
      report={report}
      snapshot
      filtersExtra={
        <>
          <Field label={t('filters.warehouse')} className="w-48">
            <Select
              value={report.filters.extra.warehouseId ?? ''}
              onChange={(e) => report.set({ warehouseId: e.target.value })}
            >
              <option value="">{t('filters.allWarehouses')}</option>
              {(warehouses.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('filters.idleDays')} className="w-36">
            <Select value={idleDays} onChange={(e) => report.set({ idleDays: e.target.value })}>
              {['30', '60', '90', '180', '365'].map((d) => (
                <option key={d} value={d}>
                  {t('columns.days', { days: Number(d) })}
                </option>
              ))}
            </Select>
          </Field>
        </>
      }
    >
      {(r) => {
        const cur = r.meta.baseCurrency;
        const money = (v: string | null) => (v === null ? '—' : value(v, 'money', cur));
        const qty = (v: string) => value(v, 'qty', cur);
        const total = Number(r.totals.value) || 0;
        const item: Column<StockRow> = {
          key: 'product',
          label: t('columns.product'),
          render: (i) => (
            <div className="min-w-48">
              <SourceLink href={`/catalog/products/${i.productId}`} allowed={can('catalog.view')}>
                {i.name}
              </SourceLink>
              {i.sku ? <p className="text-ink-3 text-xs">{i.sku}</p> : null}
            </div>
          ),
        };
        const stock: Column<StockRow>[] = [
          item,
          {
            key: 'onHand',
            label: t('columns.onHand'),
            align: 'right',
            render: (i) => qty(i.onHand),
          },
          {
            key: 'available',
            label: t('columns.available'),
            align: 'right',
            render: (i) => qty(i.available),
          },
          {
            key: 'avg',
            label: t('columns.averageCost'),
            align: 'right',
            render: (i) => money(i.averageCost),
          },
          {
            key: 'value',
            label: t('columns.value'),
            align: 'right',
            render: (i) => money(i.value),
          },
        ];
        return (
          <>
            <KpiGrid>
              <KpiCard
                label={t('kpis.inventory.value')}
                hint={t('hints.inventory.value')}
                kpi={plain(r.totals.value)}
                currency={cur}
              />
              <KpiCard
                label={t('kpis.inventory.units')}
                kpi={plain(r.totals.units)}
                kind="qty"
                currency={cur}
              />
              <KpiCard
                label={t('kpis.inventory.idleValue')}
                hint={t('hints.inventory.idle', { days: Number(idleDays) })}
                kpi={plain(r.totals.idleValue)}
                currency={cur}
              />
              <KpiCard
                label={t('kpis.inventory.shortages')}
                kpi={plain(r.totals.shortages)}
                kind="int"
                currency={cur}
                href={can('inventory.view') ? '/inventory/replenishment' : undefined}
              />
            </KpiGrid>
            {r.totals.withoutCost ? (
              <p className="text-ink-3 -mt-3 text-xs">
                {t('hints.inventory.withoutCost', { count: r.totals.withoutCost })}
              </p>
            ) : null}
            <div className="grid gap-6 lg:grid-cols-2">
              <BarList
                title={t('sections.byWarehouse')}
                items={r.byWarehouse.map((w) => ({
                  key: w.id,
                  label: w.name,
                  value: money(w.value),
                  share: total ? Number(w.value) / total : 0,
                  detail: t('columns.unitsValue', { value: qty(w.units) }),
                }))}
              />
              <BarList
                title={t('sections.byCategory')}
                items={r.byCategory.map((c) => ({
                  key: c.id ?? 'none',
                  label: c.id ? c.name : t('columns.noCategory'),
                  value: money(c.value),
                  share: total ? Number(c.value) / total : 0,
                  detail: t('columns.unitsValue', { value: qty(c.units) }),
                }))}
              />
            </div>
            <ReportTable
              title={t('sections.valuation')}
              rows={r.top}
              rowKey={(i) => i.variantId}
              columns={stock}
            />
            <ReportTable
              title={t('sections.shortages')}
              rows={r.shortages}
              rowKey={(i) => `${i.variantId}-${i.warehouse.id}`}
              columns={[
                item,
                {
                  key: 'warehouse',
                  label: t('columns.warehouse'),
                  render: (i) => i.warehouse.name,
                },
                {
                  key: 'available',
                  label: t('columns.available'),
                  align: 'right',
                  render: (i) => <span className="text-danger">{qty(i.available)}</span>,
                },
                {
                  key: 'min',
                  label: t('columns.minQuantity'),
                  align: 'right',
                  render: (i) => qty(i.minQuantity),
                },
                {
                  key: 'target',
                  label: t('columns.targetQuantity'),
                  align: 'right',
                  render: (i) => qty(i.targetQuantity),
                },
              ]}
            />
            <ReportTable
              title={t('sections.idle')}
              description={t('hints.inventory.idle', { days: Number(idleDays) })}
              rows={r.idle}
              rowKey={(i) => i.variantId}
              columns={[
                ...stock,
                {
                  key: 'lastSale',
                  label: t('columns.lastSaleOn'),
                  align: 'right',
                  render: (i) => (i.lastSaleOn ? format.day(i.lastSaleOn) : t('columns.never')),
                },
              ]}
            />
          </>
        );
      }}
    </ReportShell>
  );
}

// ── Compras ──────────────────────────────────────────────────────────────────────

export function PurchasingReportPage() {
  const report = useReport<PurchasingReport>('purchasing');
  return (
    <ReportShell area="purchasing" report={report}>
      {(r) => <PurchasingBody r={r} />}
    </ReportShell>
  );
}

function PurchasingBody({ r }: { r: PurchasingReport }) {
  const t = useTranslations('reports');
  const value = useValue();
  const format = useFormat();
  const { can } = useSession();
  const period = usePeriodLabel(r.meta.groupBy);
  const cur = r.meta.currency;
  const money = (v: number | string) => value(v, 'money', cur);
  return (
    <>
      <KpiGrid>
        <KpiCard
          label={t('kpis.purchasing.net')}
          hint={t('hints.purchasing.net')}
          kpi={r.kpis.net}
          currency={cur}
        />
        <KpiCard label={t('kpis.purchasing.total')} kpi={r.kpis.total} currency={cur} />
        <KpiCard
          label={t('kpis.purchasing.invoices')}
          kpi={r.kpis.invoices}
          kind="int"
          currency={cur}
        />
        <KpiCard
          label={t('kpis.purchasing.receipts')}
          kpi={r.kpis.receipts}
          kind="int"
          currency={cur}
        />
      </KpiGrid>
      <TrendChart
        title={t('sections.series')}
        periods={r.series.map((p) => p.period)}
        series={[
          {
            key: 'value',
            label: t('series.current'),
            values: r.series.map((p) => Number(p.value)),
          },
          ...(r.meta.compareFrom
            ? [
                {
                  key: 'compare',
                  label: t('series.compare'),
                  compare: true,
                  values: r.series.map((p) => (p.compare === null ? null : Number(p.compare))),
                },
              ]
            : []),
        ]}
        formatValue={money}
        formatAxis={(v) => value(v, 'compact', cur)}
        formatPeriod={period}
      />
      <BarList
        title={t('sections.bySupplier')}
        items={r.bySupplier.map((s) => ({
          key: s.id,
          label: (
            <SourceLink href={`/purchasing/suppliers/${s.id}`} allowed={can('purchasing.view')}>
              {s.name}
            </SourceLink>
          ),
          value: money(s.total),
          share: s.share,
          detail: t('columns.countValue', { count: s.count }),
        }))}
      />
      <ReportTable
        title={t('sections.costChanges')}
        description={t('hints.purchasing.costChanges')}
        rows={r.costChanges}
        rowKey={(c) => c.variantId}
        columns={[
          {
            key: 'product',
            label: t('columns.product'),
            render: (c) => (
              <div className="min-w-48">
                <SourceLink href={`/catalog/products/${c.productId}`} allowed={can('catalog.view')}>
                  {c.name}
                </SourceLink>
                {c.sku ? <p className="text-ink-3 text-xs">{c.sku}</p> : null}
              </div>
            ),
          },
          {
            key: 'receipts',
            label: t('columns.receipts'),
            align: 'right',
            render: (c) => value(c.receipts, 'int', cur),
          },
          {
            key: 'first',
            label: t('columns.firstCost'),
            align: 'right',
            render: (c) => value(c.firstCost, 'money', r.meta.baseCurrency),
          },
          {
            key: 'last',
            label: t('columns.lastCost'),
            align: 'right',
            render: (c) => value(c.lastCost, 'money', r.meta.baseCurrency),
          },
          {
            key: 'change',
            label: t('columns.change'),
            align: 'right',
            render: (c) =>
              c.change === null ? (
                '—'
              ) : (
                <span className={c.change > 0 ? 'text-danger' : c.change < 0 ? 'text-ok' : ''}>
                  {c.change > 0 ? '+' : ''}
                  {format.percent(c.change * 100)}
                </span>
              ),
          },
        ]}
      />
    </>
  );
}

// ── Caja y pagos ─────────────────────────────────────────────────────────────────

export function CashReportPage() {
  const report = useReport<CashReport>('cash');
  const t = useTranslations('reports');
  const value = useValue();
  const maybe = useMaybe();
  return (
    <ReportShell area="cash" report={report} groupBy={false}>
      {(r) => {
        const cur = r.meta.currency;
        const money = (v: string) => value(v, 'money', cur);
        const int = (v: number) => value(v, 'int', cur);
        return (
          <>
            <KpiGrid>
              <KpiCard
                label={t('kpis.cash.total')}
                hint={t('hints.cash.total')}
                kpi={r.payments.total}
                currency={cur}
              />
              <KpiCard label={t('kpis.cash.fees')} kpi={r.payments.fees} currency={cur} inverse />
              <KpiCard
                label={t('kpis.cash.netExpected')}
                hint={t('hints.cash.netExpected')}
                kpi={r.payments.netExpected}
                currency={cur}
              />
              <KpiCard
                label={t('kpis.cash.refunds')}
                kpi={plain(r.payments.refunds)}
                currency={cur}
              />
            </KpiGrid>
            <div className="grid gap-6 lg:grid-cols-2">
              <BarList
                title={t('sections.byMethod')}
                items={r.payments.byMethod.map((m) => ({
                  key: m.method,
                  label: maybe(`payments.methods.${m.method}`, m.method),
                  value: money(m.amount),
                  share: m.share,
                  detail: t('columns.methodDetail', {
                    count: m.count,
                    fees: money(m.fees),
                    net: money(m.net),
                  }),
                }))}
              />
              <Stats
                title={t('sections.shifts')}
                items={[
                  { label: t('kpis.cash.shifts'), value: int(r.cash.shifts) },
                  { label: t('kpis.cash.withDifference'), value: int(r.cash.withDifference) },
                  {
                    label: t('kpis.cash.difference'),
                    value: (
                      <span className={Number(r.cash.difference) < 0 ? 'text-danger' : ''}>
                        {money(r.cash.difference)}
                      </span>
                    ),
                  },
                  { label: t('kpis.cash.pendingApproval'), value: int(r.cash.pendingApproval) },
                  ...(r.payments.credited !== null
                    ? [{ label: t('kpis.cash.credited'), value: money(r.payments.credited) }]
                    : []),
                  ...(r.payments.pendingCredit !== null
                    ? [
                        {
                          label: t('kpis.cash.pendingCredit'),
                          value: money(r.payments.pendingCredit),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            <ReportTable
              title={t('sections.cashMovements')}
              description={t('hints.cash.movements')}
              rows={r.cash.byKind}
              rowKey={(k) => k.kind}
              columns={[
                {
                  key: 'kind',
                  label: t('columns.kind'),
                  render: (k) => maybe(`cash.kinds.${k.kind}`, k.kind),
                },
                {
                  key: 'count',
                  label: t('columns.count'),
                  align: 'right',
                  render: (k) => int(k.count),
                },
                {
                  key: 'amount',
                  label: t('columns.amount'),
                  align: 'right',
                  render: (k) => money(k.amount),
                },
              ]}
            />
          </>
        );
      }}
    </ReportShell>
  );
}

// ── Finanzas ─────────────────────────────────────────────────────────────────────

export function FinanceReportPage() {
  const report = useReport<FinanceReport>('finance');
  return (
    <ReportShell area="finance" report={report}>
      {(r) => <FinanceBody r={r} />}
    </ReportShell>
  );
}

function FinanceBody({ r }: { r: FinanceReport }) {
  const t = useTranslations('reports');
  const value = useValue();
  const { can } = useSession();
  const period = usePeriodLabel(r.meta.groupBy);
  const cur = r.meta.currency;
  const money = (v: number | string) => value(v, 'money', cur);
  const cats = (rows: FinanceReport['expensesByCategory']) =>
    rows.map((c) => ({
      key: c.id ?? 'none',
      label: c.id ? c.name : t('columns.noCategory'),
      value: money(c.amount),
      share: c.share,
    }));
  const obligations = can('finance.view') ? '/finance/obligations' : undefined;
  return (
    <>
      <KpiGrid>
        <KpiCard label={t('kpis.finance.expenses')} kpi={r.kpis.expenses} currency={cur} inverse />
        <KpiCard
          label={t('kpis.finance.incomes')}
          hint={t('hints.finance.incomes')}
          kpi={r.kpis.incomes}
          currency={cur}
        />
        <KpiCard label={t('kpis.finance.paid')} kpi={r.kpis.paid} currency={cur} />
      </KpiGrid>
      <TrendChart
        title={t('sections.series')}
        periods={r.series.map((p) => p.period)}
        series={(['expenses', 'incomes', 'paid'] as const).map((k) => ({
          key: k,
          label: t(`kpis.finance.${k}`),
          values: r.series.map((p) => Number(p[k])),
        }))}
        formatValue={money}
        formatAxis={(v) => value(v, 'compact', cur)}
        formatPeriod={period}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <BarList title={t('sections.expensesByCategory')} items={cats(r.expensesByCategory)} />
        <BarList title={t('sections.incomesByCategory')} items={cats(r.incomesByCategory)} />
      </div>
      <div>
        <h2 className="mb-1 text-lg font-semibold">{t('sections.obligations')}</h2>
        <p className="text-ink-3 mb-3 text-xs">{t('hints.finance.obligations')}</p>
        <KpiGrid>
          {(['payable', 'payableOverdue', 'receivable', 'receivableOverdue'] as const).map((k) => (
            <KpiCard
              key={k}
              label={t(`kpis.finance.${k}`)}
              kpi={plain(r.obligations[k])}
              currency={cur}
              href={obligations}
            />
          ))}
        </KpiGrid>
      </div>
    </>
  );
}
