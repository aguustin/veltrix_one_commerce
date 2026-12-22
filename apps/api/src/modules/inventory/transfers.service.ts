import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CloseTransfer,
  type CreateTransfer,
  type DispatchTransfer,
  type ReceiveTransfer,
  type TransferDto,
  type TransferPage,
  type TransferQuery,
  type UpdateTransfer,
  type VersionOnly,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, STOCK_SCALE, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  assertVersion,
  branchesWith,
  canInBranch,
  conflict,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  missingItem,
  nextNumber,
  notFound,
  refOf,
  stockItems,
  warehouseRefs,
} from './inventory-common';
import { OperationsService } from './operations.service';
import { StockEngine, type LineRequest } from './stock-engine';

const D = Prisma.Decimal;
const OPEN = ['dispatched', 'partially_received'] as const;
type TransferRow = Prisma.StockTransferGetPayload<{ include: { lines: true } }>;

/**
 * Transferencias entre depósitos (02 §3): el despacho saca el stock del origen y lo deja en
 * camino; la recepción (total o parcial) lo ingresa en el destino con su estado; el cierre da por
 * perdido lo que no llegó.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly operations: OperationsService,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  create(input: CreateTransfer): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.stockTransfer.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, repeated.id);
      const origin = await this.operations.warehouseFor(
        tx,
        ctx,
        input.originWarehouseId,
        'inventory.transfer',
        'originWarehouseId',
      );
      const destination = await tx.warehouse.findUnique({
        where: { id: input.destinationWarehouseId },
      });
      if (!destination) throw invalid('destinationWarehouseId', 'not_found');
      if (!destination.isActive) throw invalid('destinationWarehouseId', 'inactive');
      const id = newId();
      await tx.stockTransfer.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number: await nextNumber(tx, 'stock_transfer', 'TR'),
          originWarehouseId: origin.id,
          destinationWarehouseId: destination.id,
          originBranchId: origin.branchId,
          destinationBranchId: destination.branchId,
          status: 'draft',
          note: input.note,
          idempotencyKey: input.idempotencyKey,
          createdBy: ctx.memberId,
        },
      });
      await this.writeLines(tx, id, input.lines);
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_transfer.created',
        entityType: 'stock_transfer',
        entityId: id,
        branchId: origin.branchId,
        context: { origin: origin.id, destination: destination.id, lines: input.lines.length },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockTransferCreated,
        entityType: 'stock_transfer',
        entityId: id,
        payload: { originWarehouseId: origin.id, destinationWarehouseId: destination.id },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  private async writeLines(tx: Tx, transferId: string, lines: CreateTransfer['lines']) {
    const organizationId = currentOrganizationId();
    for (const [i, line] of lines.entries()) {
      const r = await this.engine.resolve(tx, line.presentationId, i);
      const base = new D(line.quantity).times(r.factor).toDecimalPlaces(STOCK_SCALE);
      if (base.lte(0)) throw invalid(`lines.${i}.quantity`, 'invalid_quantity');
      if (r.tracksSerials && !base.isInteger())
        throw invalid(`lines.${i}.quantity`, 'serials_whole_units');
      if (line.lotId) {
        const lot = await tx.stockLot.findUnique({ where: { id: line.lotId } });
        if (!lot || lot.variantId !== r.variantId) throw invalid(`lines.${i}.lotId`, 'not_found');
      }
      await tx.stockTransferLine.create({
        data: {
          id: newId(),
          organizationId,
          transferId,
          variantId: r.variantId,
          lotId: line.lotId,
          presentationId: r.presentationId,
          presentationQuantity: line.quantity,
          factor: r.factor,
          factorVersion: r.factorVersion,
          quantity: base.toFixed(),
        },
      });
    }
  }

  update(id: string, input: UpdateTransfer): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      this.access.assertBranch(ctx, 'inventory.transfer', t.originBranchId);
      assertVersion(t.version, input.version);
      if (t.status !== 'draft') throw conflict('status', 'not_draft');
      if (input.lines) {
        // Las líneas de un borrador no tienen movimientos: se reemplazan.
        await tx.stockTransferLine.deleteMany({ where: { transferId: id } });
        await this.writeLines(tx, id, input.lines);
      }
      await tx.stockTransfer.update({
        where: { id },
        data: {
          ...(input.note !== undefined ? { note: input.note } : {}),
          version: { increment: 1 },
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  cancel(id: string, input: VersionOnly): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      this.access.assertBranch(ctx, 'inventory.transfer', t.originBranchId);
      assertVersion(t.version, input.version);
      if (t.status !== 'draft') throw conflict('status', 'not_draft');
      await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'cancelled',
          closedAt: this.clock.now(),
          closedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_transfer.cancelled',
        entityType: 'stock_transfer',
        entityId: id,
        branchId: t.originBranchId,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockTransferCancelled,
        entityType: 'stock_transfer',
        entityId: id,
        payload: { number: t.number },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /**
   * Despacho: sale el stock vendible del origen (sin consumir lo reservado). Una línea sin lote de
   * un artículo con lotes se divide en una línea por lote asignado, para recibir cada lote.
   */
  dispatch(id: string, input: DispatchTransfer): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      this.access.assertBranch(ctx, 'inventory.transfer', t.originBranchId);
      const repeated = await tx.stockOperation.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, id);
      assertVersion(t.version, input.version);
      if (t.status !== 'draft') throw conflict('status', 'not_draft');
      const origin = await tx.warehouse.findUniqueOrThrow({ where: { id: t.originWarehouseId } });
      const destination = await tx.warehouse.findUniqueOrThrow({
        where: { id: t.destinationWarehouseId },
      });
      if (!origin.isActive) throw invalid('originWarehouseId', 'inactive');
      if (!destination.isActive) throw invalid('destinationWarehouseId', 'inactive');

      await lockStock(
        tx,
        t.lines.map((l) => ({ warehouseId: origin.id, variantId: l.variantId })),
      );
      const serials = new Map(input.serials.map((s) => [s.lineId, s.serials]));
      const locations = new Map(input.locations.map((l) => [l.lineId, l.locationId]));
      const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
      const requests: LineRequest[] = [];
      for (const [i, line] of t.lines.entries()) {
        const r = await this.engine.resolve(tx, line.presentationId!, i);
        // La línea ya está en unidades base: se despacha con factor 1 y se conserva su presentación.
        resolved.set(i, {
          ...r,
          presentationId: line.presentationId!,
          factor: new D(1),
          factorVersion: line.factorVersion ?? r.factorVersion,
        });
        requests.push({
          line: i,
          presentationId: line.presentationId!,
          quantity: line.quantity.toFixed(),
          direction: 'out',
          status: 'sellable',
          locationId: locations.get(line.id) ?? null,
          lotId: line.lotId,
          serials: serials.get(line.id) ?? [],
        });
      }
      const drafts = await this.engine.buildDrafts(
        tx,
        { warehouseId: origin.id, allowNegative: false },
        requests,
        resolved,
      );
      // Restaurar la presentación original de cada línea en los movimientos.
      for (const d of drafts) {
        const line = t.lines[d.line!]!;
        const q = new D(d.quantity).abs();
        d.presentation =
          line.presentationId && line.factor
            ? {
                id: line.presentationId,
                quantity: q.div(line.factor).toDecimalPlaces(STOCK_SCALE).toFixed(),
                factor: line.factor.toFixed(),
                factorVersion: line.factorVersion ?? 1,
              }
            : null;
      }
      const operationId = await this.engine.record(
        tx,
        {
          kind: 'transfer_out',
          status: 'posted',
          warehouseId: origin.id,
          branchId: origin.branchId,
          transferId: t.id,
          idempotencyKey: input.idempotencyKey,
        },
        drafts,
        ctx.memberId,
        { transitTo: destination.id },
      );

      // Dividir por lote las líneas que se asignaron a varios lotes.
      const organizationId = currentOrganizationId();
      for (const [i, line] of t.lines.entries()) {
        const parts = new Map<string | null, Prisma.Decimal>();
        for (const d of drafts.filter((x) => x.line === i)) {
          parts.set(d.lotId, (parts.get(d.lotId) ?? new D(0)).plus(new D(d.quantity).abs()));
        }
        const entries = [...parts.entries()];
        const [first, ...rest] = entries;
        await tx.stockTransferLine.update({
          where: { id: line.id },
          data: {
            lotId: first![0],
            quantity: first![1].toFixed(),
            dispatchedQuantity: first![1].toFixed(),
            ...this.presentationShare(line, first![1]),
          },
        });
        for (const [lotId, q] of rest) {
          await tx.stockTransferLine.create({
            data: {
              id: newId(),
              organizationId,
              transferId: t.id,
              variantId: line.variantId,
              lotId,
              presentationId: line.presentationId,
              factor: line.factor,
              factorVersion: line.factorVersion,
              quantity: q.toFixed(),
              dispatchedQuantity: q.toFixed(),
              ...this.presentationShare(line, q),
            },
          });
        }
      }
      await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'dispatched',
          dispatchedAt: this.clock.now(),
          dispatchedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_transfer.dispatched',
        entityType: 'stock_transfer',
        entityId: id,
        branchId: t.originBranchId,
        context: { operationId },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockTransferDispatched,
        entityType: 'stock_transfer',
        entityId: id,
        payload: { number: t.number, operationId, destinationWarehouseId: destination.id },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  private presentationShare(line: TransferRow['lines'][number], q: Prisma.Decimal) {
    return line.factor
      ? { presentationQuantity: q.div(line.factor).toDecimalPlaces(STOCK_SCALE).toFixed() }
      : {};
  }

  /** Recepción total o parcial en el destino, con el estado y la ubicación de cada parte. */
  receive(id: string, input: ReceiveTransfer): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      this.access.assertBranch(ctx, 'inventory.transfer', t.destinationBranchId);
      const repeated = await tx.stockOperation.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, id);
      assertVersion(t.version, input.version);
      if (!OPEN.includes(t.status as (typeof OPEN)[number]))
        throw conflict('status', 'not_in_transit');
      const destination = await tx.warehouse.findUniqueOrThrow({
        where: { id: t.destinationWarehouseId },
      });
      const lines = new Map(t.lines.map((l) => [l.id, l]));
      await lockStock(
        tx,
        t.lines.map((l) => ({ warehouseId: destination.id, variantId: l.variantId })),
      );

      const pending = new Map(
        t.lines.map((l) => [
          l.id,
          l.dispatchedQuantity.minus(l.receivedQuantity).minus(l.shortQuantity),
        ]),
      );
      const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
      const requests: LineRequest[] = [];
      for (const [i, part] of input.lines.entries()) {
        const line = lines.get(part.lineId);
        if (!line) throw invalid(`lines.${i}.lineId`, 'not_found');
        const q = new D(part.quantity);
        const left = pending.get(line.id)!;
        if (q.gt(left)) throw invalid(`lines.${i}.quantity`, 'exceeds_in_transit');
        pending.set(line.id, left.minus(q));
        const r = await this.engine.resolve(tx, line.presentationId!, i);
        resolved.set(i, { ...r, factor: new D(1) });
        requests.push({
          line: i,
          presentationId: line.presentationId!,
          quantity: q.toFixed(),
          direction: 'in',
          status: part.status,
          locationId: part.locationId,
          lotId: line.lotId,
          serials: part.serials,
        });
      }
      const drafts = await this.engine.buildDrafts(
        tx,
        { warehouseId: destination.id, allowNegative: false, serialsFrom: 'transit' },
        requests,
        resolved,
      );
      for (const d of drafts) {
        const line = lines.get(input.lines[d.line!]!.lineId)!;
        const q = new D(d.quantity);
        d.presentation =
          line.presentationId && line.factor
            ? {
                id: line.presentationId,
                quantity: q.div(line.factor).toDecimalPlaces(STOCK_SCALE).toFixed(),
                factor: line.factor.toFixed(),
                factorVersion: line.factorVersion ?? 1,
              }
            : null;
      }
      await this.assertTransitSerials(
        tx,
        t.id,
        drafts.flatMap((d) => d.serialIds),
      );
      const operationId = await this.engine.record(
        tx,
        {
          kind: 'transfer_in',
          status: 'posted',
          warehouseId: destination.id,
          branchId: destination.branchId,
          transferId: t.id,
          idempotencyKey: input.idempotencyKey,
        },
        drafts,
        ctx.memberId,
      );
      const received = new Map<string, Prisma.Decimal>();
      for (const part of input.lines) {
        received.set(part.lineId, (received.get(part.lineId) ?? new D(0)).plus(part.quantity));
      }
      for (const [lineId, q] of received) {
        await tx.stockTransferLine.update({
          where: { id: lineId },
          data: { receivedQuantity: { increment: q.toFixed() } },
        });
      }
      const complete = [...pending.values()].every((q) => q.lte(0));
      await tx.stockTransfer.update({
        where: { id },
        data: {
          status: complete ? 'received' : 'partially_received',
          receivedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_transfer.received',
        entityType: 'stock_transfer',
        entityId: id,
        branchId: t.destinationBranchId,
        context: { operationId, complete },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockTransferReceived,
        entityType: 'stock_transfer',
        entityId: id,
        payload: { number: t.number, operationId, complete },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Las series recibidas tienen que haber salido en esta transferencia. */
  private async assertTransitSerials(tx: Tx, transferId: string, serialIds: string[]) {
    if (!serialIds.length) return;
    const shipped = await tx.stockMovementSerial.count({
      where: {
        serialId: { in: serialIds },
        movement: { operation: { transferId, kind: 'transfer_out' } },
      },
    });
    if (shipped !== serialIds.length) throw conflict('serials', 'serial_not_in_transfer');
  }

  /** Cierre: lo que no llegó queda como faltante (sus series, fuera de stock). */
  close(id: string, input: CloseTransfer): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      if (
        !canInBranch(ctx, 'inventory.transfer', t.destinationBranchId) &&
        !canInBranch(ctx, 'inventory.transfer', t.originBranchId)
      ) {
        this.access.assertBranch(ctx, 'inventory.transfer', t.destinationBranchId);
      }
      assertVersion(t.version, input.version);
      if (!OPEN.includes(t.status as (typeof OPEN)[number]))
        throw conflict('status', 'not_in_transit');
      const shorts: { lineId: string; variantId: string; quantity: string }[] = [];
      for (const line of t.lines) {
        const left = line.dispatchedQuantity.minus(line.receivedQuantity).minus(line.shortQuantity);
        if (left.lte(0)) continue;
        shorts.push({ lineId: line.id, variantId: line.variantId, quantity: left.toFixed() });
        await tx.stockTransferLine.update({
          where: { id: line.id },
          data: { shortQuantity: { increment: left.toFixed() } },
        });
      }
      const lost = await this.serialsInTransit(tx, t.id);
      for (const ids of lost.values()) {
        await tx.stockSerial.updateMany({
          where: { id: { in: ids.map((s) => s.id) }, status: 'in_transit' },
          data: { status: 'out', warehouseId: null },
        });
      }
      await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'closed',
          closedAt: this.clock.now(),
          closedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_transfer.closed',
        entityType: 'stock_transfer',
        entityId: id,
        branchId: t.destinationBranchId,
        context: { shorts, ...(input.note ? { note: input.note } : {}) },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockTransferClosed,
        entityType: 'stock_transfer',
        entityId: id,
        payload: { number: t.number, shorts },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  list(query: TransferQuery): Promise<TransferPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const allowed = branchesWith(ctx, 'inventory.view');
      const rows = await tx.stockTransfer.findMany({
        where: {
          AND: [
            allowed === 'all'
              ? {}
              : {
                  OR: [
                    { originBranchId: { in: [...allowed] } },
                    { destinationBranchId: { in: [...allowed] } },
                  ],
                },
            query.status ? { status: query.status } : {},
            query.warehouseId
              ? {
                  OR: [
                    { originWarehouseId: query.warehouseId },
                    { destinationWarehouseId: query.warehouseId },
                  ],
                }
              : {},
            page.where ?? {},
          ],
        },
        include: { lines: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const headers = await this.headers(tx, result.items);
      return {
        items: result.items.map((t) => ({
          ...headers.get(t.id)!,
          lineCount: t.lines.length,
          inTransit: t.lines
            .reduce(
              (s, l) =>
                s.plus(l.dispatchedQuantity).minus(l.receivedQuantity).minus(l.shortQuantity),
              new D(0),
            )
            .toFixed(),
        })),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<TransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  private async load(tx: Tx, ctx: AccessContext, id: string): Promise<TransferRow> {
    const t = await tx.stockTransfer.findUnique({
      where: { id },
      include: { lines: { orderBy: [{ id: 'asc' }] } },
    });
    if (!t || !this.visible(ctx, t)) throw notFound();
    return t;
  }

  private visible(ctx: AccessContext, t: { originBranchId: string; destinationBranchId: string }) {
    return (
      canInBranch(ctx, 'inventory.view', t.originBranchId) ||
      canInBranch(ctx, 'inventory.view', t.destinationBranchId)
    );
  }

  /** Series despachadas que aún no se recibieron, por línea (variante y lote). */
  private async serialsInTransit(tx: Tx, transferId: string) {
    const rows = await tx.stockMovementSerial.findMany({
      where: {
        movement: { operation: { transferId, kind: 'transfer_out' } },
        serial: { status: 'in_transit' },
      },
      include: { serial: true, movement: { select: { variantId: true, lotId: true } } },
    });
    const byKey = new Map<string, { id: string; serial: string }[]>();
    for (const r of rows) {
      const key = `${r.movement.variantId}:${r.movement.lotId ?? '-'}`;
      byKey.set(key, [...(byKey.get(key) ?? []), { id: r.serial.id, serial: r.serial.serial }]);
    }
    return byKey;
  }

  private async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<TransferDto> {
    const t = await this.load(tx, ctx, id);
    const [headers, items, lots, presentations, operations, transit] = await Promise.all([
      this.headers(tx, [t]),
      stockItems(
        tx,
        t.lines.map((l) => l.variantId),
      ),
      tx.stockLot.findMany({
        where: { id: { in: t.lines.map((l) => l.lotId).filter((x): x is string => !!x) } },
        select: { id: true, code: true },
      }),
      tx.presentation.findMany({
        where: { id: { in: t.lines.map((l) => l.presentationId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
      tx.stockOperation.findMany({
        where: { transferId: t.id },
        select: { id: true, number: true, kind: true, postedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.serialsInTransit(tx, t.id),
    ]);
    const lot = new Map(lots.map((l) => [l.id, l]));
    const pres = new Map(presentations.map((p) => [p.id, p.name]));
    const header = headers.get(t.id)!;
    const canOrigin = canInBranch(ctx, 'inventory.transfer', t.originBranchId);
    const canDestination = canInBranch(ctx, 'inventory.transfer', t.destinationBranchId);
    const open = OPEN.includes(t.status as (typeof OPEN)[number]);
    return {
      ...header,
      lines: t.lines.map((l) => ({
        id: l.id,
        item: items.get(l.variantId) ?? missingItem(l.variantId),
        lot: l.lotId ? (lot.get(l.lotId) ?? null) : null,
        presentation:
          l.presentationId && l.presentationQuantity
            ? {
                id: l.presentationId,
                name: pres.get(l.presentationId) ?? '—',
                quantity: l.presentationQuantity.toFixed(),
              }
            : null,
        quantity: l.quantity.toFixed(),
        dispatchedQuantity: l.dispatchedQuantity.toFixed(),
        receivedQuantity: l.receivedQuantity.toFixed(),
        shortQuantity: l.shortQuantity.toFixed(),
        inTransit: l.dispatchedQuantity.minus(l.receivedQuantity).minus(l.shortQuantity).toFixed(),
        serialsInTransit: (transit.get(`${l.variantId}:${l.lotId ?? '-'}`) ?? []).map(
          (s) => s.serial,
        ),
      })),
      operations: operations.map((o) => ({ ...o, postedAt: o.postedAt?.toISOString() ?? null })),
      can: {
        edit: t.status === 'draft' && canOrigin,
        dispatch: t.status === 'draft' && canOrigin,
        receive: open && canDestination,
        close: open && (canOrigin || canDestination),
      },
    };
  }

  private async headers(tx: Tx, rows: Prisma.StockTransferGetPayload<object>[]) {
    const [warehouses, members] = await Promise.all([
      warehouseRefs(
        tx,
        rows.flatMap((t) => [t.originWarehouseId, t.destinationWarehouseId]),
      ),
      memberRefs(
        tx,
        rows.map((t) => t.createdBy),
      ),
    ]);
    const end = (wid: string, branchId: string) => {
      const w = warehouses.get(wid);
      return { ...refOf(w, wid), branch: w ? w.branch : { id: branchId, name: '—' } };
    };
    return new Map(
      rows.map((t) => [
        t.id,
        {
          id: t.id,
          number: t.number,
          status: t.status,
          origin: end(t.originWarehouseId, t.originBranchId),
          destination: end(t.destinationWarehouseId, t.destinationBranchId),
          note: t.note,
          createdAt: t.createdAt.toISOString(),
          createdBy: memberOf(members, t.createdBy),
          dispatchedAt: t.dispatchedAt?.toISOString() ?? null,
          receivedAt: t.receivedAt?.toISOString() ?? null,
          closedAt: t.closedAt?.toISOString() ?? null,
          version: t.version,
        },
      ]),
    );
  }
}
