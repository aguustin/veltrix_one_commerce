'use client';

import { REPORT_MIN_SCOPE, type Kpi, type ReportArea, type ReportMeta } from '@commerce/contracts';
import {
  Banner,
  Button,
  Card,
  Field,
  Input,
  Menu,
  MenuItem,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Switch,
  cn,
} from '@commerce/ui';
import { useQuery } from '@tanstack/react-query';
import { Download, Table2, LineChart as LineIcon, TrendingDown, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { SectionNav } from '@/components/section-nav';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';

// ── Alcance ──────────────────────────────────────────────────────────────────────

const RANK = { none: 0, own: 1, branch: 2, org: 3 } as const;

/** Si el alcance de `reports.view` alcanza para el área (la API lo vuelve a validar). */
export function useReportAccess() {
  const { access } = useSession();
  const scope = (access.permissions['reports.view'] ?? 'none') as keyof typeof RANK;
  return {
    scope,
    canView: (area: ReportArea) => RANK[scope] >= RANK[REPORT_MIN_SCOPE[area]],
    canExport: (access.permissions['reports.export'] ?? 'none') !== 'none',
  };
}

const AREAS: { id: ReportArea; href: string }[] = [
  { id: 'dashboard', href: '/reports' },
  { id: 'sales', href: '/reports/sales' },
  { id: 'products', href: '/reports/products' },
  { id: 'customers', href: '/reports/customers' },
  { id: 'inventory', href: '/reports/inventory' },
  { id: 'purchasing', href: '/reports/purchasing' },
  { id: 'cash', href: '/reports/cash' },
  { id: 'finance', href: '/reports/finance' },
];

/** Las pestañas conservan el período y la sucursal elegidos. */
export function ReportsNav() {
  const { canView } = useReportAccess();
  const params = useSearchParams();
  const keep = new URLSearchParams();
  for (const k of ['period', 'from', 'to', 'compare', 'branchId']) {
    const v = params.get(k);
    if (v) keep.set(k, v);
  }
  const qs = keep.size ? `?${keep.toString()}` : '';
  return <SectionNav ns="reports.tabs" tabs={AREAS.filter((a) => canView(a.id))} query={qs} />;
}

// ── Filtros ──────────────────────────────────────────────────────────────────────

export const PERIODS = [
  'today',
  '7d',
  '30d',
  'month',
  'last_month',
  'quarter',
  'year',
  'custom',
] as const;
export type Period = (typeof PERIODS)[number];

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Rango de un período rápido, con la fecha local del navegador. */
export function periodRange(period: Period, today = new Date()): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const back = (days: number) => new Date(y, m, today.getDate() - days);
  switch (period) {
    case 'today':
      return { from: iso(today), to: iso(today) };
    case '7d':
      return { from: iso(back(6)), to: iso(today) };
    case 'month':
      return { from: iso(new Date(y, m, 1)), to: iso(today) };
    case 'last_month':
      return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case 'quarter':
      return { from: iso(new Date(y, m - (m % 3), 1)), to: iso(today) };
    case 'year':
      return { from: iso(new Date(y, 0, 1)), to: iso(today) };
    default:
      return { from: iso(back(29)), to: iso(today) };
  }
}

export interface ReportFilters {
  period: Period;
  from: string;
  to: string;
  compare: 'previous' | 'year' | 'none';
  branchId: string;
  currency: string;
  groupBy: '' | 'day' | 'week' | 'month';
  /** Parámetros propios de cada área (orden, depósito, días). */
  extra: Record<string, string>;
}

/** `convert`: suma todas las monedas en la base con las cotizaciones de Finanzas (P07). */
const EXTRA = ['sort', 'warehouseId', 'idleDays', 'convert'];

/** Filtros en la URL: se pueden compartir y sobreviven a recargar la página. */
export function useReportFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo<ReportFilters>(() => {
    const raw = params.get('period') as Period | null;
    const period: Period = raw && PERIODS.includes(raw) ? raw : '30d';
    const range =
      period === 'custom' && params.get('from') && params.get('to')
        ? { from: params.get('from')!, to: params.get('to')! }
        : periodRange(period === 'custom' ? '30d' : period);
    const compare = params.get('compare');
    const groupBy = params.get('groupBy');
    return {
      period,
      ...range,
      compare: compare === 'year' || compare === 'none' ? compare : 'previous',
      branchId: params.get('branchId') ?? '',
      currency: params.get('currency') ?? '',
      groupBy: groupBy === 'day' || groupBy === 'week' || groupBy === 'month' ? groupBy : '',
      extra: Object.fromEntries(EXTRA.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : []))),
    };
  }, [params]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const query = useMemo(() => {
    const q = new URLSearchParams({ from: filters.from, to: filters.to, compare: filters.compare });
    if (filters.branchId) q.set('branchId', filters.branchId);
    if (filters.currency) q.set('currency', filters.currency);
    if (filters.groupBy) q.set('groupBy', filters.groupBy);
    for (const [k, v] of Object.entries(filters.extra)) q.set(k, v);
    return q.toString();
  }, [filters]);

  return { filters, set, query };
}

/** Carga un reporte con los filtros de la URL. Conserva el anterior mientras llega el nuevo. */
export function useReport<T>(area: Exclude<ReportArea, 'dashboard'> | 'dashboard') {
  const { filters, set, query } = useReportFilters();
  const result = useQuery({
    queryKey: ['reports', area, query],
    queryFn: () => api<T>(`reports/${area}?${query}`),
    placeholderData: (p) => p,
  });
  return { ...result, filters, set, query };
}

export function FilterBar({
  area,
  meta,
  filters,
  set,
  query,
  groupBy = true,
  compare = true,
  period = true,
  children,
}: {
  area: ReportArea;
  meta?: ReportMeta;
  filters: ReportFilters;
  set: (patch: Record<string, string | null>) => void;
  query: string;
  groupBy?: boolean;
  compare?: boolean;
  /** Sin período: reportes que muestran el estado actual (inventario). */
  period?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('reports.filters');
  const { branches } = useActiveBranch();
  const { canExport } = useReportAccess();
  const currencies = meta?.currencies ?? [];
  const base = meta?.baseCurrency ?? null;
  const converted = filters.extra.convert === 'true';
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      {period ? (
        <Field label={t('period')} className="w-44">
          <Select
            value={filters.period}
            onChange={(e) => {
              const period = e.target.value as Period;
              set(
                period === 'custom'
                  ? { period, from: filters.from, to: filters.to }
                  : { period, from: null, to: null },
              );
            }}
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`periods.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {period && filters.period === 'custom' ? (
        <>
          <Field label={t('from')} className="w-40">
            <Input
              type="date"
              value={filters.from}
              max={filters.to}
              onChange={(e) => e.target.value && set({ from: e.target.value })}
            />
          </Field>
          <Field label={t('to')} className="w-40">
            <Input
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => e.target.value && set({ to: e.target.value })}
            />
          </Field>
        </>
      ) : null}
      {compare ? (
        <Field label={t('compare')} className="w-48">
          <Select value={filters.compare} onChange={(e) => set({ compare: e.target.value })}>
            {(['previous', 'year', 'none'] as const).map((c) => (
              <option key={c} value={c}>
                {t(`compares.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {branches.length > 1 || filters.branchId ? (
        <Field label={t('branch')} className="w-48">
          <Select value={filters.branchId} onChange={(e) => set({ branchId: e.target.value })}>
            <option value="">{t('allBranches')}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {!converted && (currencies.length > 1 || (filters.currency && currencies.length)) ? (
        <Field label={t('currency')} className="w-28">
          <Select
            value={filters.currency || meta?.currency || ''}
            onChange={(e) => set({ currency: e.target.value })}
          >
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {base && (converted || currencies.length > 1) ? (
        <Field label={t('convert', { base })} hint={t('convertHint', { base })} className="w-56">
          <Switch
            checked={converted}
            aria-label={t('convert', { base })}
            onCheckedChange={(on) => set({ convert: on ? 'true' : null, currency: null })}
          />
        </Field>
      ) : null}
      {groupBy ? (
        <Field label={t('groupBy')} className="w-36">
          <Select value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
            {(['', 'day', 'week', 'month'] as const).map((g) => (
              <option key={g} value={g}>
                {t(`groups.${g || 'auto'}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {children}
      {canExport && area !== 'dashboard' ? (
        <div className="ml-auto">
          <Menu
            trigger={
              <Button icon={Download} aria-label={t('export')}>
                {t('export')}
              </Button>
            }
          >
            {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
              <MenuItem key={f} asChild>
                <a href={`/api/reports/${area}/export?${query}&format=${f}`} download>
                  {t(`formats.${f}`)}
                </a>
              </MenuItem>
            ))}
          </Menu>
        </div>
      ) : null}
    </div>
  );
}

export interface ReportState<T> {
  data: T | undefined;
  error: Error | null;
  isPlaceholderData: boolean;
  refetch: () => unknown;
  filters: ReportFilters;
  set: (patch: Record<string, string | null>) => void;
  query: string;
}

/** Encabezado, filtros y estados de carga comunes a cada reporte. */
export function ReportShell<T extends { meta: ReportMeta }>({
  area,
  report,
  groupBy,
  compare,
  snapshot = false,
  filtersExtra,
  children,
}: {
  area: ReportArea;
  report: ReportState<T>;
  groupBy?: boolean;
  compare?: boolean;
  /** Estado actual, sin período ni comparación. */
  snapshot?: boolean;
  filtersExtra?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations('reports');
  const format = useFormat();
  const meta = report.data?.meta;
  return (
    <>
      <PageHeader title={t(`areas.${area}`)} description={t(`descriptions.${area}`)} />
      <FilterBar
        area={area}
        meta={meta}
        filters={report.filters}
        set={report.set}
        query={report.query}
        groupBy={snapshot ? false : groupBy}
        compare={snapshot ? false : compare}
        period={!snapshot}
      >
        {filtersExtra}
      </FilterBar>
      {report.error ? (
        <LoadError error={report.error} retry={report.refetch} />
      ) : !report.data ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <div className={cn('flex flex-col gap-6', report.isPlaceholderData && 'opacity-60')}>
          <p className="text-ink-3 -mt-3 text-xs">
            {snapshot
              ? t('meta.snapshot', { date: format.dateTime(meta!.generatedAt) })
              : t('meta.range', { from: format.day(meta!.from), to: format.day(meta!.to) })}
            {!snapshot && compare !== false && meta!.compareFrom && meta!.compareTo
              ? ` · ${t('meta.compare', { from: format.day(meta!.compareFrom), to: format.day(meta!.compareTo) })}`
              : ''}
            {meta!.scope === 'own' ? ` · ${t('meta.own')}` : ''}
            {meta!.currency ? ` · ${meta!.currency}` : ''}
          </p>
          {meta!.converted ? <ConversionNote meta={meta!} /> : null}
          {children(report.data)}
        </div>
      )}
    </>
  );
}

/** Con qué cotizaciones se convirtió y qué monedas quedaron sin cubrir en el período (P07). */
function ConversionNote({ meta }: { meta: ReportMeta }) {
  const t = useTranslations('reports.conversion');
  const format = useFormat();
  const { can } = useSession();
  const base = meta.baseCurrency ?? '';
  const missing = meta.conversion.filter((c) => !c.firstRateDate || c.firstRateDate > meta.from);
  return (
    <Banner
      tone={missing.length ? 'warn' : 'info'}
      action={
        can('finance.rates.manage') ? (
          <Link href="/finance/rates" className="text-accent-ink text-sm font-medium">
            {t('manage')}
          </Link>
        ) : null
      }
    >
      <p className="font-medium">{t('title', { base })}</p>
      <p className="text-ink-2 text-xs">{t('body')}</p>
      {meta.conversion.length ? (
        <ul className="text-ink-2 mt-1 text-xs">
          {meta.conversion.map((c) => (
            <li key={c.currency}>
              {!c.firstRateDate
                ? t('noRate', { currency: c.currency })
                : c.firstRateDate > meta.from
                  ? t('noRateBefore', { currency: c.currency, date: format.day(c.firstRateDate) })
                  : c.rate && c.rateDate
                    ? t('current', {
                        currency: c.currency,
                        rate: format.number(Number(c.rate)),
                        base,
                        date: format.day(c.rateDate),
                      })
                    : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Banner>
  );
}

// ── Indicadores ──────────────────────────────────────────────────────────────────

export type KpiFormat = 'money' | 'compact' | 'int' | 'qty' | 'percent' | 'ratio';

export function useValue() {
  const format = useFormat();
  return (value: string | number | null, kind: KpiFormat, currency: string | null) => {
    if (value === null) return '—';
    const n = Number(value);
    switch (kind) {
      case 'money':
        return format.money(n, currency);
      case 'compact':
        return format.money(n, currency, true);
      case 'percent':
        return format.percent(n * 100);
      case 'ratio':
        return format.number(Math.round(n * 100) / 100);
      default:
        return format.number(n);
    }
  };
}

/** Indicador con su variación. `inverse`: bajar es bueno (gastos, devoluciones). */
export function KpiCard({
  label,
  hint,
  kpi,
  kind = 'money',
  currency,
  inverse = false,
  href,
}: {
  label: string;
  hint?: string;
  kpi: Kpi | null;
  kind?: KpiFormat;
  currency: string | null;
  inverse?: boolean;
  href?: string;
}) {
  const t = useTranslations('reports');
  const value = useValue();
  const format = useFormat();
  const change = kpi?.change ?? null;
  const good = change === null || change === 0 ? null : change > 0 !== inverse;
  const body = (
    <div
      className={cn(
        'border-line-strong bg-surface h-full rounded-md border p-4',
        href && 'hover:border-accent',
      )}
    >
      <p className="text-ink-2 text-sm" title={hint}>
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold tabular-nums">
        {kpi ? value(kpi.value, kind, currency) : '—'}
      </p>
      {kpi && kpi.previous !== null ? (
        <p className="text-ink-3 mt-1 flex flex-wrap items-center gap-1 text-xs tabular-nums">
          {change !== null ? (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 font-medium',
                good === true && 'text-ok',
                good === false && 'text-danger',
              )}
            >
              {change > 0 ? (
                <TrendingUp size={14} aria-hidden />
              ) : change < 0 ? (
                <TrendingDown size={14} aria-hidden />
              ) : null}
              {change > 0 ? '+' : ''}
              {format.percent(change * 100)}
            </span>
          ) : null}
          <span>{t('kpi.previous', { value: value(kpi.previous, kind, currency) })}</span>
        </p>
      ) : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

// ── Gráficos ─────────────────────────────────────────────────────────────────────
// Una sola serie usa el acento; la comparación va en gris punteado. Con varias series se usan
// los tres primeros colores categóricos validados (dataviz, palette.md) y se muestra leyenda.

const SERIES_COLORS = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)'];
const VIZ_STYLE = `
.viz-root { --viz-1: #257de0; --viz-2: #f47230; --viz-3: #00b894; --viz-compare: var(--ink-3); }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root { --viz-1: #338ced; --viz-2: #e76624; --viz-3: #00a888; }
}
:root[data-theme="dark"] .viz-root { --viz-1: #338ced; --viz-2: #e76624; --viz-3: #00a888; }
`;

export interface ChartSeries {
  key: string;
  label: string;
  values: (number | null)[];
  /** Serie de comparación: gris punteado. */
  compare?: boolean;
}

const W = 960;
const H = 280;
const PAD = { top: 12, right: 16, bottom: 28, left: 84 };

const niceMax = (max: number) => {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  const f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};

/**
 * Evolución por período: línea de 2px con cruz y tooltip al pasar el mouse, y vista de tabla
 * accesible. Las etiquetas del eje muestran el inicio de cada período.
 */
export function TrendChart({
  title,
  periods,
  series,
  formatValue,
  formatAxis = formatValue,
  formatPeriod,
}: {
  title: string;
  periods: string[];
  series: ChartSeries[];
  formatValue: (v: number) => string;
  /** Etiquetas del eje: por lo general, importes compactos. */
  formatAxis?: (v: number) => string;
  formatPeriod: (period: string) => string;
}) {
  const t = useTranslations('reports.chart');
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [hover, setHover] = useState<number | null>(null);
  const main = series.filter((s) => !s.compare);
  const colorOf = (s: ChartSeries) =>
    s.compare
      ? 'var(--viz-compare)'
      : main.length === 1
        ? 'var(--accent)'
        : SERIES_COLORS[main.indexOf(s)]!;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const min = Math.min(0, ...all);
  const max = niceMax(Math.max(0, ...all));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) =>
    PAD.left + (periods.length <= 1 ? iw / 2 : (i / (periods.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - ((v - min) / (max - min || 1)) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f);
  const labelEvery = Math.max(1, Math.ceil(periods.length / 8));
  const path = (values: (number | null)[]) =>
    values
      .map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
      .reduce<string[]>((acc, p, i) => {
        if (p === null) return acc;
        acc.push(`${i === 0 || values[i - 1] === null ? 'M' : 'L'}${p}`);
        return acc;
      }, [])
      .join(' ');
  return (
    <Card
      title={title}
      action={
        <Segmented
          label={t('view')}
          value={view}
          onChange={setView}
          options={[
            { value: 'chart', label: t('chart'), icon: LineIcon },
            { value: 'table', label: t('table'), icon: Table2 },
          ]}
        />
      }
    >
      <style>{VIZ_STYLE}</style>
      <div className="viz-root">
        {series.length > 1 ? (
          <ul className="text-ink-2 mb-2 flex flex-wrap gap-4 text-xs">
            {series.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <svg width="16" height="8" aria-hidden>
                  <line
                    x1="0"
                    y1="4"
                    x2="16"
                    y2="4"
                    stroke={colorOf(s)}
                    strokeWidth="2"
                    strokeDasharray={s.compare ? '4 3' : undefined}
                  />
                </svg>
                {s.label}
              </li>
            ))}
          </ul>
        ) : null}
        {!periods.length ? (
          <p className="text-ink-3 py-8 text-center text-sm">{t('empty')}</p>
        ) : view === 'table' ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr className="text-ink-3 border-line border-b text-left text-xs">
                  <th className="py-2 pr-3 font-medium">{t('period')}</th>
                  {series.map((s) => (
                    <th key={s.key} className="py-2 pr-3 text-right font-medium">
                      {s.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.map((p, i) => (
                  <tr key={p} className="border-line border-b last:border-0">
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                      {formatPeriod(p)}
                    </th>
                    {series.map((s) => (
                      <td key={s.key} className="py-1.5 pr-3 text-right tabular-nums">
                        {s.values[i] === null ? '—' : formatValue(s.values[i]!)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="relative">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-auto w-full"
              role="img"
              aria-label={title}
              onMouseLeave={() => setHover(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const px = ((e.clientX - rect.left) / rect.width) * W;
                const i =
                  periods.length <= 1
                    ? 0
                    : Math.round(((px - PAD.left) / iw) * (periods.length - 1));
                setHover(Math.min(periods.length - 1, Math.max(0, i)));
              }}
            >
              {ticks.map((v) => (
                <g key={v}>
                  <line
                    x1={PAD.left}
                    x2={W - PAD.right}
                    y1={y(v)}
                    y2={y(v)}
                    stroke="var(--line)"
                    strokeWidth="1"
                  />
                  <text
                    x={PAD.left - 8}
                    y={y(v)}
                    textAnchor="end"
                    dominantBaseline="middle"
                    fontSize="11"
                    fill="var(--ink-3)"
                  >
                    {formatAxis(v)}
                  </text>
                </g>
              ))}
              {periods.map((p, i) =>
                i % labelEvery === 0 ? (
                  <text
                    key={p}
                    x={x(i)}
                    y={H - 8}
                    textAnchor="middle"
                    fontSize="11"
                    fill="var(--ink-3)"
                  >
                    {formatPeriod(p)}
                  </text>
                ) : null,
              )}
              {hover !== null ? (
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={PAD.top}
                  y2={PAD.top + ih}
                  stroke="var(--line-strong)"
                  strokeWidth="1"
                />
              ) : null}
              {[...series].reverse().map((s) => (
                <path
                  key={s.key}
                  d={path(s.values)}
                  fill="none"
                  stroke={colorOf(s)}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={s.compare ? '5 4' : undefined}
                />
              ))}
              {periods.length === 1 || hover !== null
                ? series.map((s) => {
                    const i = hover ?? 0;
                    const v = s.values[i];
                    return v === null || v === undefined ? null : (
                      <circle
                        key={s.key}
                        cx={x(i)}
                        cy={y(v)}
                        r="4"
                        fill={colorOf(s)}
                        stroke="var(--surface)"
                        strokeWidth="2"
                      />
                    );
                  })
                : null}
            </svg>
            {hover !== null ? (
              <div
                className="border-line-strong bg-raised shadow-menu pointer-events-none absolute top-2 z-10 min-w-40 rounded-md border px-3 py-2 text-xs"
                style={
                  x(hover) > W / 2
                    ? { right: `${((W - x(hover)) / W) * 100 + 2}%` }
                    : { left: `${(x(hover) / W) * 100 + 2}%` }
                }
              >
                <p className="mb-1 font-medium">{formatPeriod(periods[hover]!)}</p>
                {series.map((s) => (
                  <p key={s.key} className="flex items-center justify-between gap-3">
                    <span className="text-ink-2 flex items-center gap-1.5">
                      <span
                        className="inline-block h-0.5 w-3"
                        style={{ background: colorOf(s) }}
                        aria-hidden
                      />
                      {s.label}
                    </span>
                    <span className="tabular-nums">
                      {s.values[hover] === null ? '—' : formatValue(s.values[hover]!)}
                    </span>
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Etiqueta del período según la agrupación (día, semana o mes). */
export function usePeriodLabel(groupBy: ReportMeta['groupBy']) {
  const format = useFormat();
  const t = useTranslations('reports.chart');
  return (period: string) => {
    const d = new Date(`${period}T00:00:00Z`);
    if (groupBy === 'month')
      return new Intl.DateTimeFormat(format.locale, {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      }).format(d);
    const short = new Intl.DateTimeFormat(format.locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(d);
    return groupBy === 'week' ? t('weekOf', { date: short }) : short;
  };
}

/**
 * Barras horizontales para repartos (participación sobre el total). Una sola serie con el acento,
 * el valor siempre visible como texto: no depende del color.
 */
export function BarList({
  title,
  items,
  empty,
}: {
  title: string;
  items: { key: string; label: ReactNode; value: string; share: number; detail?: string }[];
  empty?: string;
}) {
  const t = useTranslations('reports.chart');
  const format = useFormat();
  const top = Math.max(0, ...items.map((i) => i.share));
  return (
    <Card title={title}>
      {!items.length ? (
        <p className="text-ink-3 text-sm">{empty ?? t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((i) => (
            <li key={i.key} title={i.detail}>
              <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{i.label}</span>
                <span className="shrink-0 tabular-nums">
                  {i.value}
                  <span className="text-ink-3 ml-2 text-xs">{format.percent(i.share * 100)}</span>
                </span>
              </div>
              <div className="bg-muted h-2 rounded-full" aria-hidden>
                <div
                  className="bg-accent h-2 rounded-full"
                  style={{ width: `${top ? Math.max(1, (i.share / top) * 100) : 0}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ── Tablas ───────────────────────────────────────────────────────────────────────

export interface Column<T> {
  key: string;
  label: string;
  align?: 'right';
  render: (row: T) => ReactNode;
}

export function ReportTable<T>({
  title,
  description,
  columns,
  rows,
  rowKey,
  empty,
  action,
}: {
  title: string;
  description?: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: string;
  action?: ReactNode;
}) {
  const t = useTranslations('reports.chart');
  return (
    <Card title={title} description={description} action={action}>
      {!rows.length ? (
        <p className="text-ink-3 text-sm">{empty ?? t('empty')}</p>
      ) : (
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{title}</caption>
            <thead className="bg-surface sticky top-0">
              <tr className="text-ink-3 border-line border-b text-left text-xs">
                {columns.map((c) => (
                  <th
                    key={c.key}
                    className={cn('py-2 pr-3 font-medium', c.align === 'right' && 'text-right')}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={rowKey(r)} className="border-line border-b last:border-0">
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn('py-2 pr-3', c.align === 'right' && 'text-right tabular-nums')}
                    >
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Enlace a la operación de origen sólo si el permiso del módulo lo permite. */
export function SourceLink({
  href,
  allowed,
  children,
}: {
  href: string;
  allowed: boolean;
  children: ReactNode;
}) {
  return allowed ? (
    <Link href={href} className="hover:text-accent-ink underline-offset-2 hover:underline">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}
