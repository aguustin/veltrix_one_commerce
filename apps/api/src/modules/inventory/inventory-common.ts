import type { MemberRef, PermissionKey, StockItem } from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { branchesFor } from '../access/evaluate';
import type { AccessContext } from '../access/access.service';
import { variantLabel } from '../catalog/catalog-common';

export { assertVersion, conflict, dec, invalid, notFound } from '../catalog/catalog-common';

/** Decimal de Prisma → texto; los nulos y faltantes, como cero. */
export const qty = (v: Prisma.Decimal | string | number | null | undefined): string =>
  v === null || v === undefined ? '0' : new Prisma.Decimal(v).toFixed();

export const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** Sucursales donde el miembro ejerce el permiso (`all` con alcance de organización). */
export function branchesWith(
  ctx: AccessContext,
  permission: PermissionKey,
): readonly string[] | 'all' {
  return branchesFor(ctx.permissions[permission].scope, ctx);
}

export function canInBranch(
  ctx: AccessContext,
  permission: PermissionKey,
  branchId: string,
): boolean {
  if (!ctx.role) return false;
  const allowed = branchesWith(ctx, permission);
  return allowed === 'all' || allowed.includes(branchId);
}

/** Filtro de Prisma por sucursal permitida. */
export function branchFilter(allowed: readonly string[] | 'all', field = 'branchId') {
  return allowed === 'all' ? {} : { [field]: { in: [...allowed] } };
}

/**
 * Próximo número de un tipo de documento ("OP-000001"). La fila de la secuencia queda bloqueada
 * hasta el fin de la transacción: la numeración es correlativa y sin duplicados.
 */
export async function nextNumber(tx: Tx, key: string, prefix: string): Promise<string> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    INSERT INTO document_sequence (organization_id, key, next)
    VALUES (${currentOrganizationId()}::uuid, ${key}, 2)
    ON CONFLICT (organization_id, key) DO UPDATE SET next = document_sequence.next + 1
    RETURNING next - 1 AS n`;
  return `${prefix}-${String(rows[0]!.n).padStart(6, '0')}`;
}

/**
 * Bloqueos transaccionales por artículo y depósito, siempre en el mismo orden para no generar
 * esperas cruzadas. Todo lo que valida o cambia existencias lo toma antes de leer saldos (05 §15).
 */
export async function lockStock(
  tx: Tx,
  keys: { warehouseId: string; variantId: string }[],
): Promise<void> {
  const org = currentOrganizationId();
  const unique = [...new Set(keys.map((k) => `${org}:${k.warehouseId}:${k.variantId}`))].sort();
  for (const key of unique) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'stock:' + key}, 0))`;
  }
}

/** Serializa los pedidos con la misma clave de idempotencia (doble clic, reintentos). */
export async function lockIdempotency(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'idem:' + key}, 0))`;
}

/** Artículos de inventario (variante + producto) por id. */
export async function stockItems(tx: Tx, variantIds: string[]): Promise<Map<string, StockItem>> {
  const ids = [...new Set(variantIds)];
  if (!ids.length) return new Map();
  const rows = await tx.variant.findMany({
    where: { id: { in: ids } },
    include: {
      values: { include: { value: { select: { value: true } } } },
      presentations: { where: { isBase: true }, select: { id: true } },
      product: {
        select: {
          id: true,
          name: true,
          baseUnit: true,
          tracksLots: true,
          tracksExpiry: true,
          tracksSerials: true,
          attributes: { select: { attributeId: true }, orderBy: { position: 'asc' } },
        },
      },
    },
  });
  return new Map(
    rows.map((v) => [
      v.id,
      {
        variantId: v.id,
        productId: v.product.id,
        productName: v.product.name,
        variantLabel: variantLabel(
          v.values,
          v.product.attributes.map((a) => a.attributeId),
        ),
        sku: v.sku,
        baseUnit: v.product.baseUnit,
        basePresentationId: v.presentations[0]?.id ?? null,
        tracksLots: v.product.tracksLots,
        tracksExpiry: v.product.tracksExpiry,
        tracksSerials: v.product.tracksSerials,
      },
    ]),
  );
}

export const missingItem = (variantId: string): StockItem => ({
  variantId,
  productId: variantId,
  productName: '—',
  variantLabel: '',
  sku: null,
  baseUnit: 'unit',
  basePresentationId: null,
  tracksLots: false,
  tracksExpiry: false,
  tracksSerials: false,
});

export async function memberRefs(tx: Tx, ids: (string | null)[]): Promise<Map<string, MemberRef>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = unique.length
    ? await tx.member.findMany({
        where: { id: { in: unique } },
        select: { id: true, displayName: true, avatarUrl: true, status: true },
      })
    : [];
  return new Map(
    rows.map((m) => [
      m.id,
      { id: m.id, name: m.displayName, avatarUrl: m.avatarUrl, isActive: m.status === 'active' },
    ]),
  );
}

export const memberOf = (map: Map<string, MemberRef>, id: string | null) =>
  id ? (map.get(id) ?? null) : null;

/** Depósitos con su sucursal, por id. */
export async function warehouseRefs(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await tx.warehouse.findMany({
        where: { id: { in: unique } },
        include: { branch: { select: { id: true, name: true } } },
      })
    : [];
  return new Map(rows.map((w) => [w.id, w]));
}

export const refOf = (w: { id: string; name: string } | undefined, id: string) =>
  w ? { id: w.id, name: w.name } : { id, name: '—' };

/** Categoría y todas sus descendientes. */
export async function categoryTree(tx: Tx, categoryId: string): Promise<string[]> {
  const rows = await tx.category.findMany({ select: { id: true, parentId: true } });
  const out = new Set([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (r.parentId && out.has(r.parentId) && !out.has(r.id)) {
        out.add(r.id);
        grew = true;
      }
    }
  }
  return [...out];
}

/** Escapa comodines de LIKE en una búsqueda del usuario. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
