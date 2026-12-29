import { ErrorCode, type PermissionKey } from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { currencyDecimals } from '@commerce/shared';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { isWithinScope } from '../access/evaluate';

export {
  assertVersion,
  conflict,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  refOf,
  warehouseRefs,
} from '../inventory/inventory-common';
export { orgContext } from '../catalog/catalog-common';
export { branchRefs } from '../purchasing/purchasing-common';

/**
 * Comunes de Ventas, Clientes, Caja, Pagos y Facturación (Etapa 5): decimales, fechas y alcance de
 * los permisos sobre documentos con sucursal y responsable.
 */
export const D = Prisma.Decimal;
export type Dec = Prisma.Decimal;
export const ZERO = new Prisma.Decimal(0);

export const day = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null;
export const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (d: string, days: number) =>
  new Date(asDate(d).getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** Importe redondeado a los decimales de la moneda, como texto. */
export const amount = (v: Prisma.Decimal | string | number, currency: string) =>
  new D(v).toDecimalPlaces(currencyDecimals(currency)).toFixed(currencyDecimals(currency));

/** Documento con sucursal y responsable (alcances `own` y `branch`). */
export interface Owned {
  branchId: string;
  ownerId: string | null;
}

/** Filtro de colecciones según el alcance (03 §6). Se combina dentro de `AND: [...]`. */
export function scopeFilter(
  ctx: AccessContext,
  permission: PermissionKey,
  ownerField = 'createdBy',
  branchField = 'branchId',
): Record<string, unknown> {
  const scope = ctx.role ? ctx.permissions[permission].scope : 'none';
  if (scope === 'none') return { id: { in: [] as string[] } };
  if (scope === 'org') return {};
  if (scope === 'own') return { [ownerField]: ctx.memberId };
  return {
    OR: [{ [ownerField]: ctx.memberId }, { [branchField]: { in: [...ctx.branchIds] } }],
  };
}

export function within(ctx: AccessContext, permission: PermissionKey, doc: Owned): boolean {
  if (!ctx.role) return false;
  return isWithinScope(ctx.permissions[permission].scope, ctx, {
    ownerId: doc.ownerId,
    branchId: doc.branchId,
  });
}

/** Fuera del alcance de lectura, el documento no existe para el miembro. */
export function assertSeen(ctx: AccessContext, permission: PermissionKey, doc: Owned) {
  if (!within(ctx, permission, doc)) throw new AppError(ErrorCode.notFound);
}

/** Lo ve, pero no puede ejercer la acción sobre ese documento. */
export function assertCan(
  ctx: AccessContext,
  view: PermissionKey,
  permission: PermissionKey,
  doc: Owned,
) {
  assertSeen(ctx, view, doc);
  if (!within(ctx, permission, doc)) throw new AppError(ErrorCode.forbidden);
}

export async function customerRefs(tx: Tx, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = unique.length
    ? await tx.customer.findMany({
        where: { id: { in: unique } },
        select: {
          id: true,
          name: true,
          tradeName: true,
          docType: true,
          docNumber: true,
          taxCondition: true,
        },
      })
    : [];
  return new Map(rows.map((c) => [c.id, c]));
}

export const nameOf = (c: { name: string; tradeName: string | null }) => c.tradeName ?? c.name;
