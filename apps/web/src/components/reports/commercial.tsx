'use client';

import type { CustomersReport, ProductsReport, SalesReport } from '@commerce/contracts';
import { Badge, Field, Select } from '@commerce/ui';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { useFormat } from '@/lib/use-format';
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
  type KpiFormat,
} from './common';

/** Etiqueta traducida si existe; si no, el valor tal cual. */
export function useMaybe() {
  const t = useTranslations();
  return (key: string, fallback: string) => (t.has(key) ? t(key) : fallback);
}

const plain = (value: string | null) => ({ value: value ?? '0', previous: null, change: null });

// ── Ventas ───────────────────────────────────────────────────────────────────────

const SALES_KPIS: { key: keyof SalesReport['kpis']; kind: KpiFormat; inverse?: boolean }[] = [
  { key: 'total', kind: 'money' },
  { key: 'net', kind: 'money' },
  { key: 'count', kind: 'int' },
  { key: 'averageTicket', kind: 'money' },
  { key: 'units', kind: 'qty' },
  { key: 'discounts', kind: 'money', inverse: true },
  { key: 'returns', kind: 'money', inverse: true },
  { key: 'netOfReturns', kind: 'money' },
];

export function SalesReportPage() {
  const report = useReport<SalesReport>('sales');
  return (
    <ReportShell area="sales" report={report}>
      {(r) => <SalesBody r={r} />}
    </ReportShell>
  );
}

function SalesBody({ r }: { r: SalesReport }) {
  const t = useTranslations('reports');
  const maybe = useMaybe();
  const value = useValue();
  const cur = r.meta.currency;
  const period = usePeriodLabel(r.meta.groupBy);
  const money = (v: number) => value(v, 'money', cur);
  return (
    <>
      <KpiGrid>
        {SALES_KPIS.map((k) => (
          <KpiCard
            key={k.key}
            label={t(`kpis.sales.${k.key}`)}
            hint={t.has(`hints.sales.${k.key}`) ? t(`hints.sales.${k.key}`) : undefined}
            kpi={r.kpis[k.key]}
            kind={k.kind}
            currency={cur}
            inverse={k.inverse}
          />
        ))}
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
      <div className="grid gap-6 lg:grid-cols-2">
        <BarList
          title={t('sections.byBranch')}
          items={r.byBranch.map((b) => ({
            key: b.id,
            label: b.name,
            value: money(Number(b.total)),
            share: b.share,
            detail: t('columns.countValue', { count: b.count }),
          }))}
        />
        <BarList
          title={t('sections.byChannel')}
          items={r.byChannel.map((c) => ({
            key: c.channel,
            label: maybe(`organization.channels.${c.channel}`, c.channel),
            value: money(Number(c.total)),
            share: c.share,
            detail: t('columns.countValue', { count: c.count }),
          }))}
        />
      </div>
      <ReportTable
        title={t('sections.bySeller')}
        rows={r.bySeller}
        rowKey={(s) => s.id ?? 'none'}
        columns={[
          { key: 'seller', label: t('columns.seller'), render: (s) => s.name },
          {
            key: 'count',
            label: t('columns.count'),
            align: 'right',
            render: (s) => value(s.count, 'int', cur),
          },
          {
            key: 'total',
            label: t('columns.total'),
            align: 'right',
            render: (s) => money(Number(s.total)),
          },
          {
            key: 'avg',
            label: t('columns.averageTicket'),
            align: 'right',
            render: (s) => money(Number(s.averageTicket)),
          },
        ]}
      />
    </>
  );
}

// ── Productos ────────────────────────────────────────────────────────────────────

export function ProductsReportPage() {
  const report = useReport<ProductsReport>('products');
  const t = useTranslations('reports');
  const value = useValue();
  const format = useFormat();
  const { can } = useSession();
  const sort = report.filters.extra.sort ?? 'amount';
  return (
    <ReportShell
      area="products"
      report={report}
      groupBy={false}
      compare={false}
      filtersExtra={
        <Field label={t('filters.sort')} className="w-44">
          <Select value={sort} onChange={(e) => report.set({ sort: e.target.value })}>
            {(['amount', 'units', 'margin'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`filters.sorts.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      }
    >
      {(r) => {
        const cur = r.meta.currency;
        const money = (v: string | null) => (v === null ? '—' : value(v, 'money', cur));
        const pct = (v: number | null) => (v === null ? '—' : format.percent(v * 100));
        return (
          <>
            <KpiGrid>
              <KpiCard
                label={t('kpis.products.units')}
                kpi={plain(r.totals.units)}
                kind="qty"
                currency={cur}
              />
              <KpiCard label={t('kpis.products.net')} kpi={plain(r.totals.net)} currency={cur} />
              <KpiCard
                label={t('kpis.products.cost')}
                hint={t('hints.products.cost')}
                kpi={r.totals.cost === null ? null : plain(r.totals.cost)}
                currency={cur}
              />
              <KpiCard
                label={t('kpis.products.margin')}
                kpi={r.totals.margin === null ? null : plain(r.totals.margin)}
                currency={cur}
              />
            </KpiGrid>
            <p className="text-ink-3 -mt-3 text-xs">
              {r.totals.marginPercent !== null
                ? `${t('kpis.products.marginPercent')}: ${pct(r.totals.marginPercent)} · `
                : ''}
              {Number(r.totals.netWithoutCost) > 0
                ? t('hints.products.withoutCost', { amount: money(r.totals.netWithoutCost) })
                : t('hints.products.costMethod')}
            </p>
            <ReportTable
              title={t('sections.products')}
              rows={r.items}
              rowKey={(i) => i.variantId}
              columns={[
                {
                  key: 'product',
                  label: t('columns.product'),
                  render: (i) => (
                    <div className="min-w-48">
                      <SourceLink
                        href={`/catalog/products/${i.productId}`}
                        allowed={can('catalog.view')}
                      >
                        {i.name}
                      </SourceLink>
                      <p className="text-ink-3 text-xs">
                        {[i.sku, i.category].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'units',
                  label: t('columns.units'),
                  align: 'right',
                  render: (i) => (
                    <>
                      {value(i.units, 'qty', cur)}
                      {Number(i.returnedUnits) ? (
                        <p className="text-ink-3 text-xs">
                          {t('columns.returnedValue', {
                            value: value(i.returnedUnits, 'qty', cur),
                          })}
                        </p>
                      ) : null}
                    </>
                  ),
                },
                {
                  key: 'net',
                  label: t('columns.net'),
                  align: 'right',
                  render: (i) => money(i.net),
                },
                {
                  key: 'cost',
                  label: t('columns.cost'),
                  align: 'right',
                  render: (i) => money(i.cost),
                },
                {
                  key: 'margin',
                  label: t('columns.margin'),
                  align: 'right',
                  render: (i) => (
                    <>
                      <span className={Number(i.margin) < 0 ? 'text-danger' : ''}>
                        {money(i.margin)}
                      </span>
                      {i.marginPercent !== null ? (
                        <p className="text-ink-3 text-xs">{pct(i.marginPercent)}</p>
                      ) : null}
                    </>
                  ),
                },
                {
                  key: 'onHand',
                  label: t('columns.onHand'),
                  align: 'right',
                  render: (i) => value(i.onHand, 'qty', cur),
                },
                {
                  key: 'coverage',
                  label: t('columns.coverageDays'),
                  align: 'right',
                  render: (i) =>
                    i.coverageDays === null ? (
                      '—'
                    ) : i.coverageDays < 7 ? (
                      <Badge tone="warn">{t('columns.days', { days: i.coverageDays })}</Badge>
                    ) : (
                      t('columns.days', { days: i.coverageDays })
                    ),
                },
              ]}
            />
            <ReportTable
              title={t('sections.byCategory')}
              rows={r.byCategory}
              rowKey={(c) => c.id ?? 'none'}
              columns={[
                {
                  key: 'category',
                  label: t('columns.category'),
                  render: (c) => (c.id ? c.name : t('columns.noCategory')),
                },
                {
                  key: 'units',
                  label: t('columns.units'),
                  align: 'right',
                  render: (c) => value(c.units, 'qty', cur),
                },
                {
                  key: 'net',
                  label: t('columns.net'),
                  align: 'right',
                  render: (c) => money(c.net),
                },
                {
                  key: 'margin',
                  label: t('columns.margin'),
                  align: 'right',
                  render: (c) => money(c.margin),
                },
              ]}
            />
          </>
        );
      }}
    </ReportShell>
  );
}

// ── Clientes ─────────────────────────────────────────────────────────────────────

const CUSTOMER_KPIS: {
  key: keyof CustomersReport['kpis'];
  kind: KpiFormat;
  inverse?: boolean;
}[] = [
  { key: 'active', kind: 'int' },
  { key: 'new', kind: 'int' },
  { key: 'recurring', kind: 'int' },
  { key: 'frequency', kind: 'ratio' },
  { key: 'averageValue', kind: 'money' },
  { key: 'anonymousShare', kind: 'percent', inverse: true },
];

export function CustomersReportPage() {
  const report = useReport<CustomersReport>('customers');
  const t = useTranslations('reports');
  const value = useValue();
  const format = useFormat();
  const { can } = useSession();
  return (
    <ReportShell area="customers" report={report} groupBy={false}>
      {(r) => {
        const cur = r.meta.currency;
        const money = (v: string) => value(v, 'money', cur);
        const link = (c: { id: string; name: string }) => (
          <SourceLink href={`/customers/${c.id}`} allowed={can('customers.view')}>
            {c.name}
          </SourceLink>
        );
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {CUSTOMER_KPIS.map((k) => (
                <KpiCard
                  key={k.key}
                  label={t(`kpis.customers.${k.key}`)}
                  hint={t(`hints.customers.${k.key}`)}
                  kpi={r.kpis[k.key]}
                  kind={k.kind}
                  currency={cur}
                  inverse={k.inverse}
                />
              ))}
            </div>
            <ReportTable
              title={t('sections.topCustomers')}
              rows={r.top}
              rowKey={(c) => c.id}
              columns={[
                { key: 'customer', label: t('columns.customer'), render: link },
                {
                  key: 'count',
                  label: t('columns.count'),
                  align: 'right',
                  render: (c) => value(c.count, 'int', cur),
                },
                {
                  key: 'total',
                  label: t('columns.total'),
                  align: 'right',
                  render: (c) => money(c.total),
                },
                {
                  key: 'lastOn',
                  label: t('columns.lastOn'),
                  align: 'right',
                  render: (c) => (c.lastOn ? format.day(c.lastOn) : '—'),
                },
              ]}
            />
            {r.debt ? (
              <ReportTable
                title={t('sections.debt')}
                description={t('debtSummary', {
                  total: money(r.debt.total),
                  overdue: money(r.debt.overdue),
                })}
                rows={r.debt.customers}
                rowKey={(c) => c.id}
                columns={[
                  { key: 'customer', label: t('columns.customer'), render: link },
                  {
                    key: 'balance',
                    label: t('columns.balance'),
                    align: 'right',
                    render: (c) => money(c.balance),
                  },
                  {
                    key: 'overdue',
                    label: t('columns.overdue'),
                    align: 'right',
                    render: (c) =>
                      Number(c.overdue) ? (
                        <span className="text-danger">{money(c.overdue)}</span>
                      ) : (
                        '—'
                      ),
                  },
                  {
                    key: 'oldest',
                    label: t('columns.oldestDueOn'),
                    align: 'right',
                    render: (c) => (c.oldestDueOn ? format.day(c.oldestDueOn) : '—'),
                  },
                ]}
              />
            ) : null}
          </>
        );
      }}
    </ReportShell>
  );
}
