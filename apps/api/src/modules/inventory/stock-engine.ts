import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type StockOperationKind,
  type StockReason,
  type StockStatus,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { allocateFefo, newId, STOCK_SCALE, type Clock, type StockBucket } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { Outbox } from '../../core/outbox/outbox';
import { conflict, invalid, lockStock, nextNumber } from './inventory-common';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;

/** Línea pedida, en la presentación elegida. */
export interface LineRequest {
  /** Índice de la línea en el pedido: ubica los errores. */
  line: number;
  presentationId: string;
  /** Cantidad positiva en la presentación. */
  quantity: string;
  direction: 'in' | 'out';
  status: StockStatus;
  locationId: string | null;
  /** Lote existente. En salidas sin lote se asigna por vencimiento (FEFO). */
  lotId?: string | null;
  /** Lote a registrar o reutilizar en entradas. */
  lot?: { code: string; expiresOn: string | null } | null;
  serials: string[];
}

/** Movimiento listo para registrar, en unidades base y con signo. */
export interface Draft {
  line: number | null;
  warehouseId: string;
  locationId: string | null;
  variantId: string;
  lotId: string | null;
  status: StockStatus;
  quantity: string;
  presentation: { id: string; quantity: string; factor: string; factorVersion: number } | null;
  serialIds: string[];
}

export interface OperationHeader {
  kind: StockOperationKind;
  status: 'pending_approval' | 'posted';
  warehouseId: string;
  branchId: string;
  reason?: StockReason | null;
  note?: string | null;
  allowNegative?: boolean;
  idempotencyKey?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  reversalOfId?: string | null;
  transferId?: string | null;
  countId?: string | null;
}

interface Resolved {
  presentationId: string;
  variantId: string;
  factor: Dec;
  factorVersion: number;
  tracksStock: boolean;
  tracksLots: boolean;
  tracksExpiry: boolean;
  tracksSerials: boolean;
}

/**
 * Operaciones que no se valorizan con el promedio: el ingreso trae su propio costo (capa) y los
 * movimientos internos no cambian el valor de la existencia.
 */
const NOT_VALUED = new Set<StockOperationKind>([
  'receipt',
  'transfer_out',
  'transfer_in',
  'reclassify',
]);

/** Operaciones cuyas salidas no pueden consumir lo reservado (02 §3). */
const GUARD_AVAILABLE = new Set<StockOperationKind>([
  'issue',
  'transfer_out',
  'reclassify',
  'reversal',
  'return_out',
  'sale',
]);

/**
 * Motor de existencias (02 §3, 05 §15). Una operación registra movimientos inmutables; al
 * confirmarse, actualiza los saldos bajo bloqueo por artículo y depósito y valida que no queden
 * negativos ni se consuma stock reservado. Los saldos son siempre la suma de los movimientos de
 * operaciones confirmadas (o revertidas, que siguen contando junto con su reversión).
 */
@Injectable()
export class StockEngine {
  constructor(
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Armado de movimientos ────────────────────────────────────
  async resolve(tx: Tx, presentationId: string, line: number): Promise<Resolved> {
    const p = await tx.presentation.findUnique({
      where: { id: presentationId },
      include: { variant: { include: { product: true } } },
    });
    if (!p) throw invalid(`lines.${line}.presentationId`, 'not_found');
    const product = p.variant.product;
    if (!product.tracksStock) throw invalid(`lines.${line}.presentationId`, 'not_stocked');
    return {
      presentationId: p.id,
      variantId: p.variantId,
      factor: p.factor,
      factorVersion: p.factorVersion,
      tracksStock: product.tracksStock,
      tracksLots: product.tracksLots,
      tracksExpiry: product.tracksExpiry,
      tracksSerials: product.tracksSerials,
    };
  }

  /**
   * Convierte las líneas pedidas en movimientos. Las salidas se reparten entre los saldos
   * existentes; hay que haber tomado antes el bloqueo de cada artículo (`lockStock`).
   */
  async buildDrafts(
    tx: Tx,
    target: { warehouseId: string; allowNegative: boolean; serialsFrom?: 'stock' | 'transit' },
    lines: LineRequest[],
    resolved: Map<number, Resolved>,
  ): Promise<Draft[]> {
    const drafts: Draft[] = [];
    const taken = new Map<string, Dec>();
    const seenSerials = new Set<string>();
    for (const req of lines) {
      const r = resolved.get(req.line)!;
      const at = `lines.${req.line}`;
      const base = new D(req.quantity).times(r.factor).toDecimalPlaces(STOCK_SCALE);
      if (base.lte(0)) throw invalid(`${at}.quantity`, 'invalid_quantity');
      const snapshot = (q: Dec) => ({
        id: r.presentationId,
        quantity: q.div(r.factor).toDecimalPlaces(STOCK_SCALE).toFixed(),
        factor: r.factor.toFixed(),
        factorVersion: r.factorVersion,
      });

      if (req.locationId) await this.assertLocation(tx, target.warehouseId, req.locationId, at);
      if (r.tracksSerials) {
        if (!base.isInteger()) throw invalid(`${at}.quantity`, 'serials_whole_units');
        if (req.serials.length !== base.toNumber()) throw invalid(`${at}.serials`, 'serials_count');
        for (const s of req.serials) {
          const key = `${r.variantId}:${s.toLowerCase()}`;
          if (seenSerials.has(key)) throw invalid(`${at}.serials`, 'duplicated');
          seenSerials.add(key);
        }
      } else if (req.serials.length) {
        throw invalid(`${at}.serials`, 'serials_not_tracked');
      }
      if (!r.tracksLots && (req.lot || req.lotId)) throw invalid(`${at}.lot`, 'lots_not_tracked');

      if (req.direction === 'in') {
        let lotId = req.lotId ?? null;
        if (req.lot) lotId = await this.lotFor(tx, r, req.lot, at);
        else if (lotId) await this.assertLot(tx, r.variantId, lotId, at);
        else if (r.tracksLots && target.serialsFrom !== 'transit')
          throw invalid(`${at}.lot`, 'lot_required');
        const serialIds = r.tracksSerials
          ? target.serialsFrom === 'transit'
            ? await this.transitSerials(tx, r.variantId, target.warehouseId, req.serials, at)
            : await this.inboundSerials(tx, r.variantId, req.serials, at)
          : [];
        drafts.push({
          line: req.line,
          warehouseId: target.warehouseId,
          locationId: req.locationId,
          variantId: r.variantId,
          lotId,
          status: req.status,
          quantity: base.toFixed(),
          presentation: snapshot(base),
          serialIds,
        });
        continue;
      }

      // Salida: con series, cada serie fija su lote; sin series, FEFO entre los saldos.
      if (req.lotId) await this.assertLot(tx, r.variantId, req.lotId, at);
      const groups: { lotId: string | null | undefined; quantity: Dec; serialIds: string[] }[] = [];
      if (r.tracksSerials) {
        const serials = await this.stockSerials(
          tx,
          r.variantId,
          target.warehouseId,
          req.serials,
          at,
        );
        const byLot = new Map<string | null, string[]>();
        for (const s of serials) {
          if (req.lotId && s.lotId !== req.lotId)
            throw invalid(`${at}.serials`, 'serial_other_lot');
          byLot.set(s.lotId, [...(byLot.get(s.lotId) ?? []), s.id]);
        }
        for (const [lotId, ids] of byLot)
          groups.push({ lotId, quantity: new D(ids.length), serialIds: ids });
      } else {
        groups.push({ lotId: req.lotId ?? undefined, quantity: base, serialIds: [] });
      }

      for (const group of groups) {
        const buckets = await this.buckets(tx, target.warehouseId, r.variantId, req.status, {
          locationId: req.locationId ?? undefined,
          lotId: group.lotId,
        });
        const available = buckets.map((b) => {
          const key = bucketKey(r.variantId, b.locationId, b.lotId, req.status);
          return { ...b, quantity: new D(b.quantity).minus(taken.get(key) ?? 0).toFixed() };
        });
        const { allocations, missing } = allocateFefo(available, group.quantity.toFixed());
        const parts = allocations.map((a) => ({ ...a, quantity: new D(a.quantity) }));
        if (new D(missing).gt(0)) {
          if (!target.allowNegative) throw conflict(`${at}.quantity`, 'insufficient_stock');
          parts.push({
            locationId: req.locationId,
            lotId: group.lotId ?? null,
            quantity: new D(missing),
          });
        }
        let serialAt = 0;
        for (const part of parts) {
          const key = bucketKey(r.variantId, part.locationId, part.lotId, req.status);
          taken.set(key, (taken.get(key) ?? new D(0)).plus(part.quantity));
          const count = r.tracksSerials ? part.quantity.toNumber() : 0;
          drafts.push({
            line: req.line,
            warehouseId: target.warehouseId,
            locationId: part.locationId,
            variantId: r.variantId,
            lotId: part.lotId,
            status: req.status,
            quantity: part.quantity.negated().toFixed(),
            presentation: snapshot(part.quantity),
            serialIds: group.serialIds.slice(serialAt, serialAt + count),
          });
          serialAt += count;
        }
      }
    }
    return drafts;
  }

  /** Saldos de un artículo en un estado del depósito, con el vencimiento de su lote. */
  async buckets(
    tx: Tx,
    warehouseId: string,
    variantId: string,
    status: StockStatus,
    filter: { locationId?: string; lotId?: string | null } = {},
  ): Promise<StockBucket[]> {
    const rows = await tx.stockBalance.findMany({
      where: {
        warehouseId,
        variantId,
        status,
        ...(filter.locationId !== undefined ? { locationId: filter.locationId } : {}),
        ...(filter.lotId !== undefined ? { lotId: filter.lotId } : {}),
        quantity: { gt: 0 },
      },
    });
    const lots = await this.lotExpiry(
      tx,
      rows.map((r) => r.lotId),
    );
    return rows.map((r) => ({
      locationId: r.locationId,
      lotId: r.lotId,
      expiresOn: r.lotId ? (lots.get(r.lotId) ?? null) : null,
      quantity: r.quantity.toFixed(),
    }));
  }

  private async lotExpiry(tx: Tx, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = unique.length
      ? await tx.stockLot.findMany({
          where: { id: { in: unique } },
          select: { id: true, expiresOn: true },
        })
      : [];
    return new Map(
      rows.map((l) => [l.id, l.expiresOn ? l.expiresOn.toISOString().slice(0, 10) : null]),
    );
  }

  async assertLocation(tx: Tx, warehouseId: string, locationId: string, at: string) {
    const loc = await tx.location.findUnique({ where: { id: locationId } });
    if (!loc || loc.warehouseId !== warehouseId) throw invalid(`${at}.locationId`, 'not_found');
    if (!loc.isActive) throw invalid(`${at}.locationId`, 'inactive');
  }

  private async assertLot(tx: Tx, variantId: string, lotId: string, at: string) {
    const lot = await tx.stockLot.findUnique({ where: { id: lotId } });
    if (!lot || lot.variantId !== variantId) throw invalid(`${at}.lotId`, 'not_found');
  }

  /** Lote por código: se reutiliza si existe (con el mismo vencimiento) o se registra. */
  private async lotFor(
    tx: Tx,
    r: Resolved,
    input: { code: string; expiresOn: string | null },
    at: string,
  ) {
    if (r.tracksExpiry && !input.expiresOn) throw invalid(`${at}.lot.expiresOn`, 'required');
    const existing = await tx.stockLot.findFirst({
      where: { variantId: r.variantId, code: input.code },
    });
    const expiresOn = input.expiresOn ? new Date(`${input.expiresOn}T00:00:00Z`) : null;
    if (existing) {
      const same = (existing.expiresOn?.getTime() ?? null) === (expiresOn?.getTime() ?? null);
      if (!same && input.expiresOn) throw conflict(`${at}.lot.expiresOn`, 'lot_expiry_mismatch');
      return existing.id;
    }
    const id = newId();
    await tx.stockLot.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        variantId: r.variantId,
        code: input.code,
        expiresOn: r.tracksExpiry ? expiresOn : null,
      },
    });
    return id;
  }

  /** Series que entran: se registran si son nuevas; no pueden estar ya en stock ni en camino. */
  private async inboundSerials(tx: Tx, variantId: string, serials: string[], at: string) {
    const existing = await tx.stockSerial.findMany({
      where: { variantId, serial: { in: serials } },
    });
    const byKey = new Map(existing.map((s) => [s.serial.toLowerCase(), s]));
    const ids: string[] = [];
    for (const serial of serials) {
      const row = byKey.get(serial.toLowerCase());
      if (row && row.status !== 'out') throw conflict(`${at}.serials`, 'serial_in_stock');
      if (row) {
        ids.push(row.id);
        continue;
      }
      const id = newId();
      await tx.stockSerial.create({
        data: { id, organizationId: currentOrganizationId(), variantId, serial, status: 'out' },
      });
      ids.push(id);
    }
    return ids;
  }

  private async stockSerials(
    tx: Tx,
    variantId: string,
    warehouseId: string,
    serials: string[],
    at: string,
  ) {
    const rows = await tx.stockSerial.findMany({
      where: { variantId, serial: { in: serials } },
    });
    if (rows.length !== serials.length) throw invalid(`${at}.serials`, 'serial_not_found');
    if (rows.some((s) => s.status !== 'in_stock' || s.warehouseId !== warehouseId)) {
      throw conflict(`${at}.serials`, 'serial_not_in_stock');
    }
    return rows;
  }

  private async transitSerials(
    tx: Tx,
    variantId: string,
    warehouseId: string,
    serials: string[],
    at: string,
  ) {
    const rows = await tx.stockSerial.findMany({
      where: { variantId, serial: { in: serials } },
    });
    if (rows.length !== serials.length) throw invalid(`${at}.serials`, 'serial_not_found');
    if (rows.some((s) => s.status !== 'in_transit' || s.warehouseId !== warehouseId)) {
      throw conflict(`${at}.serials`, 'serial_not_in_transit');
    }
    return rows.map((s) => s.id);
  }

  // ── Registro y confirmación ──────────────────────────────────
  /** Registra la operación con sus movimientos. Si nace confirmada, la confirma. */
  async record(
    tx: Tx,
    header: OperationHeader,
    drafts: Draft[],
    actor: string | null,
    options: { transitTo?: string } = {},
  ): Promise<string> {
    return (await this.recordDetailed(tx, header, drafts, actor, options)).id;
  }

  /** Como `record`, y devuelve el id de cada movimiento en el orden de los borradores. */
  async recordDetailed(
    tx: Tx,
    header: OperationHeader,
    drafts: Draft[],
    actor: string | null,
    options: { transitTo?: string } = {},
  ): Promise<{ id: string; number: string; movementIds: string[] }> {
    const organizationId = currentOrganizationId();
    const id = newId();
    const number = await nextNumber(tx, 'stock_operation', 'OP');
    const movementIds: string[] = [];
    await tx.stockOperation.create({
      data: {
        id,
        organizationId,
        branchId: header.branchId,
        warehouseId: header.warehouseId,
        number,
        kind: header.kind,
        status: 'pending_approval',
        reason: header.reason ?? null,
        note: header.note ?? null,
        allowNegative: header.allowNegative ?? false,
        idempotencyKey: header.idempotencyKey ?? null,
        sourceType: header.sourceType ?? null,
        sourceId: header.sourceId ?? null,
        reversalOfId: header.reversalOfId ?? null,
        transferId: header.transferId ?? null,
        countId: header.countId ?? null,
        createdBy: actor,
      },
    });
    for (const d of drafts) {
      const movementId = newId();
      movementIds.push(movementId);
      await tx.stockMovement.create({
        data: {
          id: movementId,
          organizationId,
          operationId: id,
          warehouseId: d.warehouseId,
          locationId: d.locationId,
          variantId: d.variantId,
          lotId: d.lotId,
          status: d.status,
          quantity: d.quantity,
          presentationId: d.presentation?.id ?? null,
          presentationQuantity: d.presentation?.quantity ?? null,
          factor: d.presentation?.factor ?? null,
          factorVersion: d.presentation?.factorVersion ?? null,
        },
      });
      if (d.serialIds.length) {
        await tx.stockMovementSerial.createMany({
          data: d.serialIds.map((serialId) => ({ organizationId, movementId, serialId })),
        });
      }
    }
    if (header.status === 'posted') await this.post(tx, id, actor, options);
    return { id, number, movementIds };
  }

  /**
   * Capas de costo de los ingresos (D07): una por movimiento que entra con costo conocido. La
   * reversión de un ingreso registra la capa con cantidad negativa. Sólo inserción.
   */
  async addCostLayers(
    tx: Tx,
    layers: {
      movementId: string;
      variantId: string;
      warehouseId: string;
      lotId: string | null;
      quantity: string;
      unitCost: string;
      currency: string;
      unitCostBase: string | null;
      sourceType: string;
      sourceId: string;
    }[],
  ): Promise<void> {
    if (!layers.length) return;
    const organizationId = currentOrganizationId();
    const occurredAt = this.clock.now();
    await tx.stockCostLayer.createMany({
      data: layers.map((l) => ({ id: newId(), organizationId, occurredAt, ...l })),
    });
    await this.reaverage(tx, layers);
  }

  /**
   * Costo promedio ponderado (P05). Las capas llegan con su movimiento ya confirmado, así que la
   * existencia anterior es la actual menos lo que entra: promedio = (anterior × promedio + entrada
   * × costo) / actual. Una capa negativa (reversión de un ingreso) retira su aporte. Sin costo en
   * moneda base la capa no cambia el promedio. Si la existencia queda en cero o menos, se conserva.
   */
  private async reaverage(
    tx: Tx,
    layers: { variantId: string; quantity: string; unitCostBase: string | null }[],
  ) {
    const org = currentOrganizationId();
    const byVariant = new Map<string, { quantity: Dec; value: Dec }>();
    for (const l of layers) {
      if (l.unitCostBase === null) continue;
      const q = new D(l.quantity);
      const acc = byVariant.get(l.variantId) ?? { quantity: new D(0), value: new D(0) };
      byVariant.set(l.variantId, {
        quantity: acc.quantity.plus(q),
        value: acc.value.plus(q.times(l.unitCostBase)),
      });
    }
    for (const variantId of [...byVariant.keys()].sort()) {
      const { quantity: q, value } = byVariant.get(variantId)!;
      if (q.isZero()) continue;
      await tx.$executeRaw`
        INSERT INTO stock_cost (id, organization_id, variant_id, quantity, updated_at)
        VALUES (${newId()}::uuid, ${org}::uuid, ${variantId}::uuid, 0, now())
        ON CONFLICT (organization_id, variant_id) DO NOTHING`;
      const [row] = await tx.$queryRaw<{ quantity: string; average_cost: string | null }[]>`
        SELECT quantity::text AS quantity, average_cost::text AS average_cost FROM stock_cost
        WHERE organization_id = ${org}::uuid AND variant_id = ${variantId}::uuid FOR UPDATE`;
      const total = new D(row!.quantity);
      if (total.lte(0)) continue;
      const before = D.max(total.minus(q), 0);
      const average =
        row!.average_cost === null || before.isZero()
          ? q.gt(0)
            ? value.div(q)
            : null
          : before.times(row!.average_cost).plus(value).div(total);
      if (average === null || average.lt(0)) continue;
      await tx.$executeRaw`
        UPDATE stock_cost SET average_cost = ${average.toDecimalPlaces(6).toFixed()}::numeric,
          updated_at = now()
        WHERE organization_id = ${org}::uuid AND variant_id = ${variantId}::uuid`;
    }
  }

  /**
   * Suma lo confirmado a la existencia valorizada de cada artículo y, salvo en ingresos y
   * movimientos internos, registra el costo del movimiento con el promedio vigente. Un artículo por
   * vez y siempre en el mismo orden, para no cruzar bloqueos con otras operaciones.
   */
  private async value(
    tx: Tx,
    op: {
      id: string;
      kind: StockOperationKind;
      branchId: string;
      reversalOfId: string | null;
      sourceType: string | null;
      sourceId: string | null;
      movements: { id: string; warehouseId: string; variantId: string; quantity: Dec }[];
    },
    occurredAt: Date,
  ) {
    const org = currentOrganizationId();
    let valued = !NOT_VALUED.has(op.kind);
    if (valued && op.kind === 'reversal' && op.reversalOfId) {
      const original = await tx.stockOperation.findUnique({
        where: { id: op.reversalOfId },
        select: { kind: true },
      });
      valued = !original || !NOT_VALUED.has(original.kind);
    }
    const byVariant = new Map<string, Dec>();
    for (const m of op.movements)
      byVariant.set(m.variantId, (byVariant.get(m.variantId) ?? new D(0)).plus(m.quantity));
    const average = new Map<string, string | null>();
    for (const variantId of [...byVariant.keys()].sort()) {
      const [row] = await tx.$queryRaw<{ average_cost: string | null }[]>`
        INSERT INTO stock_cost (id, organization_id, variant_id, quantity, updated_at)
        VALUES (${newId()}::uuid, ${org}::uuid, ${variantId}::uuid,
          ${byVariant.get(variantId)!.toFixed()}::numeric, now())
        ON CONFLICT (organization_id, variant_id)
        DO UPDATE SET quantity = stock_cost.quantity + EXCLUDED.quantity, updated_at = now()
        RETURNING average_cost::text AS average_cost`;
      average.set(variantId, row?.average_cost ?? null);
    }
    if (!valued) return;
    const entries = op.movements
      .filter((m) => !m.quantity.isZero())
      .map((m) => {
        const cost = average.get(m.variantId) ?? null;
        return {
          id: newId(),
          organizationId: org,
          movementId: m.id,
          operationId: op.id,
          kind: op.kind,
          branchId: op.branchId,
          warehouseId: m.warehouseId,
          variantId: m.variantId,
          quantity: m.quantity,
          unitCost: cost,
          amount: cost === null ? null : m.quantity.times(cost).toDecimalPlaces(4),
          sourceType: op.sourceType,
          sourceId: op.sourceId,
          occurredAt,
        };
      });
    if (entries.length) await tx.stockValuationEntry.createMany({ data: entries });
  }

  /**
   * Confirma una operación pendiente: aplica sus movimientos a los saldos y a las series. Falla
   * (sin cambiar nada: la transacción se revierte) si deja un saldo negativo o consume lo
   * reservado, salvo que la operación admita negativos.
   */
  async post(
    tx: Tx,
    operationId: string,
    actor: string | null,
    options: { transitTo?: string } = {},
  ) {
    const op = await tx.stockOperation.findUniqueOrThrow({
      where: { id: operationId },
      include: { movements: { include: { serials: true } } },
    });
    const keys = op.movements.map((m) => ({ warehouseId: m.warehouseId, variantId: m.variantId }));
    await lockStock(tx, keys);
    const org = currentOrganizationId();
    const guarded = GUARD_AVAILABLE.has(op.kind) && !op.allowNegative;
    const checkAvailable = new Map<string, { warehouseId: string; variantId: string }>();
    // Primero las salidas: una serie que sale y vuelve a entrar (reclasificación) queda en orden.
    const ordered = [...op.movements].sort((a, b) => a.quantity.comparedTo(b.quantity));
    for (const m of ordered) {
      const rows = await tx.$queryRaw<{ quantity: string }[]>`
        INSERT INTO stock_balance
          (id, organization_id, warehouse_id, location_id, variant_id, lot_id, status, quantity, updated_at)
        VALUES (${newId()}::uuid, ${org}::uuid, ${m.warehouseId}::uuid, ${m.locationId}::uuid,
          ${m.variantId}::uuid, ${m.lotId}::uuid, ${m.status}::stock_status, ${m.quantity.toFixed()}::numeric, now())
        ON CONFLICT (organization_id, warehouse_id, location_id, variant_id, lot_id, status)
        DO UPDATE SET quantity = stock_balance.quantity + EXCLUDED.quantity, updated_at = now()
        RETURNING quantity::text AS quantity`;
      const after = new D(rows[0]!.quantity);
      if (m.quantity.lt(0)) {
        if (after.lt(0) && !op.allowNegative) throw conflict('lines', 'insufficient_stock');
        if (guarded && m.status === 'sellable') {
          checkAvailable.set(`${m.warehouseId}:${m.variantId}`, {
            warehouseId: m.warehouseId,
            variantId: m.variantId,
          });
        }
      }
      await this.moveSerials(
        tx,
        op.kind,
        m.warehouseId,
        m.quantity,
        m.lotId,
        m.serials.map((s) => s.serialId),
        options.transitTo,
      );
    }
    for (const key of checkAvailable.values()) {
      if ((await this.available(tx, key.warehouseId, key.variantId)).lt(0)) {
        throw conflict('lines', 'insufficient_available');
      }
    }
    const now = this.clock.now();
    await this.value(tx, op, now);
    await tx.stockOperation.update({
      where: { id: op.id },
      data: { status: 'posted', postedAt: now, postedBy: actor, version: { increment: 1 } },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.stockOperationPosted,
      entityType: 'stock_operation',
      entityId: op.id,
      payload: {
        number: op.number,
        kind: op.kind,
        warehouseId: op.warehouseId,
        branchId: op.branchId,
        lines: op.movements.map((m) => ({
          variantId: m.variantId,
          lotId: m.lotId,
          status: m.status,
          quantity: m.quantity.toFixed(),
        })),
      },
    });
    await this.refreshLowStock(tx, keys);
  }

  private async moveSerials(
    tx: Tx,
    kind: StockOperationKind,
    warehouseId: string,
    quantity: Dec,
    lotId: string | null,
    serialIds: string[],
    transitTo?: string,
  ) {
    if (!serialIds.length) return;
    const rows = await tx.stockSerial.findMany({ where: { id: { in: serialIds } } });
    for (const s of rows) {
      if (quantity.gt(0)) {
        const ok =
          kind === 'transfer_in'
            ? s.status === 'in_transit' && s.warehouseId === warehouseId
            : s.status === 'out';
        if (!ok)
          throw conflict(
            'serials',
            kind === 'transfer_in' ? 'serial_not_in_transit' : 'serial_in_stock',
          );
        await tx.stockSerial.update({
          where: { id: s.id },
          data: { status: 'in_stock', warehouseId, lotId },
        });
      } else {
        if (s.status !== 'in_stock' || s.warehouseId !== warehouseId) {
          throw conflict('serials', 'serial_not_in_stock');
        }
        const transit = kind === 'transfer_out' && transitTo;
        await tx.stockSerial.update({
          where: { id: s.id },
          data: transit
            ? { status: 'in_transit', warehouseId: transitTo }
            : { status: 'out', warehouseId: null },
        });
      }
    }
  }

  // ── Niveles ──────────────────────────────────────────────────
  /** Disponible = vendible − reservado activo, en un depósito. */
  async available(tx: Tx, warehouseId: string, variantId: string): Promise<Dec> {
    const [sellable, reserved] = await Promise.all([
      tx.stockBalance.aggregate({
        where: { warehouseId, variantId, status: 'sellable' },
        _sum: { quantity: true },
      }),
      tx.stockReservation.aggregate({
        where: { warehouseId, variantId, status: 'active' },
        _sum: { quantity: true },
      }),
    ]);
    return new D(sellable._sum.quantity ?? 0).minus(reserved._sum.quantity ?? 0);
  }

  /**
   * Alerta de stock bajo (02 §3): un evento por cada vez que el disponible cruza el mínimo hacia
   * abajo; se rearma cuando vuelve a alcanzarlo.
   */
  async refreshLowStock(tx: Tx, keys: { warehouseId: string; variantId: string }[]) {
    const unique = new Map(keys.map((k) => [`${k.warehouseId}:${k.variantId}`, k]));
    if (!unique.size) return;
    const rules = await tx.replenishmentRule.findMany({
      where: {
        OR: [...unique.values()].map((k) => ({
          warehouseId: k.warehouseId,
          variantId: k.variantId,
        })),
      },
    });
    for (const rule of rules) {
      const available = await this.available(tx, rule.warehouseId, rule.variantId);
      const below = available.lt(rule.minQuantity);
      if (below && !rule.belowSince) {
        await tx.replenishmentRule.update({
          where: { id: rule.id },
          data: { belowSince: this.clock.now() },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.inventoryLowStock,
          entityType: 'replenishment_rule',
          entityId: rule.id,
          payload: {
            warehouseId: rule.warehouseId,
            variantId: rule.variantId,
            available: available.toFixed(),
            minQuantity: rule.minQuantity.toFixed(),
            targetQuantity: rule.targetQuantity.toFixed(),
          },
        });
      } else if (!below && rule.belowSince) {
        await tx.replenishmentRule.update({ where: { id: rule.id }, data: { belowSince: null } });
      }
    }
  }
}

const bucketKey = (
  variantId: string,
  locationId: string | null,
  lotId: string | null,
  status: string,
) => `${variantId}:${locationId ?? '-'}:${lotId ?? '-'}:${status}`;
