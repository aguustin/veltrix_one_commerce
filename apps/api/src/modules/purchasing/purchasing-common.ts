import { ErrorCode, type PermissionKey, type PurchaseItem } from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { STOCK_SCALE } from '@commerce/shared';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { isWithinScope } from '../access/evaluate';
import { variantLabel } from '../catalog/catalog-common';
import { invalid } from '../inventory/inventory-common';

export {
  assertVersion,
  conflict,
  dec,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  qty,
  refOf,
  warehouseRefs,
} from '../inventory/inventory-common';
export { orgContext } from '../catalog/catalog-common';

export const D = Prisma.Decimal;
export type Dec = Prisma.Decimal;

export const day = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null;
export const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
export const addDays = (d: string, days: number) =>
  new Date(asDate(d).getTime() + days * 86_400_000).toISOString().slice(0, 10);
export const money = (v: Prisma.Decimal | null | undefined, decimals = 2) =>
  v === null || v === undefined ? null : v.toFixed(decimals);

/** Un documento de compras con su sucursal y quien lo registró (alcances `own` y `branch`). */
export interface Owned {
  branchId: string;
  createdBy: string | null;
}

/**
 * Filtro de colecciones según el alcance del permiso (03 §6). `own`: lo que registró el miembro;
 * `branch`: además, lo de sus sucursales. Se combina dentro de `AND: [...]`.
 */
export function scopeWhere(ctx: AccessContext, permission: PermissionKey) {
  const scope = ctx.role ? ctx.permissions[permission].scope : 'none';
  if (scope === 'none') return { id: { in: [] as string[] } };
  if (scope === 'org') return {};
  if (scope === 'own') return { createdBy: ctx.memberId };
  return { OR: [{ createdBy: ctx.memberId }, { branchId: { in: [...ctx.branchIds] } }] };
}

export function within(ctx: AccessContext, permission: PermissionKey, doc: Owned): boolean {
  if (!ctx.role) return false;
  return isWithinScope(ctx.permissions[permission].scope, ctx, {
    ownerId: doc.createdBy,
    branchId: doc.branchId,
  });
}

/** Fuera del alcance de lectura, el documento no existe para el miembro. */
export function assertVisible(ctx: AccessContext, doc: Owned) {
  if (!within(ctx, 'purchasing.view', doc)) throw new AppError(ErrorCode.notFound);
}

/** Lo ve, pero no puede ejercer la acción sobre ese documento. */
export function assertWithin(ctx: AccessContext, permission: PermissionKey, doc: Owned) {
  assertVisible(ctx, doc);
  if (!within(ctx, permission, doc)) throw new AppError(ErrorCode.forbidden);
}

// ── Artículos de compra ────────────────────────────────────────
const ITEM = {
  variant: {
    include: {
      values: { include: { value: { select: { value: true } } } },
      product: {
        select: {
          id: true,
          name: true,
          status: true,
          baseUnit: true,
          ivaRate: true,
          isPurchasable: true,
          tracksStock: true,
          tracksLots: true,
          tracksExpiry: true,
          tracksSerials: true,
          attributes: { select: { attributeId: true }, orderBy: { position: 'asc' as const } },
        },
      },
    },
  },
} satisfies Prisma.PresentationInclude;
export type PresentationRow = Prisma.PresentationGetPayload<{ include: typeof ITEM }>;

export const toItem = (p: PresentationRow, factor?: Prisma.Decimal | string): PurchaseItem => ({
  variantId: p.variantId,
  productId: p.variant.product.id,
  presentationId: p.id,
  productName: p.variant.product.name,
  variantLabel: variantLabel(
    p.variant.values,
    p.variant.product.attributes.map((a) => a.attributeId),
  ),
  presentationName: p.name,
  factor: new D(factor ?? p.factor).toFixed(),
  baseUnit: p.variant.product.baseUnit,
  sku: p.variant.sku,
  ivaRate: p.variant.product.ivaRate,
  tracksLots: p.variant.product.tracksLots,
  tracksExpiry: p.variant.product.tracksExpiry,
  tracksSerials: p.variant.product.tracksSerials,
});

export async function presentations(tx: Tx, ids: string[]): Promise<Map<string, PresentationRow>> {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await tx.presentation.findMany({ where: { id: { in: unique } }, include: ITEM })
    : [];
  return new Map(rows.map((r) => [r.id, r]));
}

/** Presentación que se puede comprar: activa, de un producto comprable que lleva stock. */
export async function purchasable(tx: Tx, presentationId: string, at: string) {
  const p = await tx.presentation.findUnique({ where: { id: presentationId }, include: ITEM });
  if (!p) throw invalid(`${at}.presentationId`, 'not_found');
  const product = p.variant.product;
  if (!p.isActive || !p.variant.isActive || product.status === 'inactive') {
    throw invalid(`${at}.presentationId`, 'inactive');
  }
  if (!product.isPurchasable || !p.isPurchasable) {
    throw invalid(`${at}.presentationId`, 'not_purchasable');
  }
  if (!product.tracksStock) throw invalid(`${at}.presentationId`, 'not_stocked');
  return p;
}

/** Cantidad en presentación → unidades base. */
export const toBase = (quantity: Prisma.Decimal | string, factor: Prisma.Decimal | string) =>
  new D(quantity).times(factor).toDecimalPlaces(STOCK_SCALE);

// ── Proveedores y configuración ────────────────────────────────
export async function activeSupplier(tx: Tx, supplierId: string, path = 'supplierId') {
  const s = await tx.supplier.findUnique({ where: { id: supplierId } });
  if (!s) throw invalid(path, 'not_found');
  if (!s.isActive) throw invalid(path, 'inactive_supplier');
  return s;
}

export async function supplierRefs(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await tx.supplier.findMany({
        where: { id: { in: unique } },
        select: { id: true, name: true, tradeName: true },
      })
    : [];
  return new Map(rows.map((s) => [s.id, { id: s.id, name: s.tradeName ?? s.name }]));
}

export const supplierOf = (map: Map<string, { id: string; name: string }>, id: string) =>
  map.get(id) ?? { id, name: '—' };

export async function branchRefs(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await tx.branch.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } })
    : [];
  return new Map(rows.map((b) => [b.id, b]));
}

export async function purchasingSettings(tx: Tx) {
  const s = await tx.purchasingSettings.findFirst();
  return {
    approvalThreshold: s?.approvalThreshold ?? null,
    defaultPaymentTermDays: s?.defaultPaymentTermDays ?? 30,
    version: s?.version ?? 1,
    row: s,
  };
}

/**
 * Tasa de cambio de un documento: en la moneda base es 1 (no se guarda); en otra moneda, la que
 * indica el documento. `required` la exige (las recepciones la necesitan para el costo base).
 */
export function rateFor(
  currency: string,
  baseCurrency: string | null,
  rate: string | null,
  required: boolean,
  path = 'exchangeRate',
): string | null {
  if (!baseCurrency) throw invalid('currency', 'base_currency_missing');
  if (currency === baseCurrency) return null;
  if (!rate && required) throw invalid(path, 'missing_rate');
  return rate;
}

/** Costo en moneda base: con la misma moneda, el propio costo. */
export const baseRate = (currency: string, baseCurrency: string | null, rate: string | null) =>
  currency === baseCurrency ? '1' : rate;
