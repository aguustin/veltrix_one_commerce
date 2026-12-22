import type { MovementLine } from '@commerce/contracts';
import type { Prisma } from '@commerce/db';
import type { Tx } from '../../core/db/prisma.service';
import { day, missingItem, refOf, stockItems, warehouseRefs } from './inventory-common';

type MovementRow = Prisma.StockMovementGetPayload<{ include: { serials: true } }>;

/** Movimientos con sus referencias legibles (artículo, depósito, ubicación, lote, series). */
export async function movementLines(
  tx: Tx,
  rows: MovementRow[],
): Promise<Map<string, MovementLine>> {
  const ids = <K extends keyof MovementRow>(k: K) =>
    [
      ...new Set(rows.map((r) => r[k]).filter((x): x is NonNullable<MovementRow[K]> => !!x)),
    ] as string[];
  const serialIds = [...new Set(rows.flatMap((r) => r.serials.map((s) => s.serialId)))];
  const [items, warehouses, locations, lots, presentations, serials] = await Promise.all([
    stockItems(tx, ids('variantId')),
    warehouseRefs(tx, ids('warehouseId')),
    tx.location.findMany({
      where: { id: { in: ids('locationId') } },
      select: { id: true, code: true },
    }),
    tx.stockLot.findMany({ where: { id: { in: ids('lotId') } } }),
    tx.presentation.findMany({
      where: { id: { in: ids('presentationId') } },
      select: { id: true, name: true },
    }),
    serialIds.length
      ? tx.stockSerial.findMany({
          where: { id: { in: serialIds } },
          select: { id: true, serial: true },
        })
      : Promise.resolve([]),
  ]);
  const loc = new Map(locations.map((l) => [l.id, l]));
  const lot = new Map(lots.map((l) => [l.id, l]));
  const pres = new Map(presentations.map((p) => [p.id, p]));
  const ser = new Map(serials.map((s) => [s.id, s.serial]));
  return new Map(
    rows.map((m) => {
      const l = m.lotId ? lot.get(m.lotId) : undefined;
      const p = m.presentationId ? pres.get(m.presentationId) : undefined;
      return [
        m.id,
        {
          id: m.id,
          item: items.get(m.variantId) ?? missingItem(m.variantId),
          warehouse: refOf(warehouses.get(m.warehouseId), m.warehouseId),
          location: m.locationId
            ? (loc.get(m.locationId) ?? { id: m.locationId, code: '—' })
            : null,
          lot: l ? { id: l.id, code: l.code, expiresOn: day(l.expiresOn) } : null,
          status: m.status,
          quantity: m.quantity.toFixed(),
          presentation:
            m.presentationId && m.factor && m.presentationQuantity
              ? {
                  id: m.presentationId,
                  name: p?.name ?? '—',
                  quantity: m.presentationQuantity.toFixed(),
                  factor: m.factor.toFixed(),
                  factorVersion: m.factorVersion ?? 1,
                }
              : null,
          serials: m.serials.map((s) => ser.get(s.serialId) ?? '—'),
        },
      ];
    }),
  );
}
