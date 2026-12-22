import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CreateOperation,
  type DecideOperation,
  type MovementPage,
  type MovementQuery,
  type OperationDto,
  type OperationPage,
  type OperationQuery,
  type ReverseOperation,
  type StockOperationKind,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import type { Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { fromDay, orgContext, untilDay } from '../catalog/catalog-common';
import {
  assertVersion,
  branchesWith,
  branchFilter,
  canInBranch,
  conflict,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  notFound,
  refOf,
  warehouseRefs,
} from './inventory-common';
import { StockEngine, type Draft, type LineRequest } from './stock-engine';
import { movementLines } from './views';

/** Operaciones que se pueden revertir; las de transferencias se resuelven en la transferencia. */
const REVERSIBLE = new Set<StockOperationKind>([
  'receipt',
  'issue',
  'adjustment',
  'count',
  'reclassify',
  'return_in',
]);

@Injectable()
export class OperationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly engine: StockEngine,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  /** Depósito activo en el que el miembro puede operar con el permiso. */
  async warehouseFor(
    tx: Tx,
    ctx: AccessContext,
    warehouseId: string,
    permission: Parameters<AccessService['assertBranch']>[1],
    path = 'warehouseId',
  ) {
    const w = await tx.warehouse.findUnique({ where: { id: warehouseId } });
    if (!w) throw invalid(path, 'not_found');
    this.access.assertBranch(ctx, permission, w.branchId);
    if (!w.isActive) throw invalid(path, 'inactive');
    return w;
  }

  // ── Alta ─────────────────────────────────────────────────────
  create(input: CreateOperation): Promise<OperationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.stockOperation.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) {
        if (repeated.kind !== input.kind || repeated.warehouseId !== input.warehouseId) {
          throw conflict('idempotencyKey', 'idempotency_mismatch');
        }
        return this.detailOf(tx, ctx, repeated.id);
      }
      const warehouse = await this.warehouseFor(tx, ctx, input.warehouseId, 'inventory.move');
      if (input.allowNegative) this.access.assert(ctx, 'inventory.negative_stock');

      const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
      for (const [i, line] of input.lines.entries()) {
        resolved.set(i, await this.engine.resolve(tx, line.presentationId, i));
      }
      await lockStock(
        tx,
        [...resolved.values()].map((r) => ({ warehouseId: warehouse.id, variantId: r.variantId })),
      );
      const target = { warehouseId: warehouse.id, allowNegative: input.allowNegative };
      const drafts = await this.draftsFor(tx, input, target, resolved);

      const settings = await tx.inventorySettings.findFirst();
      const threshold = settings?.adjustmentApprovalUnits ?? new Prisma.Decimal(0);
      const needsApproval =
        input.kind === 'adjustment' &&
        !canInBranch(ctx, 'inventory.adjust.approve', warehouse.branchId) &&
        drafts.some((d) => new Prisma.Decimal(d.quantity).abs().gt(threshold));

      const id = await this.engine.record(
        tx,
        {
          kind: input.kind,
          status: needsApproval ? 'pending_approval' : 'posted',
          warehouseId: warehouse.id,
          branchId: warehouse.branchId,
          reason: input.reason,
          note: input.note,
          allowNegative: input.allowNegative,
          idempotencyKey: input.idempotencyKey,
        },
        drafts,
        ctx.memberId,
      );
      await this.audit.record(tx, {
        category: 'operations',
        action: `stock_operation.${needsApproval ? 'requested' : 'posted'}`,
        entityType: 'stock_operation',
        entityId: id,
        branchId: warehouse.branchId,
        context: {
          kind: input.kind,
          warehouseId: warehouse.id,
          reason: input.reason,
          lines: drafts.length,
          ...(input.allowNegative ? { allowNegative: true } : {}),
        },
      });
      if (needsApproval) {
        await this.outbox.record(tx, {
          eventType: DomainEventType.stockOperationPendingApproval,
          entityType: 'stock_operation',
          entityId: id,
          payload: { kind: input.kind, warehouseId: warehouse.id, branchId: warehouse.branchId },
        });
      }
      return this.detailOf(tx, ctx, id);
    });
  }

  private async draftsFor(
    tx: Tx,
    input: CreateOperation,
    target: { warehouseId: string; allowNegative: boolean },
    resolved: Map<number, Awaited<ReturnType<StockEngine['resolve']>>>,
  ): Promise<Draft[]> {
    const base = (line: (typeof input.lines)[number], i: number) => ({
      line: i,
      presentationId: line.presentationId,
      locationId: line.locationId,
      serials: line.serials,
    });
    switch (input.kind) {
      case 'receipt':
      case 'return_in':
        return this.engine.buildDrafts(
          tx,
          target,
          input.lines.map((l, i) => ({
            ...base(l, i),
            quantity: l.quantity,
            direction: 'in',
            status: l.status,
            lot: l.lot,
          })),
          resolved,
        );
      case 'issue':
        return this.engine.buildDrafts(
          tx,
          target,
          input.lines.map((l, i) => ({
            ...base(l, i),
            quantity: l.quantity,
            direction: 'out',
            status: l.status,
            lotId: l.lotId,
          })),
          resolved,
        );
      case 'adjustment':
        return this.engine.buildDrafts(
          tx,
          target,
          input.lines.map((l, i): LineRequest => {
            const negative = l.quantity.startsWith('-');
            if (negative && l.lot) throw invalid(`lines.${i}.lot`, 'lot_on_decrease');
            return {
              ...base(l, i),
              quantity: negative ? l.quantity.slice(1) : l.quantity,
              direction: negative ? 'out' : 'in',
              status: l.status,
              lotId: l.lotId,
              lot: l.lot,
            };
          }),
          resolved,
        );
      case 'reclassify': {
        input.lines.forEach((l, i) => {
          if (l.fromStatus === l.toStatus && (!l.toLocationId || l.toLocationId === l.locationId)) {
            throw invalid(`lines.${i}.toStatus`, 'no_change');
          }
        });
        for (const [i, l] of input.lines.entries()) {
          if (l.toLocationId)
            await this.engine.assertLocation(tx, target.warehouseId, l.toLocationId, `lines.${i}`);
        }
        const outs = await this.engine.buildDrafts(
          tx,
          target,
          input.lines.map((l, i) => ({
            ...base(l, i),
            quantity: l.quantity,
            direction: 'out',
            status: l.fromStatus,
            lotId: l.lotId,
          })),
          resolved,
        );
        const ins = outs.map((d) => {
          const l = input.lines[d.line!]!;
          return {
            ...d,
            status: l.toStatus,
            locationId: l.toLocationId ?? d.locationId,
            quantity: d.quantity.slice(1),
          };
        });
        return [...outs, ...ins];
      }
    }
  }

  // ── Decisiones ───────────────────────────────────────────────
  approve(id: string, input: DecideOperation): Promise<OperationDto> {
    return this.decide(id, input, true);
  }

  reject(id: string, input: DecideOperation): Promise<OperationDto> {
    return this.decide(id, input, false);
  }

  private decide(id: string, input: DecideOperation, approve: boolean): Promise<OperationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const op = await tx.stockOperation.findUnique({ where: { id } });
      if (!op) throw notFound();
      this.assertVisible(ctx, op.branchId);
      this.access.assertBranch(ctx, 'inventory.adjust.approve', op.branchId);
      assertVersion(op.version, input.version);
      if (op.status !== 'pending_approval') throw conflict('status', 'not_pending');
      const now = new Date();
      if (approve) {
        await this.engine.post(tx, op.id, op.createdBy);
        await tx.stockOperation.update({
          where: { id: op.id },
          data: { decidedAt: now, decidedBy: ctx.memberId, postedBy: ctx.memberId },
        });
      } else {
        await tx.stockOperation.update({
          where: { id: op.id },
          data: {
            status: 'rejected',
            decidedAt: now,
            decidedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.stockOperationRejected,
          entityType: 'stock_operation',
          entityId: op.id,
          payload: { kind: op.kind, warehouseId: op.warehouseId },
        });
      }
      if (op.countId) {
        await tx.stockCount.update({
          where: { id: op.countId },
          data: approve
            ? { status: 'posted', version: { increment: 1 } }
            : {
                status: 'open',
                operationId: null,
                submittedAt: null,
                submittedBy: null,
                version: { increment: 1 },
              },
        });
      }
      await this.audit.record(tx, {
        category: 'operations',
        action: approve ? 'stock_operation.approved' : 'stock_operation.rejected',
        entityType: 'stock_operation',
        entityId: op.id,
        branchId: op.branchId,
        context: { kind: op.kind, number: op.number, ...(input.note ? { note: input.note } : {}) },
      });
      return this.detailOf(tx, ctx, op.id);
    });
  }

  reverse(id: string, input: ReverseOperation): Promise<OperationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.stockOperation.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) {
        if (repeated.reversalOfId !== id) throw conflict('idempotencyKey', 'idempotency_mismatch');
        return this.detailOf(tx, ctx, repeated.id);
      }
      const op = await tx.stockOperation.findUnique({
        where: { id },
        include: { movements: { include: { serials: true } } },
      });
      if (!op) throw notFound();
      this.assertVisible(ctx, op.branchId);
      this.access.assertBranch(ctx, 'inventory.adjust.approve', op.branchId);
      assertVersion(op.version, input.version);
      if (!REVERSIBLE.has(op.kind)) throw conflict('kind', 'not_reversible');
      // Las que originó otro módulo (una recepción de compra) se corrigen desde ese documento.
      if (op.sourceType) throw conflict('kind', 'managed_by_source');
      if (op.status !== 'posted') throw conflict('status', 'not_posted');

      const drafts: Draft[] = op.movements.map((m) => ({
        line: null,
        warehouseId: m.warehouseId,
        locationId: m.locationId,
        variantId: m.variantId,
        lotId: m.lotId,
        status: m.status,
        quantity: m.quantity.negated().toFixed(),
        presentation:
          m.presentationId && m.factor && m.presentationQuantity
            ? {
                id: m.presentationId,
                quantity: m.presentationQuantity.toFixed(),
                factor: m.factor.toFixed(),
                factorVersion: m.factorVersion ?? 1,
              }
            : null,
        serialIds: m.serials.map((s) => s.serialId),
      }));
      const reversalId = await this.engine.record(
        tx,
        {
          kind: 'reversal',
          status: 'posted',
          warehouseId: op.warehouseId,
          branchId: op.branchId,
          note: input.reason,
          idempotencyKey: input.idempotencyKey,
          reversalOfId: op.id,
        },
        drafts,
        ctx.memberId,
      );
      await tx.stockOperation.update({
        where: { id: op.id },
        data: { status: 'reversed', version: { increment: 1 } },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.stockOperationReversed,
        entityType: 'stock_operation',
        entityId: op.id,
        payload: { number: op.number, kind: op.kind, reversalId },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: 'stock_operation.reversed',
        entityType: 'stock_operation',
        entityId: op.id,
        branchId: op.branchId,
        context: { number: op.number, kind: op.kind, reversalId, reason: input.reason },
      });
      return this.detailOf(tx, ctx, reversalId);
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  detail(id: string): Promise<OperationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  list(query: OperationQuery): Promise<OperationPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.stockOperation.findMany({
        where: {
          AND: [
            branchFilter(branchesWith(ctx, 'inventory.view')),
            query.warehouseId ? { warehouseId: query.warehouseId } : {},
            query.kind ? { kind: query.kind } : {},
            query.status ? { status: query.status } : {},
            page.where ?? {},
          ],
        },
        include: { _count: { select: { movements: true } } },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const headers = await this.headers(tx, result.items);
      return {
        items: result.items.map((r) => ({ ...headers.get(r.id)!, lineCount: r._count.movements })),
        nextCursor: result.nextCursor,
      };
    });
  }

  movements(query: MovementQuery): Promise<MovementPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { timezone } = await orgContext(tx);
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const allowed = branchesWith(ctx, 'inventory.view');
      const rows = await tx.stockMovement.findMany({
        where: {
          AND: [
            {
              operation: {
                status: { in: ['posted', 'reversed'] },
                ...branchFilter(allowed),
                ...(query.kind ? { kind: query.kind } : {}),
              },
            },
            query.warehouseId ? { warehouseId: query.warehouseId } : {},
            query.variantId ? { variantId: query.variantId } : {},
            query.from ? { createdAt: { gte: fromDay(query.from, timezone)! } } : {},
            query.to ? { createdAt: { lt: untilDay(query.to, timezone)! } } : {},
            page.where ?? {},
          ],
        },
        include: {
          serials: true,
          operation: {
            select: { id: true, number: true, kind: true, status: true, postedAt: true },
          },
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const lines = await movementLines(tx, result.items);
      return {
        items: result.items.map((m) => ({
          ...lines.get(m.id)!,
          occurredAt: (m.operation.postedAt ?? m.createdAt).toISOString(),
          operation: {
            id: m.operation.id,
            number: m.operation.number,
            kind: m.operation.kind,
            status: m.operation.status,
          },
        })),
        nextCursor: result.nextCursor,
      };
    });
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<OperationDto> {
    const op = await tx.stockOperation.findUnique({
      where: { id },
      include: {
        movements: { include: { serials: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!op) throw notFound();
    this.assertVisible(ctx, op.branchId);
    const [header] = (await this.headers(tx, [op])).values();
    const lines = await movementLines(tx, op.movements);
    const approver =
      canInBranch(ctx, 'inventory.adjust.approve', op.branchId) &&
      ctx.permissions['inventory.adjust.approve'].scope !== 'none';
    return {
      ...header!,
      lines: op.movements.map((m) => lines.get(m.id)!),
      can: {
        approve: approver && op.status === 'pending_approval',
        reverse: approver && op.status === 'posted' && REVERSIBLE.has(op.kind) && !op.sourceType,
      },
    };
  }

  /** Encabezados con referencias legibles. */
  private async headers(tx: Tx, ops: Prisma.StockOperationGetPayload<object>[]) {
    const sourceIds = (type: string) =>
      ops.filter((o) => o.sourceType === type && o.sourceId).map((o) => o.sourceId!);
    const [warehouses, members, related, reversals, transfers, counts, receipts, returns] =
      await Promise.all([
        warehouseRefs(
          tx,
          ops.map((o) => o.warehouseId),
        ),
        memberRefs(
          tx,
          ops.flatMap((o) => [o.createdBy, o.decidedBy]),
        ),
        tx.stockOperation.findMany({
          where: { id: { in: ops.map((o) => o.reversalOfId).filter((x): x is string => !!x) } },
          select: { id: true, number: true },
        }),
        tx.stockOperation.findMany({
          where: { reversalOfId: { in: ops.map((o) => o.id) } },
          select: { id: true, number: true, reversalOfId: true },
        }),
        tx.stockTransfer.findMany({
          where: { id: { in: ops.map((o) => o.transferId).filter((x): x is string => !!x) } },
          select: { id: true, number: true },
        }),
        tx.stockCount.findMany({
          where: { id: { in: ops.map((o) => o.countId).filter((x): x is string => !!x) } },
          select: { id: true, number: true },
        }),
        tx.purchaseReceipt.findMany({
          where: { id: { in: sourceIds('purchase_receipt') } },
          select: { id: true, number: true },
        }),
        tx.purchaseReturn.findMany({
          where: { id: { in: sourceIds('purchase_return') } },
          select: { id: true, number: true },
        }),
      ]);
    const sources = new Map([...receipts, ...returns].map((r) => [r.id, r.number]));
    const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
    const rel = byId(related);
    const tr = byId(transfers);
    const ct = byId(counts);
    const rev = new Map(reversals.map((r) => [r.reversalOfId!, { id: r.id, number: r.number }]));
    return new Map(
      ops.map((o) => {
        const w = warehouses.get(o.warehouseId);
        return [
          o.id,
          {
            id: o.id,
            number: o.number,
            kind: o.kind,
            status: o.status,
            reason: (o.reason as OperationDto['reason']) ?? null,
            note: o.note,
            warehouse: refOf(w, o.warehouseId),
            branch: w ? w.branch : { id: o.branchId, name: '—' },
            allowNegative: o.allowNegative,
            createdAt: o.createdAt.toISOString(),
            createdBy: memberOf(members, o.createdBy),
            postedAt: o.postedAt?.toISOString() ?? null,
            decidedAt: o.decidedAt?.toISOString() ?? null,
            decidedBy: memberOf(members, o.decidedBy),
            reversalOf: o.reversalOfId ? (rel.get(o.reversalOfId) ?? null) : null,
            reversedBy: rev.get(o.id) ?? null,
            transfer: o.transferId ? (tr.get(o.transferId) ?? null) : null,
            count: o.countId ? (ct.get(o.countId) ?? null) : null,
            source:
              o.sourceType && o.sourceId
                ? { type: o.sourceType, id: o.sourceId, number: sources.get(o.sourceId) ?? null }
                : null,
            version: o.version,
          },
        ];
      }),
    );
  }

  /** Fuera de las sucursales visibles el registro no existe para el miembro. */
  assertVisible(ctx: AccessContext, branchId: string) {
    if (!canInBranch(ctx, 'inventory.view', branchId)) throw new AppError(ErrorCode.notFound);
  }
}
