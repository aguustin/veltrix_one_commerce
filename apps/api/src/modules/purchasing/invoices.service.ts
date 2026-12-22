import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreateInvoice,
  type InvoiceDto,
  type InvoiceLineDto,
  type InvoiceMatch,
  type InvoicePage,
  type InvoiceQuery,
  type InvoiceRow,
  type Reconciliation,
  type VoidInvoice,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { documentTotals, lineAmounts, newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { unique } from '../catalog/catalog-common';
import { ObligationsService } from '../finance/obligations.service';
import {
  activeSupplier,
  addDays,
  asDate,
  assertVersion,
  assertVisible,
  assertWithin,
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
  scopeWhere,
  supplierOf,
  supplierRefs,
  toItem,
  within,
} from './purchasing-common';

type InvoiceRowDb = Prisma.PurchaseInvoiceGetPayload<{ include: { lines: true } }>;
export type InvoiceInput = Omit<CreateInvoice, 'idempotencyKey'> & { idempotencyKey?: string };

const PREFIX: Record<CreateInvoice['kind'], string> = {
  invoice: 'FC',
  debit_note: 'ND',
  credit_note: 'NC',
};

/** Precio unitario neto de descuento, para comparar comprobante y recepción. */
const unitNet = (price: Prisma.Decimal | string, discount: Prisma.Decimal | string) =>
  new D(price).times(new D(100).minus(discount)).div(100).toDecimalPlaces(4);

/**
 * Comprobantes de proveedor (02 §4): factura, nota de débito y nota de crédito. Son independientes
 * de órdenes y recepciones y se concilian por línea con lo recibido. Registrar uno origina la
 * obligación en Finanzas (a pagar, o a favor si es nota de crédito); anularlo la anula.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly obligations: ObligationsService,
  ) {}

  create(input: CreateInvoice): Promise<InvoiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.purchaseInvoice.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, repeated.id);
      const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
      if (!branch) throw invalid('branchId', 'not_found');
      this.access.assertBranch(ctx, 'purchasing.manage', branch.id);
      if (!branch.isActive) throw invalid('branchId', 'inactive_branch');
      const { id } = await this.createWithin(tx, ctx, input);
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Registro dentro de una transacción ya abierta (también desde una compra directa). */
  async createWithin(tx: Tx, ctx: AccessContext, input: InvoiceInput) {
    const supplier = await activeSupplier(tx, input.supplierId);
    const { baseCurrency } = await orgContext(tx);
    const exchangeRate = rateFor(input.currency, baseCurrency, input.exchangeRate, false);
    const duplicated = await tx.purchaseInvoice.findFirst({
      where: {
        supplierId: supplier.id,
        kind: input.kind,
        letter: input.letter,
        documentNumber: input.documentNumber,
        status: { not: 'voided' },
      },
    });
    if (duplicated) throw conflict('documentNumber', 'duplicated_document');
    if (input.dueOn && input.dueOn < input.issuedOn) throw invalid('dueOn', 'before_issue');

    // Referencias opcionales: orden y devolución del mismo proveedor.
    if (input.orderId) {
      const order = await tx.purchaseOrder.findUnique({ where: { id: input.orderId } });
      if (!order || order.supplierId !== supplier.id) throw invalid('orderId', 'not_found');
    }
    const ret = input.returnId
      ? await tx.purchaseReturn.findUnique({ where: { id: input.returnId } })
      : null;
    if (input.returnId) {
      if (!ret || ret.supplierId !== supplier.id) throw invalid('returnId', 'not_found');
      if (input.kind !== 'credit_note') throw invalid('returnId', 'credit_note_only');
    }

    const lines: {
      id: string;
      position: number;
      receiptLineId: string | null;
      variantId: string | null;
      presentationId: string | null;
      description: string;
      quantity: string;
      unitPrice: string;
      discountPercent: string;
      ivaRate: (typeof input.lines)[number]['ivaRate'];
      lineNet: string;
      lineTax: string;
    }[] = [];
    for (const [i, line] of input.lines.entries()) {
      const at = `lines.${i}`;
      let variantId: string | null = null;
      let presentationId: string | null = null;
      let description = line.description;
      let ivaRate = line.ivaRate;
      if (line.receiptLineId) {
        if (input.kind === 'credit_note') throw invalid(`${at}.receiptLineId`, 'not_allowed');
        const rl = await tx.purchaseReceiptLine.findUnique({
          where: { id: line.receiptLineId },
          include: { receipt: { select: { supplierId: true, status: true, currency: true } } },
        });
        if (!rl || rl.receipt.supplierId !== supplier.id) {
          throw invalid(`${at}.receiptLineId`, 'not_found');
        }
        if (rl.receipt.status !== 'posted' || rl.condition === 'rejected') {
          throw invalid(`${at}.receiptLineId`, 'not_invoiceable');
        }
        if (rl.receipt.currency !== input.currency) {
          throw invalid(`${at}.receiptLineId`, 'currency_mismatch');
        }
        variantId = rl.variantId;
        presentationId = rl.presentationId;
        ivaRate ??= rl.ivaRate;
      } else if (line.presentationId) {
        const p = await purchasable(tx, line.presentationId, at);
        variantId = p.variantId;
        presentationId = p.id;
        ivaRate ??= p.variant.product.ivaRate;
      } else if (!description) {
        throw invalid(`${at}.description`, 'required');
      }
      if (!description && presentationId) {
        const p = (await presentations(tx, [presentationId])).get(presentationId)!;
        const item = toItem(p);
        description = [item.productName, item.variantLabel, item.presentationName]
          .filter(Boolean)
          .join(' · ');
      }
      const amounts = lineAmounts({ ...line, ivaRate }, input.currency);
      lines.push({
        id: newId(),
        position: i,
        receiptLineId: line.receiptLineId,
        variantId,
        presentationId,
        description: description!.slice(0, 200),
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent,
        ivaRate,
        lineNet: amounts.net,
        lineTax: amounts.tax,
      });
    }
    const totals = documentTotals(
      lines.map((l) => ({ ...l, quantity: l.quantity, unitPrice: l.unitPrice })),
      input.currency,
      input.otherTaxes,
    );
    if (new D(totals.total).lte(0)) throw invalid('lines', 'zero_total');

    // Lo facturado se descuenta de lo recibido pendiente de facturar.
    if (input.kind === 'invoice') {
      for (const l of lines) {
        if (!l.receiptLineId) continue;
        await tx.purchaseReceiptLine.update({
          where: { id: l.receiptLineId },
          data: { invoicedQuantity: { increment: l.quantity } },
        });
      }
    }

    const settings = await purchasingSettings(tx);
    const dueOn =
      input.dueOn ??
      addDays(input.issuedOn, supplier.paymentTermDays ?? settings.defaultPaymentTermDays);
    const id = newId();
    const number = await nextNumber(tx, 'purchase_invoice', 'CP');
    const label = [PREFIX[input.kind], input.letter, input.documentNumber]
      .filter(Boolean)
      .join(' ');
    const obligation = await this.obligations.createFromSource(
      tx,
      {
        direction: input.kind === 'credit_note' ? 'receivable' : 'payable',
        supplierId: supplier.id,
        branchId: input.branchId,
        sourceType: 'purchase_invoice',
        sourceId: id,
        description: `${label} · ${supplier.tradeName ?? supplier.name}`,
        currency: input.currency,
        amount: totals.total,
        issuedOn: input.issuedOn,
        dueOn,
      },
      ctx.memberId,
    );
    const organizationId = currentOrganizationId();
    await unique(
      () =>
        tx.purchaseInvoice.create({
          data: {
            id,
            organizationId,
            number,
            supplierId: supplier.id,
            branchId: input.branchId,
            kind: input.kind,
            letter: input.letter,
            documentNumber: input.documentNumber,
            status: 'posted',
            issuedOn: asDate(input.issuedOn),
            dueOn: asDate(dueOn),
            currency: input.currency,
            exchangeRate,
            netTotal: totals.net,
            taxTotal: totals.tax,
            otherTaxes: totals.otherTaxes,
            total: totals.total,
            orderId: input.orderId,
            returnId: input.returnId,
            obligationId: obligation.id,
            note: input.note,
            idempotencyKey: input.idempotencyKey ?? newId(),
            createdBy: ctx.memberId,
            lines: { create: lines },
          },
        }),
      () => 'documentNumber',
    ).catch((err: unknown) => {
      // Dos registros simultáneos del mismo comprobante: lo frena el índice único.
      throw isDuplicated(err) ? conflict('documentNumber', 'duplicated_document') : err;
    });
    // La nota de crédito de una devolución la deja resuelta.
    if (ret && ret.status === 'open') {
      await tx.purchaseReturn.update({
        where: { id: ret.id },
        data: {
          status: 'settled',
          settledAt: new Date(),
          settledBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
    }
    const context = {
      number,
      kind: input.kind,
      document: label,
      supplierId: supplier.id,
      currency: input.currency,
      total: totals.total,
      obligation: obligation.number,
    };
    await this.audit.record(tx, {
      category: 'operations',
      action: 'purchase_invoice.registered',
      entityType: 'purchase_invoice',
      entityId: id,
      branchId: input.branchId,
      context,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.purchaseInvoiceRegistered,
      entityType: 'purchase_invoice',
      entityId: id,
      payload: { ...context, dueOn },
    });
    return { id, number };
  }

  void(id: string, input: VoidInvoice): Promise<InvoiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM purchase_invoice WHERE id = ${id}::uuid FOR UPDATE`;
      const inv = await this.load(tx, id);
      assertWithin(ctx, 'purchasing.manage', inv);
      assertVersion(inv.version, input.version);
      if (inv.status !== 'posted') throw conflict('status', 'not_posted');
      await this.obligations.cancelFromSource(
        tx,
        'purchase_invoice',
        id,
        input.reason,
        ctx.memberId,
      );
      if (inv.kind === 'invoice') {
        for (const l of inv.lines) {
          if (!l.receiptLineId) continue;
          await tx.purchaseReceiptLine.update({
            where: { id: l.receiptLineId },
            data: { invoicedQuantity: { decrement: l.quantity } },
          });
        }
      }
      if (inv.returnId) {
        const others = await tx.purchaseInvoice.count({
          where: { returnId: inv.returnId, status: 'posted', NOT: { id } },
        });
        if (!others) {
          await tx.purchaseReturn.updateMany({
            where: { id: inv.returnId, status: 'settled' },
            data: { status: 'open', settledAt: null, settledBy: null, version: { increment: 1 } },
          });
        }
      }
      await tx.purchaseInvoice.update({
        where: { id },
        data: {
          status: 'voided',
          voidedAt: new Date(),
          voidedBy: ctx.memberId,
          voidReason: input.reason,
          version: { increment: 1 },
        },
      });
      const context = { number: inv.number, reason: input.reason };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'purchase_invoice.voided',
        entityType: 'purchase_invoice',
        entityId: id,
        branchId: inv.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.purchaseInvoiceVoided,
        entityType: 'purchase_invoice',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: InvoiceQuery): Promise<InvoicePage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      // La conciliación se calcula: el filtro se aplica sobre la página leída.
      const rows = await tx.purchaseInvoice.findMany({
        where: {
          AND: [
            scopeWhere(ctx, 'purchasing.view'),
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.kind ? { kind: query.kind } : {},
            query.status ? { status: query.status } : {},
            page.where ?? {},
          ],
        },
        include: { lines: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const [suppliers, branches, matches] = await Promise.all([
        supplierRefs(
          tx,
          result.items.map((r) => r.supplierId),
        ),
        branchRefs(
          tx,
          result.items.map((r) => r.branchId),
        ),
        this.matches(
          tx,
          result.items.flatMap((r) => r.lines),
        ),
      ]);
      const items: InvoiceRow[] = result.items.map((r) => ({
        id: r.id,
        number: r.number,
        kind: r.kind,
        letter: r.letter as InvoiceRow['letter'],
        documentNumber: r.documentNumber,
        status: r.status,
        supplier: supplierOf(suppliers, r.supplierId),
        branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
        issuedOn: day(r.issuedOn)!,
        dueOn: day(r.dueOn),
        currency: r.currency,
        reconciliation: reconciliationOf(r, matches),
        createdAt: r.createdAt.toISOString(),
        total: r.total.toFixed(),
      }));
      return {
        items: query.reconciliation
          ? items.filter((i) => i.reconciliation === query.reconciliation)
          : items,
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<InvoiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<InvoiceDto> {
    const inv = await this.load(tx, id);
    assertVisible(ctx, inv);
    const [suppliers, branches, members, matches, pres, order, ret, obligations, receiptLines] =
      await Promise.all([
        supplierRefs(tx, [inv.supplierId]),
        branchRefs(tx, [inv.branchId]),
        memberRefs(tx, [inv.createdBy, inv.voidedBy]),
        this.matches(tx, inv.lines),
        presentations(
          tx,
          inv.lines.map((l) => l.presentationId).filter((x): x is string => !!x),
        ),
        inv.orderId
          ? tx.purchaseOrder.findUnique({
              where: { id: inv.orderId },
              select: { id: true, number: true },
            })
          : null,
        inv.returnId
          ? tx.purchaseReturn.findUnique({
              where: { id: inv.returnId },
              select: { id: true, number: true },
            })
          : null,
        this.obligations.bySource(tx, 'purchase_invoice', [inv.id]),
        tx.purchaseReceiptLine.findMany({
          where: {
            id: { in: inv.lines.map((l) => l.receiptLineId).filter((x): x is string => !!x) },
          },
          include: { receipt: { select: { id: true, number: true } } },
        }),
      ]);
    const rlOf = new Map(receiptLines.map((r) => [r.id, r]));
    const totals = documentTotals(
      inv.lines.map((l) => ({
        quantity: l.quantity.toFixed(),
        unitPrice: l.unitPrice.toFixed(),
        discountPercent: l.discountPercent.toFixed(),
        ivaRate: l.ivaRate,
      })),
      inv.currency,
      inv.otherTaxes.toFixed(),
    );
    const ob = obligations.get(inv.id);
    return {
      id: inv.id,
      number: inv.number,
      kind: inv.kind,
      letter: inv.letter as InvoiceDto['letter'],
      documentNumber: inv.documentNumber,
      status: inv.status,
      supplier: supplierOf(suppliers, inv.supplierId),
      branch: branches.get(inv.branchId) ?? { id: inv.branchId, name: '—' },
      issuedOn: day(inv.issuedOn)!,
      dueOn: day(inv.dueOn),
      currency: inv.currency,
      exchangeRate: inv.exchangeRate?.toFixed() ?? null,
      totals: {
        net: inv.netTotal.toFixed(),
        tax: inv.taxTotal.toFixed(),
        otherTaxes: inv.otherTaxes.toFixed(),
        total: inv.total.toFixed(),
        byRate: totals.byRate,
      },
      order: order ?? null,
      return: ret ?? null,
      obligation: ob
        ? { id: ob.id, number: ob.number, status: ob.status, outstanding: ob.outstanding }
        : null,
      reconciliation: reconciliationOf(inv, matches),
      note: inv.note,
      lines: [...inv.lines]
        .sort((a, b) => a.position - b.position)
        .map((l): InvoiceLineDto => {
          const p = l.presentationId ? pres.get(l.presentationId) : undefined;
          const rl = l.receiptLineId ? rlOf.get(l.receiptLineId) : undefined;
          return {
            id: l.id,
            position: l.position,
            item: p ? toItem(p) : null,
            description: l.description,
            receiptLine: rl
              ? {
                  id: rl.id,
                  receipt: rl.receipt,
                  quantity: rl.quantity.toFixed(),
                  unitPrice: rl.unitPrice.toFixed(),
                  discountPercent: rl.discountPercent.toFixed(),
                  invoicedQuantity: rl.invoicedQuantity.toFixed(),
                }
              : null,
            quantity: l.quantity.toFixed(),
            unitPrice: l.unitPrice.toFixed(),
            discountPercent: l.discountPercent.toFixed(),
            ivaRate: l.ivaRate,
            net: l.lineNet.toFixed(),
            tax: l.lineTax.toFixed(),
            match: matches.get(l.id) ?? 'ok',
          };
        }),
      createdAt: inv.createdAt.toISOString(),
      createdBy: memberOf(members, inv.createdBy),
      voidedAt: inv.voidedAt?.toISOString() ?? null,
      voidedBy: memberOf(members, inv.voidedBy),
      voidReason: inv.voidReason,
      can: {
        void:
          inv.status === 'posted' &&
          within(ctx, 'purchasing.manage', inv) &&
          (!ob || new D(ob.outstanding).gte(inv.total)),
      },
      version: inv.version,
    };
  }

  /**
   * Conciliación por línea contra lo recibido: precio neto distinto, o más facturado que recibido
   * (entre todos los comprobantes). Un artículo sin recepción queda sin conciliar; una línea sin
   * artículo (flete, servicio) no se concilia.
   */
  private async matches(tx: Tx, lines: InvoiceRowDb['lines']): Promise<Map<string, InvoiceMatch>> {
    const ids = lines.map((l) => l.receiptLineId).filter((x): x is string => !!x);
    const rows = ids.length
      ? await tx.purchaseReceiptLine.findMany({ where: { id: { in: ids } } })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return new Map(
      lines.map((l) => {
        if (!l.receiptLineId) return [l.id, l.variantId ? 'unmatched' : 'ok'];
        const rl = byId.get(l.receiptLineId);
        if (!rl) return [l.id, 'unmatched'];
        if (
          !unitNet(l.unitPrice, l.discountPercent).eq(unitNet(rl.unitPrice, rl.discountPercent))
        ) {
          return [l.id, 'price_difference'];
        }
        if (rl.invoicedQuantity.gt(rl.quantity)) return [l.id, 'quantity_difference'];
        return [l.id, 'ok'];
      }),
    );
  }

  private async load(tx: Tx, id: string): Promise<InvoiceRowDb> {
    const inv = await tx.purchaseInvoice.findUnique({ where: { id }, include: { lines: true } });
    if (!inv) throw notFound();
    return inv;
  }
}

function reconciliationOf(inv: InvoiceRowDb, matches: Map<string, InvoiceMatch>): Reconciliation {
  if (inv.kind === 'credit_note') return inv.returnId ? 'matched' : 'unmatched';
  const states = inv.lines.map((l) => matches.get(l.id) ?? 'ok');
  if (states.some((s) => s === 'price_difference' || s === 'quantity_difference')) {
    return 'differences';
  }
  if (!inv.lines.some((l) => l.receiptLineId)) return 'unmatched';
  return states.some((s) => s === 'unmatched') ? 'differences' : 'matched';
}

const isDuplicated = (err: unknown) =>
  !!(err as { fieldErrors?: { code: string }[] }).fieldErrors?.some((f) => f.code === 'duplicated');
