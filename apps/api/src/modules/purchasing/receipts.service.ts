import { Injectable } from '@nestjs/common';
import {
  CONDITION_STATUS,
  DomainEventType,
  type CreateReceipt,
  type PurchaseItem,
  type ReceiptDto,
  type ReceiptLineDto,
  type ReceiptPage,
  type ReceiptQuery,
  type ReverseReceipt,
  type UninvoicedLine,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import {
  allocateCharges,
  lineAmounts,
  newId,
  pendingQuantity,
  sumAmounts,
  toBaseCost,
  unitCost,
} from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { StockEngine, type Draft, type LineRequest } from '../inventory/stock-engine';
import { InvoicesService } from './invoices.service';
import { OrdersService } from './orders.service';
import {
  activeSupplier,
  assertVersion,
  assertVisible,
  assertWithin,
  asDate,
  baseRate,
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
  rateFor,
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
import { SuppliersService } from './suppliers.service';

type ReceiptRow = Prisma.PurchaseReceiptGetPayload<{ include: { lines: true; charges: true } }>;
type ReceiptLineRow = ReceiptRow['lines'][number];

/** Línea lista para guardar, con su costo. */
interface Prepared {
  id: string;
  index: number;
  orderLineId: string | null;
  presentation: PresentationRow;
  factor: Prisma.Decimal;
  factorVersion: number;
  condition: ReceiptLineRow['condition'];
  quantity: Prisma.Decimal;
  baseQuantity: Prisma.Decimal;
  unitPrice: string;
  discountPercent: string;
  ivaRate: ReceiptLineRow['ivaRate'];
  net: string;
  charges: string;
  unitCost: string;
  unitCostBase: string | null;
  locationId: string | null;
  lot: { code: string; expiresOn: string | null } | null;
  serials: string[];
  lotId: string | null;
}

const stockable = (l: { condition: string }) => l.condition !== 'rejected';

/**
 * Recepciones de compra y compras directas (02 §4). Cada recepción confirma un ingreso de stock en
 * Inventario (único dueño de las existencias) con el costo de adquisición de cada línea, que
 * queda como capa de costo (D07). Lo rechazado no ingresa; lo dañado o en revisión ingresa como no
 * disponible. Una recepción no se edita: se revierte mientras no esté facturada ni devuelta.
 */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly engine: StockEngine,
    private readonly orders: OrdersService,
    private readonly suppliers: SuppliersService,
    private readonly invoices: InvoicesService,
  ) {}

  create(input: CreateReceipt): Promise<ReceiptDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.purchaseReceipt.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) {
        if (repeated.orderId !== input.orderId || repeated.warehouseId !== input.warehouseId) {
          throw conflict('idempotencyKey', 'idempotency_mismatch');
        }
        return this.detailOf(tx, ctx, repeated.id);
      }

      // Depósito y permisos: recibir contra una orden pide `receive`; comprar sin orden (fija
      // precios) o registrar el comprobante, además `manage`.
      const warehouse = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
      if (!warehouse) throw invalid('warehouseId', 'not_found');
      this.access.assertBranch(ctx, 'purchasing.receive', warehouse.branchId);
      if (!input.orderId || input.invoice) {
        this.access.assertBranch(ctx, 'purchasing.manage', warehouse.branchId);
      }
      if (!warehouse.isActive) throw invalid('warehouseId', 'inactive_warehouse');

      const order = input.orderId ? await this.orders.forReceipt(tx, ctx, input.orderId) : null;
      if (order && input.supplierId && input.supplierId !== order.supplierId) {
        throw invalid('supplierId', 'mismatch');
      }
      if (!order && !input.supplierId) throw invalid('supplierId', 'required');
      const supplier = await activeSupplier(tx, order?.supplierId ?? input.supplierId!);
      const { baseCurrency } = await orgContext(tx);
      const currency = order?.currency ?? input.currency ?? supplier.currency ?? baseCurrency;
      if (!currency) throw invalid('currency', 'base_currency_missing');
      if (order && input.currency && input.currency !== order.currency) {
        throw invalid('currency', 'currency_mismatch');
      }
      const exchangeRate = rateFor(
        currency,
        baseCurrency,
        input.exchangeRate ?? order?.exchangeRate?.toFixed() ?? null,
        true,
      );
      const rate = baseRate(currency, baseCurrency, exchangeRate);

      const lines = await this.prepare(tx, input, order, currency);
      const stockLines = lines.filter(stockable);
      const chargesTotal = sumAmounts(
        input.charges.map((c) => c.amount),
        currency,
      );
      if (new D(chargesTotal).gt(0) && !stockLines.length) {
        throw invalid('charges', 'no_stock_lines');
      }
      const allocated = allocateCharges(
        stockLines.map((l) => l.net),
        chargesTotal,
        currency,
      );
      stockLines.forEach((l, i) => {
        l.charges = allocated[i]!;
        l.unitCost = unitCost(l.net, l.charges, l.baseQuantity.toFixed());
        l.unitCostBase = toBaseCost(l.unitCost, rate);
      });

      // Ingreso de stock (Inventario): con la equivalencia de la orden, si la hay (P04).
      const id = newId();
      const number = await nextNumber(tx, 'purchase_receipt', 'RE');
      let operation: { id: string; number: string; movementIds: string[] } | null = null;
      let drafts: Draft[] = [];
      if (stockLines.length) {
        const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
        const requests: LineRequest[] = [];
        for (const [i, l] of stockLines.entries()) {
          const r = await this.engine.resolve(tx, l.presentation.id, l.index);
          resolved.set(i, { ...r, factor: l.factor, factorVersion: l.factorVersion });
          requests.push({
            line: i,
            presentationId: l.presentation.id,
            quantity: l.quantity.toFixed(),
            direction: 'in',
            status: CONDITION_STATUS[l.condition as keyof typeof CONDITION_STATUS],
            locationId: l.locationId,
            lot: l.lot,
            serials: l.serials,
          });
        }
        await lockStock(
          tx,
          stockLines.map((l) => ({
            warehouseId: warehouse.id,
            variantId: l.presentation.variantId,
          })),
        );
        drafts = await this.engine
          .buildDrafts(tx, { warehouseId: warehouse.id, allowNegative: false }, requests, resolved)
          .catch((err: unknown) => {
            throw remapLines(
              err,
              stockLines.map((l) => l.index),
            );
          });
        operation = await this.engine.recordDetailed(
          tx,
          {
            kind: 'receipt',
            status: 'posted',
            warehouseId: warehouse.id,
            branchId: warehouse.branchId,
            note: `${number} · ${supplier.tradeName ?? supplier.name}`,
            sourceType: 'purchase_receipt',
            sourceId: id,
          },
          drafts,
          ctx.memberId,
        );
        drafts.forEach((d) => {
          stockLines[d.line!]!.lotId = d.lotId;
        });
        await this.engine.addCostLayers(
          tx,
          drafts.map((d, i) => {
            const l = stockLines[d.line!]!;
            return {
              movementId: operation!.movementIds[i]!,
              variantId: d.variantId,
              warehouseId: d.warehouseId,
              lotId: d.lotId,
              quantity: d.quantity,
              unitCost: l.unitCost,
              currency,
              unitCostBase: l.unitCostBase,
              sourceType: 'purchase_receipt',
              sourceId: id,
            };
          }),
        );
      }

      const organizationId = currentOrganizationId();
      const netTotal = sumAmounts(
        stockLines.map((l) => l.net),
        currency,
      );
      await tx.purchaseReceipt.create({
        data: {
          id,
          organizationId,
          number,
          supplierId: supplier.id,
          orderId: order?.id ?? null,
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          status: 'posted',
          receivedOn: asDate(input.receivedOn),
          deliveryNote: input.deliveryNote,
          currency,
          exchangeRate,
          note: input.note,
          netTotal,
          chargesTotal,
          operationId: operation?.id ?? null,
          idempotencyKey: input.idempotencyKey,
          createdBy: ctx.memberId,
          lines: {
            create: lines.map((l) => ({
              id: l.id,
              orderLineId: l.orderLineId,
              position: l.index,
              variantId: l.presentation.variantId,
              presentationId: l.presentation.id,
              factor: l.factor,
              factorVersion: l.factorVersion,
              condition: l.condition,
              quantity: l.quantity,
              baseQuantity: l.baseQuantity,
              lotId: l.lotId,
              locationId: stockable(l) ? l.locationId : null,
              serials: stockable(l) ? l.serials : [],
              unitPrice: l.unitPrice,
              discountPercent: l.discountPercent,
              ivaRate: l.ivaRate,
              lineNet: l.net,
              allocatedCharges: l.charges,
              unitCost: l.unitCost,
              unitCostBase: l.unitCostBase,
            })),
          },
          charges: {
            create: input.charges.map((c) => ({
              id: newId(),
              description: c.description,
              amount: c.amount,
            })),
          },
        },
      });

      // La orden suma lo recibido (y lo rechazado, aparte) y recalcula su estado.
      if (order) {
        const byLine = new Map<string, { received: Prisma.Decimal; rejected: Prisma.Decimal }>();
        for (const l of lines) {
          const acc = byLine.get(l.orderLineId!) ?? { received: new D(0), rejected: new D(0) };
          if (stockable(l)) acc.received = acc.received.plus(l.quantity);
          else acc.rejected = acc.rejected.plus(l.quantity);
          byLine.set(l.orderLineId!, acc);
        }
        for (const [lineId, q] of byLine) {
          await tx.purchaseOrderLine.update({
            where: { id: lineId },
            data: {
              receivedQuantity: { increment: q.received },
              rejectedQuantity: { increment: q.rejected },
            },
          });
        }
        await this.orders.refreshStatus(tx, order.id);
      }
      await this.suppliers.recordLastCost(
        tx,
        supplier.id,
        stockLines.map((l) => ({
          variantId: l.presentation.variantId,
          presentationId: l.presentation.id,
          unitPrice: new D(l.unitPrice)
            .times(new D(100).minus(l.discountPercent))
            .div(100)
            .toDecimalPlaces(4)
            .toFixed(),
          receivedOn: input.receivedOn,
        })),
        currency,
        ctx.memberId,
      );

      // Compra con comprobante: se registra en el mismo paso, conciliado con lo recibido. Los
      // gastos (flete) no se incluyen: suele facturarlos otro proveedor.
      if (input.invoice) {
        if (!stockLines.length) throw invalid('invoice', 'no_stock_lines');
        await this.invoices.createWithin(tx, ctx, {
          supplierId: supplier.id,
          branchId: warehouse.branchId,
          kind: 'invoice',
          ...input.invoice,
          currency,
          exchangeRate,
          orderId: order?.id ?? null,
          returnId: null,
          note: null,
          lines: stockLines.map((l) => ({
            receiptLineId: l.id,
            presentationId: null,
            description: null,
            quantity: l.quantity.toFixed(),
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent,
            ivaRate: l.ivaRate,
          })),
        });
      }

      const context = {
        number,
        supplierId: supplier.id,
        orderId: order?.id ?? null,
        warehouseId: warehouse.id,
        lines: lines.length,
        rejected: lines.filter((l) => !stockable(l)).length,
        operationId: operation?.id ?? null,
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'purchase_receipt.posted',
        entityType: 'purchase_receipt',
        entityId: id,
        branchId: warehouse.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchaseReceived,
        entityType: 'purchase_receipt',
        entityId: id,
        payload: {
          ...context,
          branchId: warehouse.branchId,
          currency,
          items: stockLines.map((l) => ({
            variantId: l.presentation.variantId,
            condition: l.condition,
            baseQuantity: l.baseQuantity.toFixed(),
            unitCost: l.unitCost,
          })),
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Valida y completa cada línea: artículo, cantidades, precio e importes. */
  private async prepare(
    tx: Tx,
    input: CreateReceipt,
    order: Awaited<ReturnType<OrdersService['forReceipt']>> | null,
    currency: string,
  ): Promise<Prepared[]> {
    const orderLines = new Map((order?.lines ?? []).map((l) => [l.id, l]));
    const taken = new Map<string, Prisma.Decimal>();
    const out: Prepared[] = [];
    for (const [i, line] of input.lines.entries()) {
      const at = `lines.${i}`;
      let presentation: PresentationRow;
      let factor: Prisma.Decimal;
      let factorVersion: number;
      let price: { unitPrice: string; discountPercent: string; ivaRate: Prepared['ivaRate'] };
      let orderLineId: string | null = null;
      if (order) {
        if (!line.orderLineId) throw invalid(`${at}.orderLineId`, 'required');
        const ol = orderLines.get(line.orderLineId);
        if (!ol) throw invalid(`${at}.orderLineId`, 'not_found');
        if (line.presentationId && line.presentationId !== ol.presentationId) {
          throw invalid(`${at}.presentationId`, 'mismatch');
        }
        presentation = (await presentations(tx, [ol.presentationId])).get(ol.presentationId)!;
        factor = ol.factor;
        factorVersion = ol.factorVersion;
        price = {
          unitPrice: ol.unitPrice.toFixed(),
          discountPercent: ol.discountPercent.toFixed(),
          ivaRate: ol.ivaRate,
        };
        orderLineId = ol.id;
        if (line.condition !== 'rejected') {
          const used = (taken.get(ol.id) ?? new D(0)).plus(line.quantity);
          taken.set(ol.id, used);
          const pending = pendingQuantity(
            ol.quantity.toFixed(),
            ol.receivedQuantity.minus(ol.returnedQuantity).toFixed(),
          );
          if (used.gt(pending)) throw conflict(`${at}.quantity`, 'exceeds_ordered');
        }
      } else {
        if (line.orderLineId) throw invalid(`${at}.orderLineId`, 'no_order');
        if (!line.presentationId) throw invalid(`${at}.presentationId`, 'required');
        if (line.unitPrice === null) throw invalid(`${at}.unitPrice`, 'required');
        presentation = await purchasable(tx, line.presentationId, at);
        factor = presentation.factor;
        factorVersion = presentation.factorVersion;
        price = {
          unitPrice: line.unitPrice,
          discountPercent: line.discountPercent,
          ivaRate: line.ivaRate ?? presentation.variant.product.ivaRate,
        };
      }
      const quantity = new D(line.quantity);
      const amounts = lineAmounts({ quantity: line.quantity, ...price }, currency);
      const rejected = line.condition === 'rejected';
      out.push({
        id: newId(),
        index: i,
        orderLineId,
        presentation,
        factor,
        factorVersion,
        condition: line.condition,
        quantity,
        baseQuantity: toBase(quantity, factor),
        ...price,
        net: rejected ? new D(0).toFixed(2) : amounts.net,
        charges: '0',
        unitCost: '0',
        unitCostBase: null,
        locationId: line.locationId,
        lot: rejected ? null : line.lot,
        serials: rejected ? [] : line.serials,
        lotId: null,
      });
      if (out.at(-1)!.baseQuantity.lte(0)) throw invalid(`${at}.quantity`, 'invalid_quantity');
    }
    return out;
  }

  // ── Reversión ────────────────────────────────────────────────
  reverse(id: string, input: ReverseReceipt): Promise<ReceiptDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM purchase_receipt WHERE id = ${id}::uuid FOR UPDATE`;
      const receipt = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.approve', receipt);
      if (receipt.status === 'reversed') return this.detailOf(tx, ctx, id);
      assertVersion(receipt.version, input.version);
      if (receipt.lines.some((l) => l.invoicedQuantity.gt(0))) throw conflict('status', 'invoiced');
      if (receipt.lines.some((l) => l.returnedQuantity.gt(0))) throw conflict('status', 'returned');

      let reversal: { id: string; number: string; movementIds: string[] } | null = null;
      if (receipt.operationId) {
        const op = await tx.stockOperation.findUniqueOrThrow({
          where: { id: receipt.operationId },
          include: {
            movements: {
              include: { serials: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            },
          },
        });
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
        reversal = await this.engine.recordDetailed(
          tx,
          {
            kind: 'reversal',
            status: 'posted',
            warehouseId: op.warehouseId,
            branchId: op.branchId,
            note: input.reason,
            idempotencyKey: input.idempotencyKey,
            reversalOfId: op.id,
            sourceType: 'purchase_receipt',
            sourceId: receipt.id,
          },
          drafts,
          ctx.memberId,
        );
        await tx.stockOperation.update({
          where: { id: op.id },
          data: { status: 'reversed', version: { increment: 1 } },
        });
        const layers = await tx.stockCostLayer.findMany({
          where: { movementId: { in: op.movements.map((m) => m.id) } },
        });
        const layerOf = new Map(layers.map((l) => [l.movementId, l]));
        await this.engine.addCostLayers(
          tx,
          op.movements.flatMap((m, i) => {
            const l = layerOf.get(m.id);
            return l
              ? [
                  {
                    movementId: reversal!.movementIds[i]!,
                    variantId: l.variantId,
                    warehouseId: l.warehouseId,
                    lotId: l.lotId,
                    quantity: l.quantity.negated().toFixed(),
                    unitCost: l.unitCost.toFixed(),
                    currency: l.currency,
                    unitCostBase: l.unitCostBase?.toFixed() ?? null,
                    sourceType: 'purchase_receipt',
                    sourceId: receipt.id,
                  },
                ]
              : [];
          }),
        );
      }
      if (receipt.orderId) {
        for (const l of receipt.lines) {
          if (!l.orderLineId) continue;
          await tx.purchaseOrderLine.update({
            where: { id: l.orderLineId },
            data: stockable(l)
              ? { receivedQuantity: { decrement: l.quantity } }
              : { rejectedQuantity: { decrement: l.quantity } },
          });
        }
        await this.orders.refreshStatus(tx, receipt.orderId);
      }
      await tx.purchaseReceipt.update({
        where: { id },
        data: {
          status: 'reversed',
          reversedAt: new Date(),
          reversedBy: ctx.memberId,
          reversalReason: input.reason,
          reversalOperationId: reversal?.id ?? null,
          version: { increment: 1 },
        },
      });
      const context = { number: receipt.number, reason: input.reason, reversalId: reversal?.id };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'purchase_receipt.reversed',
        entityType: 'purchase_receipt',
        entityId: id,
        branchId: receipt.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchaseReceiptReversed,
        entityType: 'purchase_receipt',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: ReceiptQuery): Promise<ReceiptPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.purchaseReceipt.findMany({
        where: {
          AND: [
            scopeWhere(ctx, 'purchasing.view'),
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.orderId ? { orderId: query.orderId } : {},
            query.warehouseId ? { warehouseId: query.warehouseId } : {},
            query.status ? { status: query.status } : {},
            query.direct === 'true' ? { orderId: null } : {},
            query.direct === 'false' ? { orderId: { not: null } } : {},
            page.where ?? {},
          ],
        },
        include: { lines: true, charges: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const refs = await this.refs(tx, result.items);
      return {
        items: result.items.map((r) => {
          const billable = r.lines.filter(stockable);
          const invoiced = billable.reduce((a, l) => a.plus(l.invoicedQuantity), new D(0));
          const total = billable.reduce((a, l) => a.plus(l.quantity), new D(0));
          return {
            ...this.header(r, refs),
            lineCount: r.lines.length,
            hasIssues: r.lines.some((l) => l.condition !== 'accepted'),
            invoiced: invoiced.lte(0) ? 'none' : invoiced.gte(total) ? 'full' : 'partial',
          };
        }),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<ReceiptDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  /** Líneas recibidas de un proveedor que falta facturar (para conciliar un comprobante). */
  uninvoiced(supplierId: string): Promise<{ items: UninvoicedLine[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const receipts = await tx.purchaseReceipt.findMany({
        where: {
          AND: [scopeWhere(ctx, 'purchasing.view'), { supplierId, status: 'posted' }],
        },
        include: { lines: true },
        orderBy: { receivedOn: 'desc' },
        take: 200,
      });
      const orders = await tx.purchaseOrder.findMany({
        where: { id: { in: receipts.map((r) => r.orderId).filter((x): x is string => !!x) } },
        select: { id: true, number: true },
      });
      const orderOf = new Map(orders.map((o) => [o.id, o]));
      const lines = receipts.flatMap((r) =>
        r.lines
          .filter((l) => stockable(l) && l.invoicedQuantity.lt(l.quantity))
          .map((l) => ({ receipt: r, line: l })),
      );
      const dtos = await this.lineDtos(
        tx,
        lines.map((x) => x.line),
      );
      return {
        items: lines.map(({ receipt, line }) => ({
          receipt: {
            id: receipt.id,
            number: receipt.number,
            receivedOn: day(receipt.receivedOn)!,
            currency: receipt.currency,
          },
          order: receipt.orderId ? (orderOf.get(receipt.orderId) ?? null) : null,
          line: dtos.get(line.id)!,
          pendingQuantity: line.quantity.minus(line.invoicedQuantity).toFixed(),
        })),
      };
    });
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<ReceiptDto> {
    const r = await this.load(tx, id);
    assertVisible(ctx, r);
    const refs = await this.refs(tx, [r]);
    const [lines, order, ops, invoiceLines, returns] = await Promise.all([
      this.lineDtos(tx, r.lines),
      r.orderId
        ? tx.purchaseOrder.findUnique({
            where: { id: r.orderId },
            select: { id: true, number: true },
          })
        : null,
      tx.stockOperation.findMany({
        where: {
          id: {
            in: [r.operationId, r.reversalOperationId].filter((x): x is string => !!x),
          },
        },
        select: { id: true, number: true },
      }),
      tx.purchaseInvoiceLine.findMany({
        where: { receiptLineId: { in: r.lines.map((l) => l.id) } },
        select: { invoiceId: true },
        distinct: ['invoiceId'],
      }),
      tx.purchaseReturn.findMany({
        where: { receiptId: id },
        select: { id: true, number: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const invoices = await tx.purchaseInvoice.findMany({
      where: { id: { in: invoiceLines.map((l) => l.invoiceId) } },
      select: { id: true, number: true, documentNumber: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    const opOf = new Map(ops.map((o) => [o.id, o]));
    const posted = r.status === 'posted';
    const billable = r.lines.filter(stockable);
    const pendingInvoice = billable.some((l) => l.invoicedQuantity.lt(l.quantity));
    const returnable = billable.some((l) => l.returnedQuantity.lt(l.quantity));
    return {
      ...this.header(r, refs),
      order: order ?? null,
      exchangeRate: r.exchangeRate?.toFixed() ?? null,
      note: r.note,
      charges: r.charges.map((c) => ({
        id: c.id,
        description: c.description,
        amount: c.amount.toFixed(),
      })),
      operation: r.operationId ? (opOf.get(r.operationId) ?? null) : null,
      reversalOperation: r.reversalOperationId ? (opOf.get(r.reversalOperationId) ?? null) : null,
      invoices,
      returns,
      lines: [...r.lines].sort((a, b) => a.position - b.position).map((l) => lines.get(l.id)!),
      reversedAt: r.reversedAt?.toISOString() ?? null,
      reversedBy: memberOf(refs.members, r.reversedBy),
      reversalReason: r.reversalReason,
      can: {
        reverse:
          posted &&
          within(ctx, 'purchasing.approve', r) &&
          !r.lines.some((l) => l.invoicedQuantity.gt(0) || l.returnedQuantity.gt(0)),
        return: posted && returnable && within(ctx, 'purchasing.manage', r),
        invoice: posted && pendingInvoice && within(ctx, 'purchasing.manage', r),
      },
      version: r.version,
    };
  }

  /** DTO de líneas con artículo, lote y ubicación legibles. */
  async lineDtos(tx: Tx, rows: ReceiptLineRow[]): Promise<Map<string, ReceiptLineDto>> {
    const [pres, lots, locations] = await Promise.all([
      presentations(
        tx,
        rows.map((l) => l.presentationId),
      ),
      tx.stockLot.findMany({
        where: { id: { in: rows.map((l) => l.lotId).filter((x): x is string => !!x) } },
        select: { id: true, code: true, expiresOn: true },
      }),
      tx.location.findMany({
        where: { id: { in: rows.map((l) => l.locationId).filter((x): x is string => !!x) } },
        select: { id: true, code: true },
      }),
    ]);
    const lotOf = new Map(lots.map((l) => [l.id, l]));
    const locOf = new Map(locations.map((l) => [l.id, l]));
    return new Map(
      rows.map((l) => {
        const lot = l.lotId ? lotOf.get(l.lotId) : undefined;
        const p = pres.get(l.presentationId);
        return [
          l.id,
          {
            id: l.id,
            orderLineId: l.orderLineId,
            item: p ? toItem(p, l.factor) : missingItem(l),
            condition: l.condition,
            quantity: l.quantity.toFixed(),
            baseQuantity: l.baseQuantity.toFixed(),
            lot: lot ? { id: lot.id, code: lot.code, expiresOn: day(lot.expiresOn) } : null,
            location: l.locationId ? (locOf.get(l.locationId) ?? null) : null,
            serials: l.serials,
            unitPrice: l.unitPrice.toFixed(),
            discountPercent: l.discountPercent.toFixed(),
            ivaRate: l.ivaRate,
            net: l.lineNet.toFixed(),
            allocatedCharges: l.allocatedCharges.toFixed(),
            unitCost: l.unitCost.toFixed(),
            unitCostBase: l.unitCostBase?.toFixed() ?? null,
            invoicedQuantity: l.invoicedQuantity.toFixed(),
            returnedQuantity: l.returnedQuantity.toFixed(),
          },
        ];
      }),
    );
  }

  async load(tx: Tx, id: string): Promise<ReceiptRow> {
    const r = await tx.purchaseReceipt.findUnique({
      where: { id },
      include: { lines: true, charges: true },
    });
    if (!r) throw notFound();
    return r;
  }

  private async refs(tx: Tx, rows: ReceiptRow[]) {
    const [suppliers, branches, warehouses, members, orders] = await Promise.all([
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
        rows.flatMap((r) => [r.createdBy, r.reversedBy]),
      ),
      tx.purchaseOrder.findMany({
        where: { id: { in: rows.map((r) => r.orderId).filter((x): x is string => !!x) } },
        select: { id: true, number: true },
      }),
    ]);
    return {
      suppliers,
      branches,
      warehouses,
      members,
      orders: new Map(orders.map((o) => [o.id, o])),
    };
  }

  private header(r: ReceiptRow, refs: Awaited<ReturnType<ReceiptsService['refs']>>) {
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      supplier: supplierOf(refs.suppliers, r.supplierId),
      order: r.orderId ? (refs.orders.get(r.orderId) ?? null) : null,
      branch: refs.branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
      warehouse: refOf(refs.warehouses.get(r.warehouseId), r.warehouseId),
      receivedOn: day(r.receivedOn)!,
      deliveryNote: r.deliveryNote,
      currency: r.currency,
      totals: {
        net: r.netTotal.toFixed(),
        charges: r.chargesTotal.toFixed(),
        total: r.netTotal.plus(r.chargesTotal).toFixed(),
      },
      createdAt: r.createdAt.toISOString(),
      createdBy: memberOf(refs.members, r.createdBy),
    };
  }
}

export const missingItem = (l: {
  variantId: string;
  presentationId: string;
  factor: Prisma.Decimal;
}): PurchaseItem => ({
  variantId: l.variantId,
  productId: l.variantId,
  presentationId: l.presentationId,
  productName: '—',
  variantLabel: '',
  presentationName: '',
  factor: l.factor.toFixed(),
  baseUnit: 'unit',
  sku: null,
  ivaRate: null,
  tracksLots: false,
  tracksExpiry: false,
  tracksSerials: false,
});

/**
 * El motor de stock ubica los errores por su propia numeración de líneas (sólo las que ingresan):
 * se traducen a la posición en el pedido para que el formulario los muestre en su lugar.
 */
function remapLines(err: unknown, positions: number[]): unknown {
  const fields = (err as { fieldErrors?: { path: string; code: string }[] }).fieldErrors;
  if (!fields) return err;
  for (const f of fields) {
    const m = /^lines\.(\d+)(.*)$/.exec(f.path);
    if (m) f.path = `lines.${positions[Number(m[1])] ?? m[1]}${m[2]}`;
  }
  return err;
}
