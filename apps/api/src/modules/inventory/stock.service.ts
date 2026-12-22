import { Injectable } from '@nestjs/common';
import {
  type PermissionKey,
  DomainEventType,
  type InventorySettingsDto,
  type InventoryWarehouse,
  type LotDto,
  type StockDetail,
  type StockPage,
  type StockQuery,
  type UpdateInventorySettings,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { stockLevels } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  assertVersion,
  branchesWith,
  branchFilter,
  categoryTree,
  day,
  likePattern,
  missingItem,
  notFound,
  qty,
  refOf,
  stockItems,
  warehouseRefs,
} from './inventory-common';

interface LevelRow {
  variant_id: string;
  sellable: string;
  quarantine: string;
  damaged: string;
  reserved: string;
  in_transit: string;
  min_quantity: string | null;
  target_quantity: string | null;
}

/** Cursor de existencias: desplazamiento (la consulta agrega por artículo). */
const encode = (n: number) => Buffer.from(`o:${n}`).toString('base64url');
const decode = (c: string | undefined) => {
  if (!c) return 0;
  const m = /^o:(\d+)$/.exec(Buffer.from(c, 'base64url').toString());
  return m ? Number(m[1]) : 0;
};

@Injectable()
export class StockService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  /** Depósitos de las sucursales donde el miembro ve inventario, con sus ubicaciones. */
  /** Depósitos de las sucursales donde se tiene `permission` (compras usa `purchasing.view`). */
  warehouses(
    permission: PermissionKey = 'inventory.view',
  ): Promise<{ items: InventoryWarehouse[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.warehouse.findMany({
        where: branchFilter(branchesWith(ctx, permission)),
        include: {
          branch: { select: { id: true, name: true, isActive: true } },
          locations: { where: { isActive: true }, orderBy: { code: 'asc' } },
        },
        orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }],
      });
      return {
        items: rows.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          branch: { id: w.branch.id, name: w.branch.name },
          allowsSales: w.allowsSales,
          isDefault: w.isDefault,
          isActive: w.isActive && w.branch.isActive,
          locations: w.locations.map((l) => ({ id: l.id, code: l.code, name: l.name })),
        })),
      };
    });
  }

  /** Ids de los depósitos visibles (o el pedido, si es visible). */
  async visibleWarehouses(tx: Tx, ctx: AccessContext, warehouseId?: string): Promise<string[]> {
    const rows = await tx.warehouse.findMany({
      where: {
        AND: [
          branchFilter(branchesWith(ctx, 'inventory.view')),
          warehouseId ? { id: warehouseId } : {},
        ],
      },
      select: { id: true },
    });
    if (warehouseId && !rows.length) throw notFound();
    return rows.map((r) => r.id);
  }

  list(query: StockQuery): Promise<StockPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const whs = await this.visibleWarehouses(tx, ctx, query.warehouseId);
      const categories = query.categoryId ? await categoryTree(tx, query.categoryId) : null;
      const offset = decode(query.cursor);
      const rows = await this.levels(tx, whs, {
        q: query.q,
        categories,
        filter: query.filter,
        limit: query.limit + 1,
        offset,
      });
      const page = rows.slice(0, query.limit);
      const items = await stockItems(
        tx,
        page.map((r) => r.variant_id),
      );
      return {
        items: page.map((r) => {
          const levels = stockLevels(r);
          return {
            item: items.get(r.variant_id) ?? missingItem(r.variant_id),
            ...levels,
            inTransit: qty(r.in_transit),
            minQuantity: r.min_quantity === null ? null : qty(r.min_quantity),
            targetQuantity: r.target_quantity === null ? null : qty(r.target_quantity),
            low: r.min_quantity !== null && new Prisma.Decimal(levels.available).lt(r.min_quantity),
          };
        }),
        nextCursor: rows.length > query.limit ? encode(offset + query.limit) : null,
      };
    });
  }

  /**
   * Niveles agregados por artículo en un conjunto de depósitos. Una sola consulta: saldos por
   * estado, reservas activas, lo que viene en camino y la regla de reposición.
   */
  async levels(
    tx: Tx,
    warehouseIds: string[],
    opts: {
      q?: string;
      categories?: string[] | null;
      filter?: string;
      onlyRules?: boolean;
      belowMin?: boolean;
      limit: number;
      offset: number;
    },
  ): Promise<LevelRow[]> {
    const org = currentOrganizationId();
    const q = opts.q?.trim() ? likePattern(opts.q.trim()) : null;
    const filter = opts.filter ?? 'all';
    return tx.$queryRaw<LevelRow[]>`
      WITH bal AS (
        SELECT variant_id,
          sum(quantity) FILTER (WHERE status = 'sellable') AS sellable,
          sum(quantity) FILTER (WHERE status = 'quarantine') AS quarantine,
          sum(quantity) FILTER (WHERE status = 'damaged') AS damaged,
          bool_or(quantity < 0) AS negative,
          bool_or(quantity <> 0) AS present
        FROM stock_balance
        WHERE organization_id = ${org}::uuid AND warehouse_id = ANY(${warehouseIds}::uuid[])
        GROUP BY variant_id
      ), res AS (
        SELECT variant_id, sum(quantity) AS reserved FROM stock_reservation
        WHERE organization_id = ${org}::uuid AND status = 'active' AND warehouse_id = ANY(${warehouseIds}::uuid[])
        GROUP BY variant_id
      ), tr AS (
        SELECT l.variant_id, sum(l.dispatched_quantity - l.received_quantity - l.short_quantity) AS in_transit
        FROM stock_transfer_line l
        JOIN stock_transfer t ON t.organization_id = l.organization_id AND t.id = l.transfer_id
        WHERE l.organization_id = ${org}::uuid AND t.status IN ('dispatched', 'partially_received')
          AND t.destination_warehouse_id = ANY(${warehouseIds}::uuid[])
        GROUP BY l.variant_id
      ), rule AS (
        SELECT variant_id, sum(min_quantity) AS min_quantity, sum(target_quantity) AS target_quantity
        FROM replenishment_rule
        WHERE organization_id = ${org}::uuid AND warehouse_id = ANY(${warehouseIds}::uuid[])
        GROUP BY variant_id
      ), lv AS (
        SELECT v.id AS variant_id, p.name, v.sort_order,
          coalesce(bal.sellable, 0) AS sellable, coalesce(bal.quarantine, 0) AS quarantine,
          coalesce(bal.damaged, 0) AS damaged, coalesce(res.reserved, 0) AS reserved,
          coalesce(tr.in_transit, 0) AS in_transit, rule.min_quantity, rule.target_quantity,
          coalesce(bal.negative, false) AS negative, coalesce(bal.present, false) AS present
        FROM variant v
        JOIN product p ON p.organization_id = v.organization_id AND p.id = v.product_id
        LEFT JOIN bal ON bal.variant_id = v.id
        LEFT JOIN res ON res.variant_id = v.id
        LEFT JOIN tr ON tr.variant_id = v.id
        LEFT JOIN rule ON rule.variant_id = v.id
        WHERE v.organization_id = ${org}::uuid AND p.tracks_stock
          AND (v.is_active OR bal.present OR res.reserved IS NOT NULL)
          AND (${q}::text IS NULL OR p.name ILIKE ${q}::text OR v.sku::text ILIKE ${q}::text)
          AND (${opts.categories ?? null}::uuid[] IS NULL OR p.category_id = ANY(${opts.categories ?? null}::uuid[]))
      )
      SELECT variant_id, sellable::text, quarantine::text, damaged::text, reserved::text,
        in_transit::text, min_quantity::text, target_quantity::text
      FROM lv
      WHERE CASE ${filter}::text
          WHEN 'with_stock' THEN present
          WHEN 'low' THEN min_quantity IS NOT NULL AND sellable - reserved < min_quantity
          WHEN 'negative' THEN negative
          WHEN 'reserved' THEN reserved > 0
          WHEN 'unavailable' THEN quarantine + damaged <> 0
          ELSE true END
        AND (NOT ${opts.onlyRules ?? false}::boolean OR min_quantity IS NOT NULL)
        AND (NOT ${opts.belowMin ?? false}::boolean OR sellable - reserved + in_transit < min_quantity)
      ORDER BY name, sort_order, variant_id
      LIMIT ${opts.limit}::int OFFSET ${opts.offset}::int`;
  }

  detail(variantId: string): Promise<StockDetail> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const items = await stockItems(tx, [variantId]);
      const item = items.get(variantId);
      if (!item) throw notFound();
      const whs = await this.visibleWarehouses(tx, ctx);
      const [balances, reservations, transit, rules, serials, presentations] = await Promise.all([
        tx.stockBalance.findMany({
          where: { variantId, warehouseId: { in: whs }, quantity: { not: 0 } },
        }),
        tx.stockReservation.groupBy({
          by: ['warehouseId'],
          where: { variantId, warehouseId: { in: whs }, status: 'active' },
          _sum: { quantity: true },
        }),
        tx.stockTransferLine.findMany({
          where: {
            variantId,
            transfer: {
              status: { in: ['dispatched', 'partially_received'] },
              destinationWarehouseId: { in: whs },
            },
          },
          include: { transfer: { select: { destinationWarehouseId: true } } },
        }),
        tx.replenishmentRule.findMany({ where: { variantId, warehouseId: { in: whs } } }),
        item.tracksSerials
          ? tx.stockSerial.findMany({
              where: {
                variantId,
                status: { in: ['in_stock', 'in_transit'] },
                warehouseId: { in: whs },
              },
              orderBy: { serial: 'asc' },
              take: 500,
            })
          : Promise.resolve([]),
        tx.presentation.findMany({
          where: { variantId, isActive: true },
          orderBy: [{ isBase: 'desc' }, { factor: 'asc' }],
        }),
      ]);
      const ids = [
        ...balances.map((b) => b.warehouseId),
        ...reservations.map((r) => r.warehouseId),
        ...transit.map((t) => t.transfer.destinationWarehouseId),
        ...rules.map((r) => r.warehouseId),
      ];
      const warehouses = await warehouseRefs(tx, [
        ...ids,
        ...serials.map((s) => s.warehouseId!).filter(Boolean),
      ]);
      const [locations, lots] = await Promise.all([
        tx.location.findMany({
          where: { id: { in: balances.map((b) => b.locationId).filter((x): x is string => !!x) } },
          select: { id: true, code: true },
        }),
        tx.stockLot.findMany({
          where: { id: { in: balances.map((b) => b.lotId).filter((x): x is string => !!x) } },
        }),
      ]);
      const loc = new Map(locations.map((l) => [l.id, l]));
      const lot = new Map(lots.map((l) => [l.id, l]));

      const sum = (rows: { quantity: Prisma.Decimal }[]) =>
        rows.reduce((s, r) => s.plus(r.quantity), new Prisma.Decimal(0)).toFixed();
      return {
        item,
        warehouses: [...new Set(ids)]
          .map((wid) => {
            const w = warehouses.get(wid);
            const inWh = balances.filter((b) => b.warehouseId === wid);
            const levels = stockLevels({
              sellable: sum(inWh.filter((b) => b.status === 'sellable')),
              quarantine: sum(inWh.filter((b) => b.status === 'quarantine')),
              damaged: sum(inWh.filter((b) => b.status === 'damaged')),
              reserved: qty(reservations.find((r) => r.warehouseId === wid)?._sum.quantity),
            });
            const rule = rules.find((r) => r.warehouseId === wid);
            const transitHere = transit
              .filter((t) => t.transfer.destinationWarehouseId === wid)
              .reduce(
                (s, t) =>
                  s.plus(t.dispatchedQuantity).minus(t.receivedQuantity).minus(t.shortQuantity),
                new Prisma.Decimal(0),
              );
            return {
              warehouse: refOf(w, wid),
              branch: w ? w.branch : { id: wid, name: '—' },
              ...levels,
              quarantine: sum(inWh.filter((b) => b.status === 'quarantine')),
              damaged: sum(inWh.filter((b) => b.status === 'damaged')),
              inTransit: transitHere.toFixed(),
              rule: rule
                ? {
                    minQuantity: rule.minQuantity.toFixed(),
                    targetQuantity: rule.targetQuantity.toFixed(),
                  }
                : null,
            };
          })
          .sort((a, b) => a.warehouse.name.localeCompare(b.warehouse.name)),
        balances: balances
          .map((b) => {
            const l = b.lotId ? lot.get(b.lotId) : undefined;
            return {
              warehouse: refOf(warehouses.get(b.warehouseId), b.warehouseId),
              location: b.locationId
                ? (loc.get(b.locationId) ?? { id: b.locationId, code: '—' })
                : null,
              lot: l ? { id: l.id, code: l.code, expiresOn: day(l.expiresOn) } : null,
              status: b.status,
              quantity: b.quantity.toFixed(),
            };
          })
          .sort(
            (a, b) =>
              a.warehouse.name.localeCompare(b.warehouse.name) ||
              (a.lot?.expiresOn ?? '9999').localeCompare(b.lot?.expiresOn ?? '9999') ||
              (a.location?.code ?? '').localeCompare(b.location?.code ?? ''),
          ),
        serials: serials.map((s) => ({
          id: s.id,
          serial: s.serial,
          status: s.status,
          warehouse: s.warehouseId ? refOf(warehouses.get(s.warehouseId), s.warehouseId) : null,
        })),
        presentations: presentations.map((p) => ({
          id: p.id,
          name: p.name,
          factor: p.factor.toFixed(),
          isBase: p.isBase,
        })),
      };
    });
  }

  /** Lotes de una variante con lo vendible en el depósito (o en todos los visibles). */
  lots(variantId: string, warehouseId?: string): Promise<{ items: LotDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const whs = await this.visibleWarehouses(tx, ctx, warehouseId);
      const [lots, sums] = await Promise.all([
        tx.stockLot.findMany({
          where: { variantId },
          orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { code: 'asc' }],
        }),
        tx.stockBalance.groupBy({
          by: ['lotId'],
          where: { variantId, warehouseId: { in: whs }, status: 'sellable', lotId: { not: null } },
          _sum: { quantity: true },
        }),
      ]);
      const byLot = new Map(sums.map((s) => [s.lotId!, s._sum.quantity]));
      return {
        items: lots.map((l) => ({
          id: l.id,
          code: l.code,
          expiresOn: day(l.expiresOn),
          quantity: qty(byLot.get(l.id)),
        })),
      };
    });
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<InventorySettingsDto> {
    return this.tenantDb.run(async (tx) => toSettings(await tx.inventorySettings.findFirst()));
  }

  updateSettings(input: UpdateInventorySettings): Promise<InventorySettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const current = await tx.inventorySettings.findFirst();
      assertVersion(current?.version ?? 1, input.version);
      const before = toSettings(current);
      const data = {
        ...(input.adjustmentApprovalUnits !== undefined
          ? { adjustmentApprovalUnits: input.adjustmentApprovalUnits }
          : {}),
        ...(input.reservationHours !== undefined
          ? { reservationHours: input.reservationHours }
          : {}),
        updatedBy: ctx.memberId,
      };
      const row = current
        ? await tx.inventorySettings.update({
            where: { organizationId: current.organizationId },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.inventorySettings.create({
            data: { organizationId: currentOrganizationId(), ...data, version: 2 },
          });
      const after = toSettings(row);
      const changes = Object.fromEntries(
        (['adjustmentApprovalUnits', 'reservationHours'] as const)
          .filter((k) => before[k] !== after[k])
          .map((k) => [k, { from: before[k], to: after[k] }]),
      );
      await this.audit.record(tx, {
        category: 'administration',
        action: 'inventory.settings_updated',
        entityType: 'inventory_settings',
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.inventorySettingsUpdated,
        entityType: 'inventory_settings',
        entityId: currentOrganizationId(),
        payload: { fields: Object.keys(changes) },
      });
      return after;
    });
  }
}

function toSettings(
  row: {
    adjustmentApprovalUnits: Prisma.Decimal;
    reservationHours: number | null;
    version: number;
  } | null,
): InventorySettingsDto {
  return {
    adjustmentApprovalUnits: row ? row.adjustmentApprovalUnits.toFixed() : '0',
    reservationHours: row ? row.reservationHours : 72,
    version: row?.version ?? 1,
  };
}
