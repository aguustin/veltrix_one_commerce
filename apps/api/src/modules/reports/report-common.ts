import {
  ErrorCode,
  REPORT_MIN_SCOPE,
  type Kpi,
  type ReportArea,
  type ReportGroupBy,
  type ReportMeta,
  type ReportQuery,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { AppError } from '../../core/errors/app-error';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { localDate } from '@commerce/shared';
import { addDays, D, type Dec } from '../ops/ops-common';
import { orgContext, variantLabel } from '../catalog/catalog-common';

export type Scope = 'own' | 'branch' | 'org';
const RANK: Record<Scope | 'none', number> = { none: 0, own: 1, branch: 2, org: 3 };

/** Período, comparación, moneda y alcance ya resueltos para una consulta. */
export interface Resolved {
  area: ReportArea;
  from: string;
  to: string;
  compare: { from: string; to: string } | null;
  groupBy: ReportGroupBy;
  tz: string;
  base: string | null;
  currency: string | null;
  /** Convertir a la moneda base (P07): `currency` es la base y no se filtra por moneda. */
  convert: boolean;
  scope: Scope;
  memberId: string;
  /** Sucursales visibles: null = todas. */
  branchIds: string[] | null;
  branch: { id: string; name: string } | null;
  query: ReportQuery;
}

export const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

const shiftYear = (d: string, years: number) => {
  const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${y + years}-${String(m).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
};

export const autoGroup = (from: string, to: string): ReportGroupBy => {
  const n = days(from, to);
  return n <= 31 ? 'day' : n <= 186 ? 'week' : 'month';
};

/** Inicio del período que contiene `d`: el día, el lunes de la semana o el día 1 del mes. */
export const bucketOf = (d: string, g: ReportGroupBy) => {
  if (g === 'day') return d;
  if (g === 'month') return `${d.slice(0, 7)}-01`;
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
};

export const buckets = (from: string, to: string, g: ReportGroupBy) => {
  const out: string[] = [];
  for (let b = bucketOf(from, g); b <= to;) {
    out.push(b);
    b = g === 'day' ? addDays(b, 1) : g === 'week' ? addDays(b, 7) : shiftMonth(b);
  }
  return out;
};
const shiftMonth = (d: string) => {
  const [y, m] = d.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

/** Desplazamiento que lleva una fecha del período de comparación al período principal. */
export const compareShift = (r: Resolved) =>
  r.query.compare === 'year'
    ? Prisma.sql`interval '1 year'`
    : Prisma.sql`make_interval(days => ${days(r.from, r.to)}::int)`;

export async function resolve(
  tx: Tx,
  ctx: AccessContext,
  area: ReportArea,
  query: ReportQuery,
): Promise<Resolved> {
  const granted = (ctx.role ? ctx.permissions['reports.view'].scope : 'none') as Scope | 'none';
  if (RANK[granted] < RANK[REPORT_MIN_SCOPE[area]]) {
    throw new AppError(ErrorCode.forbidden, 'reports.scope');
  }
  const scope = granted as Scope;
  const org = await orgContext(tx);
  let branch: { id: string; name: string } | null = null;
  if (query.branchId) {
    if (scope !== 'org' && !ctx.branchIds.includes(query.branchId)) {
      throw new AppError(ErrorCode.notFound);
    }
    const b = await tx.branch.findUnique({
      where: { id: query.branchId },
      select: { id: true, name: true },
    });
    if (!b) throw new AppError(ErrorCode.notFound);
    branch = b;
  }
  const convert = query.convert === 'true' && !!org.baseCurrency;
  const n = days(query.from, query.to);
  const compare =
    query.compare === 'none'
      ? null
      : query.compare === 'year'
        ? { from: shiftYear(query.from, -1), to: shiftYear(query.to, -1) }
        : { from: addDays(query.from, -n), to: addDays(query.from, -1) };
  return {
    area,
    from: query.from,
    to: query.to,
    compare,
    groupBy: query.groupBy ?? autoGroup(query.from, query.to),
    tz: org.timezone,
    base: org.baseCurrency,
    currency: convert ? org.baseCurrency : (query.currency ?? org.baseCurrency),
    convert,
    scope,
    memberId: ctx.memberId,
    branchIds: branch ? [branch.id] : scope === 'org' ? null : [...ctx.branchIds],
    branch,
    query,
  };
}

/**
 * Filtro de alcance para documentos con sucursal y responsable: `own` sólo lo propio, `branch` las
 * sucursales asignadas (y lo propio), `org` todo. Con una sucursal elegida, sólo esa.
 */
export function scopeSql(r: Resolved, branchCol: Prisma.Sql, ownerCol: Prisma.Sql | null) {
  const parts: Prisma.Sql[] = [];
  if (r.branch) parts.push(Prisma.sql`${branchCol} = ${r.branch.id}::uuid`);
  if (r.scope === 'own') {
    parts.push(ownerCol ? Prisma.sql`${ownerCol} = ${r.memberId}::uuid` : Prisma.sql`FALSE`);
  } else if (r.scope === 'branch' && !r.branch) {
    const ids = r.branchIds ?? [];
    parts.push(
      ownerCol
        ? Prisma.sql`(${branchCol} = ANY(${ids}::uuid[]) OR ${ownerCol} = ${r.memberId}::uuid)`
        : Prisma.sql`${branchCol} = ANY(${ids}::uuid[])`,
    );
  }
  return parts.length ? Prisma.join(parts, ' AND ') : Prisma.sql`TRUE`;
}

/** Fecha local (zona de la organización) de un instante, para comparar con días. */
export const localDay = (r: Resolved, col: Prisma.Sql) =>
  Prisma.sql`(${col} AT TIME ZONE ${r.tz})::date`;

export const between = (expr: Prisma.Sql, from: string, to: string) =>
  Prisma.sql`${expr} BETWEEN ${from}::date AND ${to}::date`;

/** Período de agrupación de una fecha (con el desplazamiento de la comparación si hace falta). */
export const bucketSql = (r: Resolved, date: Prisma.Sql, shifted = false) =>
  shifted
    ? Prisma.sql`date_trunc(${r.groupBy}, (${date} + ${compareShift(r)}))::date`
    : Prisma.sql`date_trunc(${r.groupBy}, ${date})::date`;

export const kpi = (value: Dec | number, previous: Dec | number | null, places = 2): Kpi => {
  const v = new D(value);
  const p = previous === null ? null : new D(previous);
  return {
    value: v.toDecimalPlaces(places).toFixed(places),
    previous: p === null ? null : p.toDecimalPlaces(places).toFixed(places),
    change: p === null || p.isZero() ? null : v.minus(p).div(p.abs()).toDecimalPlaces(4).toNumber(),
  };
};

export const share = (part: Dec | number, total: Dec | number) => {
  const t = new D(total);
  return t.isZero() ? 0 : new D(part).div(t).toDecimalPlaces(4).toNumber();
};

export const money = (v: Dec | string | number | null | undefined) =>
  new D(v ?? 0).toDecimalPlaces(2).toFixed(2);
export const qty = (v: Dec | string | number | null | undefined) =>
  new D(v ?? 0).toDecimalPlaces(4).toFixed();

/** Filtro de moneda: la elegida o, al convertir, todas. */
export const currencyIs = (r: Resolved, col: Prisma.Sql) =>
  r.convert ? Prisma.sql`TRUE` : Prisma.sql`${col} = ${r.currency}`;

/**
 * Factor que lleva un importe a la moneda del reporte (P07, D108). Sin conversión es 1. Con
 * conversión: 1 en la moneda base; si no, la tasa del propio documento si la tiene y, si no, la
 * cotización de su fecha o la anterior más reciente (`app_fx_rate`). Sin ninguna cotización vale 0:
 * el importe queda fuera de las sumas (sin volverlas NULL cuando ninguna fila se pudo convertir) y el
 * reporte lo informa en `meta.conversion`.
 */
export const fx = (r: Resolved, currency: Prisma.Sql, on: Prisma.Sql, docRate?: Prisma.Sql) => {
  if (!r.convert) return Prisma.sql`1`;
  const table = Prisma.sql`app_fx_rate(${currency}, ${on})`;
  return Prisma.sql`(CASE WHEN ${currency} = ${r.base} THEN 1::numeric ELSE ${
    docRate ? Prisma.sql`coalesce(${docRate}, ${table}, 0)` : Prisma.sql`coalesce(${table}, 0)`
  } END)`;
};

/** Saldos abiertos: se convierten con la cotización vigente hoy (regla del CRM). */
export const fxToday = (r: Resolved, currency: Prisma.Sql, today: string) =>
  fx(r, currency, Prisma.sql`${today}::date`);

export async function meta(
  tx: Tx,
  r: Resolved,
  currencies: string[],
  now: Date,
): Promise<ReportMeta> {
  const others = [...new Set(currencies)].filter((c) => c !== r.base).sort();
  const conversion =
    r.convert && others.length
      ? await tx.$queryRaw<
          { currency: string; first: string | null; rate: string | null; on: string | null }[]
        >`
          SELECT c.currency,
            (SELECT min(x.rate_date)::text FROM exchange_rate x WHERE x.currency = c.currency) AS first,
            l.rate::text AS rate, l.rate_date::text AS on
          FROM unnest(${others}::text[]) AS c(currency)
          LEFT JOIN LATERAL (
            SELECT x.rate, x.rate_date FROM exchange_rate x
            WHERE x.currency = c.currency AND x.rate_date <= ${localDate(now, r.tz)}::date
            ORDER BY x.rate_date DESC LIMIT 1
          ) l ON TRUE
          ORDER BY 1`
      : [];
  return {
    ...metaBase(r, currencies, now),
    conversion: conversion.map((c) => ({
      currency: c.currency,
      firstRateDate: c.first,
      rate: c.rate,
      rateDate: c.on,
    })),
  };
}

const metaBase = (r: Resolved, currencies: string[], now: Date) => ({
  from: r.from,
  to: r.to,
  compareFrom: r.compare?.from ?? null,
  compareTo: r.compare?.to ?? null,
  groupBy: r.groupBy,
  currency: r.currency,
  baseCurrency: r.base,
  currencies: [...new Set([...(r.currency ? [r.currency] : []), ...currencies])].sort(),
  converted: r.convert,
  branch: r.branch,
  scope: r.scope,
  generatedAt: now.toISOString(),
});

export interface VariantInfo {
  variantId: string;
  productId: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  category: string | null;
}

/** Nombre visible de cada variante ("Remera · Rojo / M") con su categoría. */
export async function variantInfo(tx: Tx, ids: string[]): Promise<Map<string, VariantInfo>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await tx.variant.findMany({
    where: { id: { in: unique } },
    select: {
      id: true,
      sku: true,
      values: { select: { attributeId: true, value: { select: { value: true } } } },
      product: {
        select: {
          id: true,
          name: true,
          categoryId: true,
          category: { select: { name: true } },
          attributes: { select: { attributeId: true } },
        },
      },
    },
  });
  return new Map(
    rows.map((v) => {
      const label = variantLabel(
        v.values,
        v.product.attributes.map((a) => a.attributeId),
      );
      return [
        v.id,
        {
          variantId: v.id,
          productId: v.product.id,
          name: label ? `${v.product.name} · ${label}` : v.product.name,
          sku: v.sku,
          categoryId: v.product.categoryId,
          category: v.product.category?.name ?? null,
        },
      ];
    }),
  );
}

export const infoOf = (map: Map<string, VariantInfo>, id: string): VariantInfo =>
  map.get(id) ?? {
    variantId: id,
    productId: id,
    name: '—',
    sku: null,
    categoryId: null,
    category: null,
  };
