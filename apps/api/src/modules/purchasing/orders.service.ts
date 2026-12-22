import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CloseOrder,
  type CreateOrder,
  type DecideOrder,
  type OrderDto,
  type OrderLineInput,
  type OrderPage,
  type OrderQuery,
  type PurchaseOrderStatus,
  type UpdateOrder,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { documentTotals, lineAmounts, newId, pendingQuantity } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  activeSupplier,
  assertVersion,
  assertVisible,
  assertWithin,
  baseRate,
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  lockIdempotency,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  orgContext,
  presentations,
  purchasable,
  purchasingSettings,
  rateFor,
  refOf,
  scopeWhere,
  supplierOf,
  supplierRefs,
  toItem,
  warehouseRefs,
  within,
} from './purchasing-common';

type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: { lines: true } }>;
type LineRow = OrderRow['lines'][number];

const EDITABLE: PurchaseOrderStatus[] = ['draft'];
const RECEIVABLE: PurchaseOrderStatus[] = ['approved', 'partially_received'];
const CANCELLABLE: PurchaseOrderStatus[] = ['draft', 'pending_approval', 'approved'];

/** Recibido que cuenta para la orden: lo recibido menos lo devuelto para reposición. */
const effective = (l: LineRow) => l.receivedQuantity.minus(l.returnedQuantity);

/**
 * Órdenes de compra (02 §4). No modifican el inventario: lo hacen las recepciones. Ciclo:
 * borrador → (pendiente de aprobación) → aprobada → recibida en parte → recibida; se puede cerrar
 * con faltantes o anular mientras no se haya recibido nada.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Alta y edición ───────────────────────────────────────────
  create(input: CreateOrder): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.purchaseOrder.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, repeated.id);
      const supplier = await activeSupplier(tx, input.supplierId);
      const warehouse = await this.warehouse(tx, ctx, input.warehouseId);
      const { baseCurrency } = await orgContext(tx);
      const exchangeRate = rateFor(input.currency, baseCurrency, input.exchangeRate, false);
      const lines = await this.buildLines(tx, input.currency, input.lines);
      const totals = documentTotals(lines, input.currency);
      const id = newId();
      const number = await nextNumber(tx, 'purchase_order', 'OC');
      await tx.purchaseOrder.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          supplierId: supplier.id,
          supplierName: supplier.tradeName ?? supplier.name,
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          status: 'draft',
          currency: input.currency,
          exchangeRate,
          expectedOn: input.expectedOn ? new Date(`${input.expectedOn}T00:00:00Z`) : null,
          paymentTermDays: input.paymentTermDays ?? supplier.paymentTermDays,
          note: input.note,
          netTotal: totals.net,
          taxTotal: totals.tax,
          total: totals.total,
          idempotencyKey: input.idempotencyKey,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId,
          lines: {
            create: lines.map((l) => ({ ...l, id: newId() })),
          },
        },
      });
      await this.event(tx, 'purchase_order.created', DomainEventType.purchaseOrderCreated, {
        id,
        branchId: warehouse.branchId,
        context: { number, supplierId: supplier.id, total: totals.total, currency: input.currency },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  update(id: string, input: UpdateOrder): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const order = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.manage', order);
      assertVersion(order.version, input.version);
      if (!EDITABLE.includes(order.status)) throw conflict('status', 'not_editable');
      const supplier = input.supplierId ? await activeSupplier(tx, input.supplierId) : null;
      const warehouse = input.warehouseId ? await this.warehouse(tx, ctx, input.warehouseId) : null;
      const currency = input.currency ?? order.currency;
      const { baseCurrency } = await orgContext(tx);
      const exchangeRate = rateFor(
        currency,
        baseCurrency,
        input.exchangeRate !== undefined
          ? input.exchangeRate
          : (order.exchangeRate?.toFixed() ?? null),
        false,
      );
      let totals: { net: string; tax: string; total: string } | null = null;
      if (input.lines || input.currency) {
        const lines = input.lines
          ? await this.buildLines(tx, currency, input.lines)
          : await this.buildLines(
              tx,
              currency,
              order.lines.map((l) => ({
                presentationId: l.presentationId,
                quantity: l.quantity.toFixed(),
                unitPrice: l.unitPrice.toFixed(),
                discountPercent: l.discountPercent.toFixed(),
                ivaRate: l.ivaRate,
                supplierCode: l.supplierCode,
              })),
            );
        totals = documentTotals(lines, currency);
        await tx.purchaseOrderLine.deleteMany({ where: { orderId: id } });
        await tx.purchaseOrderLine.createMany({
          data: lines.map((l) => ({
            ...l,
            id: newId(),
            organizationId: currentOrganizationId(),
            orderId: id,
          })),
        });
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(supplier
            ? { supplierId: supplier.id, supplierName: supplier.tradeName ?? supplier.name }
            : {}),
          ...(warehouse ? { warehouseId: warehouse.id, branchId: warehouse.branchId } : {}),
          currency,
          exchangeRate,
          ...(input.expectedOn !== undefined
            ? { expectedOn: input.expectedOn ? new Date(`${input.expectedOn}T00:00:00Z`) : null }
            : {}),
          ...(input.paymentTermDays !== undefined
            ? { paymentTermDays: input.paymentTermDays }
            : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          ...(totals ? { netTotal: totals.net, taxTotal: totals.tax, total: totals.total } : {}),
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'purchase_order.updated', DomainEventType.purchaseOrderUpdated, {
        id,
        branchId: warehouse?.branchId ?? order.branchId,
        context: { number: order.number, lines: !!input.lines },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Líneas con equivalencia vigente (P04), alícuota del producto por defecto e importes. */
  private async buildLines(tx: Tx, currency: string, input: OrderLineInput[]) {
    const out = [];
    for (const [i, line] of input.entries()) {
      const p = await purchasable(tx, line.presentationId, `lines.${i}`);
      const ivaRate = line.ivaRate ?? p.variant.product.ivaRate;
      const amounts = lineAmounts({ ...line, ivaRate }, currency);
      out.push({
        position: i,
        variantId: p.variantId,
        presentationId: p.id,
        factor: p.factor,
        factorVersion: p.factorVersion,
        supplierCode: line.supplierCode,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent,
        ivaRate,
        lineNet: amounts.net,
        lineTax: amounts.tax,
      });
    }
    return out;
  }

  private async warehouse(tx: Tx, ctx: AccessContext, warehouseId: string) {
    const w = await tx.warehouse.findUnique({ where: { id: warehouseId } });
    if (!w) throw invalid('warehouseId', 'not_found');
    this.access.assertBranch(ctx, 'purchasing.manage', w.branchId);
    if (!w.isActive) throw invalid('warehouseId', 'inactive_warehouse');
    return w;
  }

  // ── Ciclo ────────────────────────────────────────────────────
  submit(id: string, input: { version: number }): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const order = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.manage', order);
      assertVersion(order.version, input.version);
      if (order.status !== 'draft') throw conflict('status', 'not_editable');
      await activeSupplier(tx, order.supplierId);
      const pending = await this.needsApproval(tx, ctx, order);
      const now = new Date();
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: pending ? 'pending_approval' : 'approved',
          submittedAt: now,
          submittedBy: ctx.memberId,
          rejectionNote: null,
          version: { increment: 1 },
        },
      });
      await this.event(
        tx,
        pending ? 'purchase_order.submitted' : 'purchase_order.approved',
        pending ? DomainEventType.purchaseOrderSubmitted : DomainEventType.purchaseOrderApproved,
        {
          id,
          branchId: order.branchId,
          context: { number: order.number, total: order.total.toFixed(), automatic: !pending },
        },
      );
      return this.detailOf(tx, ctx, id);
    });
  }

  approve(id: string, input: DecideOrder): Promise<OrderDto> {
    return this.decide(id, input, true);
  }

  reject(id: string, input: DecideOrder): Promise<OrderDto> {
    return this.decide(id, input, false);
  }

  private decide(id: string, input: DecideOrder, approve: boolean): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const order = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.approve', order);
      assertVersion(order.version, input.version);
      if (order.status !== 'pending_approval') throw conflict('status', 'not_pending');
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          // Rechazada vuelve a borrador con el motivo, para corregirla y reenviarla.
          status: approve ? 'approved' : 'draft',
          decidedAt: new Date(),
          decidedBy: ctx.memberId,
          rejectionNote: approve ? null : input.note,
          version: { increment: 1 },
        },
      });
      await this.event(
        tx,
        approve ? 'purchase_order.approved' : 'purchase_order.rejected',
        approve ? DomainEventType.purchaseOrderApproved : DomainEventType.purchaseOrderRejected,
        {
          id,
          branchId: order.branchId,
          context: { number: order.number, ...(input.note ? { note: input.note } : {}) },
        },
      );
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Cierra una orden recibida en parte: lo que falta ya no se espera. */
  close(id: string, input: CloseOrder): Promise<OrderDto> {
    return this.finish(id, input, 'closed');
  }

  /** Anula una orden sin recepciones. */
  cancel(id: string, input: CloseOrder): Promise<OrderDto> {
    return this.finish(id, input, 'cancelled');
  }

  private finish(id: string, input: CloseOrder, to: 'closed' | 'cancelled'): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const order = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.manage', order);
      assertVersion(order.version, input.version);
      const receipts = await tx.purchaseReceipt.count({ where: { orderId: id, status: 'posted' } });
      if (
        to === 'closed' &&
        (!['partially_received', 'approved'].includes(order.status) || receipts === 0)
      ) {
        throw conflict('status', 'not_closable');
      }
      if (to === 'cancelled' && (!CANCELLABLE.includes(order.status) || receipts > 0)) {
        throw conflict('status', 'not_cancellable');
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: to,
          closeReason: input.reason,
          closedAt: new Date(),
          closedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      const pending = order.lines
        .map((l) => pendingQuantity(l.quantity.toFixed(), effective(l).toFixed()))
        .filter((q) => new D(q).gt(0)).length;
      await this.event(
        tx,
        `purchase_order.${to}`,
        to === 'closed'
          ? DomainEventType.purchaseOrderClosed
          : DomainEventType.purchaseOrderCancelled,
        {
          id,
          branchId: order.branchId,
          context: { number: order.number, reason: input.reason, pendingLines: pending },
        },
      );
      return this.detailOf(tx, ctx, id);
    });
  }

  /**
   * Necesita aprobación si hay umbral, quien la envía no puede aprobar en la sucursal y el total
   * con IVA, en moneda base, lo supera. En otra moneda sin tasa no se puede comparar: se aprueba.
   */
  private async needsApproval(tx: Tx, ctx: AccessContext, order: OrderRow): Promise<boolean> {
    const { approvalThreshold } = await purchasingSettings(tx);
    if (approvalThreshold === null) return false;
    if (within(ctx, 'purchasing.approve', order)) return false;
    const { baseCurrency } = await orgContext(tx);
    const rate = baseRate(order.currency, baseCurrency, order.exchangeRate?.toFixed() ?? null);
    if (rate === null) return true;
    return order.total.times(rate).gt(approvalThreshold);
  }

  // ── Para las recepciones ─────────────────────────────────────
  /** Orden en la que se puede recibir, bloqueada hasta el fin de la transacción. */
  async forReceipt(tx: Tx, ctx: AccessContext, orderId: string): Promise<OrderRow> {
    await tx.$executeRaw`SELECT id FROM purchase_order WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await this.load(tx, orderId);
    assertVisible(ctx, order);
    if (!RECEIVABLE.includes(order.status)) throw conflict('orderId', 'not_receivable');
    return order;
  }

  /** Recalcula el estado según lo recibido (recepciones, reversiones y devoluciones). */
  async refreshStatus(tx: Tx, orderId: string): Promise<void> {
    const order = await this.load(tx, orderId);
    if (!['approved', 'partially_received', 'received'].includes(order.status)) return;
    const any = order.lines.some((l) => effective(l).gt(0));
    const complete = order.lines.every((l) => effective(l).gte(l.quantity));
    const status: PurchaseOrderStatus = complete
      ? 'received'
      : any
        ? 'partially_received'
        : 'approved';
    if (status !== order.status) {
      await tx.purchaseOrder.update({
        where: { id: orderId },
        data: { status, version: { increment: 1 } },
      });
    }
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: OrderQuery): Promise<OrderPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.purchaseOrder.findMany({
        where: {
          AND: [
            scopeWhere(ctx, 'purchasing.view'),
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.status ? { status: query.status } : {},
            query.open === 'true' ? { status: { in: RECEIVABLE } } : {},
            query.q ? { number: { contains: query.q, mode: 'insensitive' as const } } : {},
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
        items: result.items.map((o) => {
          const ordered = o.lines.reduce((a, l) => a.plus(l.quantity), new D(0));
          const got = o.lines.reduce(
            (a, l) => a.plus(Prisma.Decimal.min(effective(l), l.quantity)),
            new D(0),
          );
          return {
            ...this.header(o, refs),
            lineCount: o.lines.length,
            receivedPercent: ordered.gt(0) ? Math.round(got.div(ordered).times(100).toNumber()) : 0,
          };
        }),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<OrderDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<OrderDto> {
    const o = await this.load(tx, id);
    assertVisible(ctx, o);
    const refs = await this.refs(tx, [o]);
    const [pres, receipts, invoicedRows] = await Promise.all([
      presentations(
        tx,
        o.lines.map((l) => l.presentationId),
      ),
      tx.purchaseReceipt.findMany({
        where: { orderId: id },
        orderBy: { createdAt: 'asc' },
        select: { id: true, number: true, receivedOn: true, status: true },
      }),
      tx.purchaseReceiptLine.groupBy({
        by: ['orderLineId'],
        where: { orderLineId: { in: o.lines.map((l) => l.id) }, receipt: { status: 'posted' } },
        _sum: { invoicedQuantity: true },
      }),
    ]);
    const invoicedBy = new Map(invoicedRows.map((r) => [r.orderLineId, r._sum.invoicedQuantity]));
    const receiptLineIds = (
      await tx.purchaseReceiptLine.findMany({
        where: { receiptId: { in: receipts.map((r) => r.id) } },
        select: { id: true },
      })
    ).map((r) => r.id);
    const invoiceIds = receiptLineIds.length
      ? (
          await tx.purchaseInvoiceLine.findMany({
            where: { receiptLineId: { in: receiptLineIds } },
            select: { invoiceId: true },
            distinct: ['invoiceId'],
          })
        ).map((l) => l.invoiceId)
      : [];
    const invoices = await tx.purchaseInvoice.findMany({
      where: { OR: [{ orderId: id }, { id: { in: invoiceIds } }] },
      orderBy: { createdAt: 'asc' },
      select: { id: true, number: true, documentNumber: true, status: true },
    });
    const manage = within(ctx, 'purchasing.manage', o);
    const decimals = (v: Prisma.Decimal) => v.toFixed();
    return {
      ...this.header(o, refs),
      exchangeRate: o.exchangeRate?.toFixed() ?? null,
      paymentTermDays: o.paymentTermDays,
      note: o.note,
      rejectionNote: o.rejectionNote,
      closeReason: o.closeReason,
      submittedAt: o.submittedAt?.toISOString() ?? null,
      decidedAt: o.decidedAt?.toISOString() ?? null,
      decidedBy: memberOf(refs.members, o.decidedBy),
      closedAt: o.closedAt?.toISOString() ?? null,
      lines: [...o.lines]
        .sort((a, b) => a.position - b.position)
        .map((l) => {
          const p = pres.get(l.presentationId);
          return {
            id: l.id,
            position: l.position,
            item: p
              ? toItem(p, l.factor)
              : {
                  variantId: l.variantId,
                  productId: l.variantId,
                  presentationId: l.presentationId,
                  productName: '—',
                  variantLabel: '',
                  presentationName: '',
                  factor: l.factor.toFixed(),
                  baseUnit: 'unit' as const,
                  sku: null,
                  ivaRate: l.ivaRate,
                  tracksLots: false,
                  tracksExpiry: false,
                  tracksSerials: false,
                },
            supplierCode: l.supplierCode,
            quantity: decimals(l.quantity),
            receivedQuantity: decimals(l.receivedQuantity),
            rejectedQuantity: decimals(l.rejectedQuantity),
            returnedQuantity: decimals(l.returnedQuantity),
            pendingQuantity: pendingQuantity(l.quantity.toFixed(), effective(l).toFixed()),
            invoicedQuantity: new D(invoicedBy.get(l.id) ?? 0).toFixed(),
            unitPrice: decimals(l.unitPrice),
            discountPercent: decimals(l.discountPercent),
            ivaRate: l.ivaRate,
            net: decimals(l.lineNet),
            tax: decimals(l.lineTax),
          };
        }),
      receipts: receipts.map((r) => ({
        id: r.id,
        number: r.number,
        receivedOn: day(r.receivedOn)!,
        status: r.status,
      })),
      invoices,
      needsApproval: o.status === 'draft' ? await this.needsApproval(tx, ctx, o) : false,
      can: {
        edit: manage && EDITABLE.includes(o.status),
        submit: manage && o.status === 'draft',
        approve: within(ctx, 'purchasing.approve', o) && o.status === 'pending_approval',
        receive: this.access.has(ctx, 'purchasing.receive') && RECEIVABLE.includes(o.status),
        close:
          manage && ['partially_received', 'approved'].includes(o.status) && receipts.length > 0,
        cancel:
          manage && CANCELLABLE.includes(o.status) && !receipts.some((r) => r.status === 'posted'),
      },
      version: o.version,
    };
  }

  private async load(tx: Tx, id: string): Promise<OrderRow> {
    const o = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!o) throw notFound();
    return o;
  }

  private async refs(tx: Tx, orders: OrderRow[]) {
    const [suppliers, branches, warehouses, members] = await Promise.all([
      supplierRefs(
        tx,
        orders.map((o) => o.supplierId),
      ),
      branchRefs(
        tx,
        orders.map((o) => o.branchId),
      ),
      warehouseRefs(
        tx,
        orders.map((o) => o.warehouseId),
      ),
      memberRefs(
        tx,
        orders.flatMap((o) => [o.createdBy, o.decidedBy]),
      ),
    ]);
    return { suppliers, branches, warehouses, members };
  }

  private header(o: OrderRow, refs: Awaited<ReturnType<OrdersService['refs']>>) {
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      supplier: supplierOf(refs.suppliers, o.supplierId),
      branch: refs.branches.get(o.branchId) ?? { id: o.branchId, name: '—' },
      warehouse: refOf(refs.warehouses.get(o.warehouseId), o.warehouseId),
      currency: o.currency,
      expectedOn: day(o.expectedOn),
      totals: { net: o.netTotal.toFixed(), tax: o.taxTotal.toFixed(), total: o.total.toFixed() },
      createdAt: o.createdAt.toISOString(),
      createdBy: memberOf(refs.members, o.createdBy),
    };
  }

  private async event(
    tx: Tx,
    action: string,
    eventType: DomainEventType,
    e: { id: string; branchId: string; context: Prisma.InputJsonObject },
  ) {
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: 'purchase_order',
      entityId: e.id,
      branchId: e.branchId,
      context: e.context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'purchase_order',
      entityId: e.id,
      payload: e.context,
    });
  }
}
