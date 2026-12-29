'use client';

import type { DashboardDto, DashboardWidget } from '@commerce/contracts';
import { Badge, Button, Card, Checkbox, Dialog, IconButton, toast } from '@commerce/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, LayoutGrid } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useMaybe } from './commercial';
import {
  BarList,
  KpiCard,
  ReportShell,
  ReportTable,
  TrendChart,
  usePeriodLabel,
  useReport,
  useValue,
} from './common';

const KPI_WIDGETS = [
  'sales',
  'tickets',
  'average_ticket',
  'units',
  'collections',
  'margin',
  'stock_value',
] as const;

/** Tablero personal: cada persona elige qué ver y en qué orden. */
export function DashboardPage() {
  const report = useReport<DashboardDto>('dashboard');
  const t = useTranslations('reports.dashboard');
  const [editing, setEditing] = useState(false);
  return (
    <>
      <ReportShell area="dashboard" report={report}>
        {(d) => (
          <>
            <Body d={d} />
            <div>
              <Button icon={LayoutGrid} onClick={() => setEditing(true)}>
                {t('customize')}
              </Button>
            </div>
            {editing ? <WidgetsDialog d={d} onClose={() => setEditing(false)} /> : null}
          </>
        )}
      </ReportShell>
    </>
  );
}

function Body({ d }: { d: DashboardDto }) {
  const t = useTranslations('reports');
  const value = useValue();
  const maybe = useMaybe();
  const period = usePeriodLabel(d.meta.groupBy);
  const cur = d.meta.currency;
  const money = (v: number | string) => value(v, 'money', cur);
  const kpis = d.widgets.filter((w): w is (typeof KPI_WIDGETS)[number] =>
    (KPI_WIDGETS as readonly string[]).includes(w),
  );
  const blocks = d.widgets.filter((w) => !(KPI_WIDGETS as readonly string[]).includes(w));
  const kpiCard = (w: (typeof KPI_WIDGETS)[number]) => {
    const label = t(`dashboard.widgets.${w}`);
    switch (w) {
      case 'sales':
        return (
          <KpiCard key={w} label={label} kpi={d.kpis.sales} currency={cur} href="/reports/sales" />
        );
      case 'tickets':
        return <KpiCard key={w} label={label} kpi={d.kpis.tickets} kind="int" currency={cur} />;
      case 'average_ticket':
        return <KpiCard key={w} label={label} kpi={d.kpis.averageTicket} currency={cur} />;
      case 'units':
        return <KpiCard key={w} label={label} kpi={d.kpis.units} kind="qty" currency={cur} />;
      case 'collections':
        return (
          <KpiCard
            key={w}
            label={label}
            hint={t('hints.cash.total')}
            kpi={d.kpis.collections}
            currency={cur}
            href="/reports/cash"
          />
        );
      case 'margin':
        return (
          <KpiCard
            key={w}
            label={label}
            kpi={d.kpis.margin}
            currency={cur}
            href="/reports/products"
          />
        );
      case 'stock_value':
        return (
          <KpiCard
            key={w}
            label={label}
            kpi={
              d.kpis.stockValue === null
                ? null
                : { value: d.kpis.stockValue, previous: null, change: null }
            }
            currency={d.meta.baseCurrency}
            href="/reports/inventory"
          />
        );
    }
  };
  return (
    <>
      {kpis.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{kpis.map(kpiCard)}</div>
      ) : null}
      {blocks.map((w) => {
        switch (w) {
          case 'sales_trend':
            return (
              <TrendChart
                key={w}
                title={t('dashboard.widgets.sales_trend')}
                periods={d.series.map((p) => p.period)}
                series={[
                  {
                    key: 'value',
                    label: t('series.current'),
                    values: d.series.map((p) => Number(p.value)),
                  },
                  ...(d.meta.compareFrom
                    ? [
                        {
                          key: 'compare',
                          label: t('series.compare'),
                          compare: true,
                          values: d.series.map((p) =>
                            p.compare === null ? null : Number(p.compare),
                          ),
                        },
                      ]
                    : []),
                ]}
                formatValue={money}
                formatAxis={(v) => value(v, 'compact', cur)}
                formatPeriod={period}
              />
            );
          case 'top_products':
            return (
              <ReportTable
                key={w}
                title={t('dashboard.widgets.top_products')}
                rows={d.topProducts}
                rowKey={(p) => p.variantId}
                action={
                  <Link href="/reports/products" className="text-accent-ink text-sm">
                    {t('dashboard.seeAll')}
                  </Link>
                }
                columns={[
                  { key: 'product', label: t('columns.product'), render: (p) => p.name },
                  {
                    key: 'units',
                    label: t('columns.units'),
                    align: 'right',
                    render: (p) => value(p.units, 'qty', cur),
                  },
                  {
                    key: 'net',
                    label: t('columns.net'),
                    align: 'right',
                    render: (p) => money(p.net),
                  },
                ]}
              />
            );
          case 'payment_methods':
            return (
              <BarList
                key={w}
                title={t('dashboard.widgets.payment_methods')}
                items={d.paymentMethods.map((m) => ({
                  key: m.method,
                  label: maybe(`payments.methods.${m.method}`, m.method),
                  value: money(m.amount),
                  share: m.share,
                }))}
              />
            );
          case 'alerts':
            return (
              <Card key={w} title={t('dashboard.widgets.alerts')}>
                {!d.alerts.length ? (
                  <p className="text-ink-3 text-sm">{t('dashboard.noAlerts')}</p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {d.alerts.map((a) => (
                      <li key={a.type}>
                        <Link
                          href={a.href}
                          className="border-line hover:border-accent flex items-center justify-between gap-3 rounded-md border p-3 text-sm"
                        >
                          <span>{t(`dashboard.alerts.${a.type}`)}</span>
                          <Badge tone="warn">{a.count}</Badge>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

function WidgetsDialog({ d, onClose }: { d: DashboardDto; onClose: () => void }) {
  const t = useTranslations('reports.dashboard');
  const tc = useTranslations();
  const qc = useQueryClient();
  const { showError } = useErrors();
  const [chosen, setChosen] = useState<DashboardWidget[]>(d.widgets);
  const order = [...chosen, ...d.available.filter((w) => !chosen.includes(w))];
  const save = useMutation({
    mutationFn: (widgets: DashboardWidget[]) =>
      api('reports/dashboard', { method: 'PATCH', body: { widgets } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['reports', 'dashboard'] });
      toast({ title: t('saved') });
      onClose();
    },
    onError: showError,
  });
  const move = (w: DashboardWidget, by: -1 | 1) => {
    const i = chosen.indexOf(w);
    const j = i + by;
    if (i < 0 || j < 0 || j >= chosen.length) return;
    const next = [...chosen];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setChosen(next);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('customize')}
      description={t('customizeHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={() => save.mutate([])} disabled={save.isPending}>
            {t('reset')}
          </Button>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(chosen)}>
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-1">
        {order.map((w) => {
          const on = chosen.includes(w);
          const i = chosen.indexOf(w);
          return (
            <li key={w} className="border-line flex items-center gap-3 rounded-md border px-3 py-2">
              <label className="flex flex-1 items-center gap-2 text-sm">
                <Checkbox
                  checked={on}
                  onCheckedChange={(v) =>
                    setChosen(v ? [...chosen, w] : chosen.filter((x) => x !== w))
                  }
                />
                {t(`widgets.${w}`)}
              </label>
              <IconButton
                icon={ArrowUp}
                label={t('moveUp')}
                size="sm"
                disabled={!on || i === 0}
                onClick={() => move(w, -1)}
              />
              <IconButton
                icon={ArrowDown}
                label={t('moveDown')}
                size="sm"
                disabled={!on || i === chosen.length - 1}
                onClick={() => move(w, 1)}
              />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
