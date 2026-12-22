import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreateReturn,
  type ReturnDto,
  type ReturnLineDto,
  type ReturnPage,
  type ReturnQuery,
  type SettleReturn,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { currencyDecimals, newId, sumAmounts } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { StockEngine, type LineRequest } from '../inventory/stock-engine';
import { OrdersService } from './orders.service';
import {
  assertVersion,
  assertVisible,
  assertWithin,
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  orgContext,
  presentations,
  purchasable,
  refOf,
  scopeWhere,
  supplierOf,
  supplierRefs,
  toBase,
  toItem,
  warehouseRefs,
  within,
  type PresentationRow,
} from './purchasing-common';
import { missingItem } from './receipts.service';

type ReturnRow = Prisma.PurchaseReturnGetPayload<{ include: { lines: true } }>;

/**
 * Devoluciones al proveedor (02 §4): parciales o totales, con reintegro, reposición o crédito.
 * Registran el egreso del stock devuelto (Inventario) y, si se pide reposición de lo recibido
 * contra una orden, esa cantidad vuelve a quedar pendiente en la orden. El reintegro o el crédito
 * llegan como nota de crédito del proveedor, que la deja resuelta.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly engine: StockEngine,
    private readonly orders: OrdersService,
  ) {}

  create(input: CreateReturn): Promise<ReturnDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.purchaseReturn.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, repeated.id);

      const warehouse = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
      if (!warehouse) throw invalid('warehouseId', 'not_found');
      this.access.assertBranch(ctx, 'purchasing.manage', warehouse.branchId);
      if (!warehouse.isActive) throw invalid('warehouseId', 'inactive_warehouse');
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!supplier) throw invalid('supplierId', 'not_found');
      const receipt = input.receiptId
        ? await tx.purchaseReceipt.findUnique({ where: { id: input.receiptId } })
        : null;
      if (input.receiptId) {
        if (!receipt || receipt.supplierId !== supplier.id) throw invalid('receiptId', 'not_found');
        if (receipt.status !== 'posted') throw invalid('receiptId', 'not_posted');
      }
      const { baseCurrency } = await orgContext(tx);

      // Líneas: con línea recibida se toman artículo, equivalencia y costo de la recepción.
      type Line = {
        id: string;
        index: number;
        receiptLineId: string | null;
        orderLineId: string | null;
        presentation: PresentationRow;
        factor: Prisma.Decimal;
        factorVersion: number;
        quantity: Prisma.Decimal;
        unitCost: string;
        currency: string;
      };
      const lines: Line[] = [];
      const taken = new Map<string, Prisma.Decimal>();
      for (const [i, line] of input.lines.entries()) {
        const at = `lines.${i}`;
        if (line.receiptLineId) {
          const rl = await tx.purchaseReceiptLine.findUnique({
            where: { id: line.receiptLineId },
            include: { receipt: true },
          });
          if (!rl || rl.receipt.supplierId !== supplier.id) {
            throw invalid(`${at}.receiptLineId`, 'not_found');
          }
          if (receipt && rl.receiptId !== receipt.id)
            throw invalid(`${at}.receiptLineId`, 'not_found');
          if (rl.receipt.status !== 'posted' || rl.condition === 'rejected') {
            throw invalid(`${at}.receiptLineId`, 'not_returnable');
          }
          const used = (taken.get(rl.id) ?? new D(0)).plus(line.quantity);
          taken.set(rl.id, used);
          if (used.gt(rl.quantity.minus(rl.returnedQuantity))) {
            throw conflict(`${at}.quantity`, 'exceeds_received');
          }
          const p = (await presentations(tx, [rl.presentationId])).get(rl.presentationId)!;
          lines.push({
            id: newId(),
            index: i,
            receiptLineId: rl.id,
            orderLineId: rl.orderLineId,
            presentation: p,
            factor: rl.factor,
            factorVersion: rl.factorVersion,
            quantity: new D(line.quantity),
            unitCost:
              line.unitCost ??
              rl.unitPrice
                .times(new D(100).minus(rl.discountPercent))
                .div(100)
                .toDecimalPlaces(4)
                .toFixed(),
            currency: rl.receipt.currency,
          });
        } else {
          if (!line.presentationId) throw invalid(`${at}.presentationId`, 'required');
          const p = await purchasable(tx, line.presentationId, at);
          const known = await tx.supplierProduct.findFirst({
            where: { supplierId: supplier.id, presentationId: p.id },
          });
          const cost =
            line.unitCost ?? known?.lastCost?.toFixed() ?? known?.cost?.toFixed() ?? null;
          if (cost === null) throw invalid(`${at}.unitCost`, 'required');
          lines.push({
            id: newId(),
            index: i,
            receiptLineId: null,
            orderLineId: null,
            presentation: p,
            factor: p.factor,
            factorVersion: p.factorVersion,
            quantity: new D(line.quantity),
            unitCost: cost,
            currency:
              known?.currency ?? receipt?.currency ?? supplier.currency ?? baseCurrency ?? '',
          });
        }
      }
      const currency = lines[0]!.currency;
      if (!currency) throw invalid('currency', 'base_currency_missing');
      if (lines.some((l) => l.currency !== currency)) throw invalid('lines', 'currency_mismatch');

      // Reposición: lo devuelto vuelve a quedar pendiente en su orden, que debe seguir abierta.
      const orderLines = lines.filter((l) => l.orderLineId);
      const orderIds = new Set<string>();
      if (input.resolution === 'replacement' && orderLines.length) {
        const ols = await tx.purchaseOrderLine.findMany({
          where: { id: { in: orderLines.map((l) => l.orderLineId!) } },
          include: { order: { select: { id: true, status: true } } },
        });
        for (const ol of ols) {
          if (['closed', 'cancelled'].includes(ol.order.status)) {
            throw conflict('resolution', 'order_closed');
          }
          orderIds.add(ol.order.id);
        }
      }

      // Egreso de stock (Inventario).
      const id = newId();
      const number = await nextNumber(tx, 'purchase_return', 'DV');
      const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
      const requests: LineRequest[] = [];
      for (const [i, l] of lines.entries()) {
        const r = await this.engine.resolve(tx, l.presentation.id, l.index);
        resolved.set(i, { ...r, factor: l.factor, factorVersion: l.factorVersion });
        const src = input.lines[l.index]!;
        let lotId = src.lotId;
        if (!lotId && l.receiptLineId && r.tracksLots) {
          lotId =
            (await tx.purchaseReceiptLine.findUnique({ where: { id: l.receiptLineId } }))?.lotId ??
            null;
        }
        requests.push({
          line: i,
          presentationId: l.presentation.id,
          quantity: l.quantity.toFixed(),
          direction: 'out',
          status: src.status,
          locationId: src.locationId,
          lotId,
          serials: src.serials,
        });
      }
      await lockStock(
        tx,
        lines.map((l) => ({ warehouseId: warehouse.id, variantId: l.presentation.variantId })),
      );
      const drafts = await this.engine.buildDrafts(
        tx,
        { warehouseId: warehouse.id, allowNegative: false },
        requests,
        resolved,
      );
      const operation = await this.engine.recordDetailed(
        tx,
        {
          kind: 'return_out',
          status: 'posted',
          warehouseId: warehouse.id,
          branchId: warehouse.branchId,
          note: `${number} · ${supplier.tradeName ?? supplier.name}`,
          sourceType: 'purchase_return',
          sourceId: id,
        },
        drafts,
        ctx.memberId,
      );
      const lotOf = new Map<number, string | null>();
      drafts.forEach((d) => {
        if (!lotOf.has(d.line!)) lotOf.set(d.line!, d.lotId);
      });

      const decimals = currencyDecimals(currency);
      const amounts = lines.map((l) =>
        l.quantity.times(l.unitCost).toDecimalPlaces(decimals).toFixed(decimals),
      );
      const organizationId = currentOrganizationId();
      await tx.purchaseReturn.create({
        data: {
          id,
          organizationId,
          number,
          supplierId: supplier.id,
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          receiptId: receipt?.id ?? null,
          status: 'open',
          resolution: input.resolution,
          reason: input.reason,
          currency,
          amount: sumAmounts(amounts, currency),
          note: input.note,
          operationId: operation.id,
          idempotencyKey: input.idempotencyKey,
          createdBy: ctx.memberId,
          lines: {
            create: lines.map((l, i) => ({
              id: l.id,
              receiptLineId: l.receiptLineId,
              position: i,
              variantId: l.presentation.variantId,
              presentationId: l.presentation.id,
              factor: l.factor,
              factorVersion: l.factorVersion,
              quantity: l.quantity,
              baseQuantity: toBase(l.quantity, l.factor),
              status: input.lines[l.index]!.status,
              lotId: lotOf.get(i) ?? null,
              serials: input.lines[l.index]!.serials,
              unitCost: l.unitCost,
              amount: amounts[i]!,
            })),
          },
        },
      });
      for (const l of lines) {
        if (!l.receiptLineId) continue;
        await tx.purchaseReceiptLine.update({
          where: { id: l.receiptLineId },
          data: { returnedQuantity: { increment: l.quantity } },
        });
        if (input.resolution === 'replacement' && l.orderLineId) {
          await tx.purchaseOrderLine.update({
            where: { id: l.orderLineId },
            data: { returnedQuantity: { increment: l.quantity } },
          });
        }
      }
      for (const orderId of orderIds) await this.orders.refreshStatus(tx, orderId);

      const context = {
        number,
        supplierId: supplier.id,
        resolution: input.resolution,
        reason: input.reason,
        operationId: operation.id,
        amount: sumAmounts(amounts, currency),
        currency,
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'purchase_return.posted',
        entityType: 'purchase_return',
        entityId: id,
        branchId: warehouse.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchaseReturnPosted,
        entityType: 'purchase_return',
        entityId: id,
        payload: { ...context, warehouseId: warehouse.id, branchId: warehouse.branchId },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Marca la devolución como resuelta (llegó la reposición, el reintegro o el crédito). */
  settle(id: string, input: SettleReturn): Promise<ReturnDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const r = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.manage', r);
      assertVersion(r.version, input.version);
      if (r.status !== 'open') throw conflict('status', 'not_open');
      await tx.purchaseReturn.update({
        where: { id },
        data: {
          status: 'settled',
          settledAt: new Date(),
          settledBy: ctx.memberId,
          settleNote: input.note,
          version: { increment: 1 },
        },
      });
      const context = { number: r.number, ...(input.note ? { note: input.note } : {}) };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'purchase_return.settled',
        entityType: 'purchase_return',
        entityId: id,
        branchId: r.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchaseReturnSettled,
        entityType: 'purchase_return',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: ReturnQuery): Promise<ReturnPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.purchaseReturn.findMany({
        where: {
          AND: [
            scopeWhere(ctx, 'purchasing.view'),
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.status ? { status: query.status } : {},
            query.resolution ? { resolution: query.resolution } : {},
            page.where ?? {},
          ],
        },
        include: { lines: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const refs = await this.refs(tx, result.items);
      return {
        items: result.items.map((r) => ({ ...this.header(r, refs), lineCount: r.lines.length })),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<ReturnDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<ReturnDto> {
    const r = await this.load(tx, id);
    assertVisible(ctx, r);
    const refs = await this.refs(tx, [r]);
    const [pres, lots, op, credits, order] = await Promise.all([
      presentations(
        tx,
        r.lines.map((l) => l.presentationId),
      ),
      tx.stockLot.findMany({
        where: { id: { in: r.lines.map((l) => l.lotId).filter((x): x is string => !!x) } },
        select: { id: true, code: true, expiresOn: true },
      }),
      r.operationId
        ? tx.stockOperation.findUnique({
            where: { id: r.operationId },
            select: { id: true, number: true },
          })
        : null,
      tx.purchaseInvoice.findMany({
        where: { returnId: id, status: 'posted' },
        select: { id: true, number: true, documentNumber: true, total: true },
        orderBy: { createdAt: 'asc' },
      }),
      r.receiptId
        ? tx.purchaseReceipt
            .findUnique({ where: { id: r.receiptId }, select: { orderId: true } })
            .then((x) =>
              x?.orderId
                ? tx.purchaseOrder.findUnique({
                    where: { id: x.orderId },
                    select: { id: true, number: true },
                  })
                : null,
            )
        : null,
    ]);
    const lotOf = new Map(lots.map((l) => [l.id, l]));
    const manage = within(ctx, 'purchasing.manage', r);
    return {
      ...this.header(r, refs),
      order: order ?? null,
      note: r.note,
      operation: op ?? null,
      creditNotes: credits.map((c) => ({ ...c, total: c.total.toFixed() })),
      lines: [...r.lines]
        .sort((a, b) => a.position - b.position)
        .map((l): ReturnLineDto => {
          const p = pres.get(l.presentationId);
          const lot = l.lotId ? lotOf.get(l.lotId) : undefined;
          return {
            id: l.id,
            receiptLineId: l.receiptLineId,
            item: p ? toItem(p, l.factor) : missingItem(l),
            quantity: l.quantity.toFixed(),
            baseQuantity: l.baseQuantity.toFixed(),
            status: l.status,
            lot: lot ? { id: lot.id, code: lot.code, expiresOn: day(lot.expiresOn) } : null,
            serials: l.serials,
            unitCost: l.unitCost.toFixed(),
            amount: l.amount.toFixed(),
          };
        }),
      settledAt: r.settledAt?.toISOString() ?? null,
      settledBy: memberOf(refs.members, r.settledBy),
      settleNote: r.settleNote,
      can: {
        settle: manage && r.status === 'open',
        creditNote: manage && r.status === 'open' && r.resolution !== 'replacement',
      },
      version: r.version,
    };
  }

  private async load(tx: Tx, id: string): Promise<ReturnRow> {
    const r = await tx.purchaseReturn.findUnique({ where: { id }, include: { lines: true } });
    if (!r) throw notFound();
    return r;
  }

  private async refs(tx: Tx, rows: ReturnRow[]) {
    const [suppliers, branches, warehouses, members, receipts] = await Promise.all([
      supplierRefs(
        tx,
        rows.map((r) => r.supplierId),
      ),
      branchRefs(
        tx,
        rows.map((r) => r.branchId),
      ),
      warehouseRefs(
        tx,
        rows.map((r) => r.warehouseId),
      ),
      memberRefs(
        tx,
        rows.flatMap((r) => [r.createdBy, r.settledBy]),
      ),
      tx.purchaseReceipt.findMany({
        where: { id: { in: rows.map((r) => r.receiptId).filter((x): x is string => !!x) } },
        select: { id: true, number: true },
      }),
    ]);
    return {
      suppliers,
      branches,
      warehouses,
      members,
      receipts: new Map(receipts.map((x) => [x.id, x])),
    };
  }

  private header(r: ReturnRow, refs: Awaited<ReturnType<ReturnsService['refs']>>) {
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      resolution: r.resolution,
      reason: r.reason as ReturnDto['reason'],
      supplier: supplierOf(refs.suppliers, r.supplierId),
      branch: refs.branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
      warehouse: refOf(refs.warehouses.get(r.warehouseId), r.warehouseId),
      receipt: r.receiptId ? (refs.receipts.get(r.receiptId) ?? null) : null,
      currency: r.currency,
      amount: r.amount.toFixed(),
      createdAt: r.createdAt.toISOString(),
      createdBy: memberOf(refs.members, r.createdBy),
    };
  }
}
