import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreateSaleReturn,
  type SaleItem,
  type SaleReturnDto,
  type SaleReturnPage,
  type SaleReturnQuery,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, proportionalAmount, salePaymentStatus } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AccountService } from '../customers/account.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { StockEngine, type LineRequest } from '../inventory/stock-engine';
import {
  amount,
  assertCan,
  branchRefs,
  conflict,
  customerRefs,
  D,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  nameOf,
  nextNumber,
  notFound,
  refOf,
  scopeFilter,
  warehouseRefs,
  within,
  ZERO,
} from '../ops/ops-common';
import { PaymentsService } from '../payments/payments.service';
import { Outbox } from '../../core/outbox/outbox';
import { SalesService } from './sales.service';

type ReturnRow = Prisma.SaleReturnGetPayload<{ include: { lines: true } }>;

/**
 * Cambios y devoluciones (02 §5): operaciones relacionadas que no modifican la venta original
 * (sólo sus acumulados de devuelto). La mercadería vuelve al stock con el estado indicado; el
 * importe se reintegra con un medio de pago, se acredita en cuenta corriente o queda como crédito
 * para un cambio. Si la venta tenía comprobante electrónico, se emite la nota de crédito.
 */
@Injectable()
export class SaleReturnsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly sales: SalesService,
    private readonly engine: StockEngine,
    private readonly payments: PaymentsService,
    private readonly account: AccountService,
    private readonly fiscal: FiscalService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  async create(saleId: string, input: CreateSaleReturn): Promise<SaleReturnDto> {
    const ctx = this.access.current();
    const { id, fiscalId } = await this.tenantDb.run(
      async (tx) => {
        await lockIdempotency(tx, input.idempotencyKey);
        const repeated = await tx.saleReturn.findFirst({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (repeated) return { id: repeated.id, fiscalId: null };
        const sale = await this.sales.lockSale(tx, saleId);
        assertCan(ctx, 'sales.view', 'sales.return', this.sales.owned(sale));
        if (sale.status !== 'confirmed') throw conflict('status', 'not_confirmed');

        const byId = new Map(sale.lines.map((l) => [l.id, l]));
        const prior = await tx.saleReturnLine.groupBy({
          by: ['saleLineId'],
          where: { saleLineId: { in: sale.lines.map((l) => l.id) } },
          _sum: { amount: true },
        });
        const priorAmount = new Map(prior.map((p) => [p.saleLineId, new D(p._sum.amount ?? 0)]));
        const seen = new Set<string>();
        const lines = input.lines.map((r, i) => {
          const line = byId.get(r.lineId);
          if (!line) throw invalid(`lines.${i}.lineId`, 'not_found');
          if (seen.has(line.id)) throw invalid(`lines.${i}.lineId`, 'duplicated');
          seen.add(line.id);
          const returnable = line.deliveredQuantity.minus(line.returnedQuantity);
          if (new D(r.quantity).gt(returnable))
            throw invalid(`lines.${i}.quantity`, 'exceeds_returnable');
          const value = proportionalAmount(
            line.total.toFixed(),
            line.quantity.toFixed(),
            r.quantity,
            (priorAmount.get(line.id) ?? ZERO).toFixed(),
            line.returnedQuantity.toFixed(),
            sale.currency,
          );
          return { line, input: r, amount: new D(value) };
        });
        const total = lines.reduce((a, l) => a.plus(l.amount), ZERO);

        // Lo que se puede reintegrar: lo cobrado menos lo ya reintegrado.
        if (input.refundMode === 'payment') {
          this.access.assertBranch(ctx, 'payments.refund', sale.branchId);
          const refunds = input.refunds.reduce((a, p) => a.plus(p.amount), ZERO);
          if (!refunds.eq(total)) throw invalid('refunds', 'must_match_amount');
          if (refunds.gt(sale.paidAmount)) throw invalid('refunds', 'exceeds_paid');
        } else if (input.refunds.length) {
          throw invalid('refunds', 'not_expected');
        }
        if (input.refundMode === 'account' && !sale.customerId) {
          throw invalid('refundMode', 'customer_required');
        }

        const id = newId();
        const number = await nextNumber(tx, 'sale_return', 'DE');

        // Stock: vuelve lo que lleva stock, con el estado indicado y el lote con que salió.
        const stocked = lines.filter((l) => l.line.tracksStock);
        let operationId: string | null = null;
        if (stocked.length) {
          await lockStock(
            tx,
            stocked.map((l) => ({ warehouseId: sale.warehouseId, variantId: l.line.variantId })),
          );
          const lots = await this.deliveredLots(tx, sale.id);
          const requests: LineRequest[] = stocked.map((l) => ({
            line: l.line.position,
            presentationId: l.line.presentationId,
            quantity: l.input.quantity,
            direction: 'in',
            status: l.input.status,
            locationId: null,
            lotId: (l.line.item as SaleItem).tracksLots
              ? (lots.get(l.line.variantId) ?? null)
              : null,
            serials: l.input.serials,
          }));
          const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
          for (const l of stocked) {
            const r = await this.engine.resolve(tx, l.line.presentationId, l.line.position);
            resolved.set(l.line.position, {
              ...r,
              factor: l.line.factor,
              factorVersion: l.line.factorVersion,
            });
          }
          const drafts = await this.engine.buildDrafts(
            tx,
            { warehouseId: sale.warehouseId, allowNegative: false },
            requests,
            resolved,
          );
          operationId = await this.engine.record(
            tx,
            {
              kind: 'return_in',
              status: 'posted',
              warehouseId: sale.warehouseId,
              branchId: sale.branchId,
              note: `${sale.number} · ${number}`,
              sourceType: 'sale_return',
              sourceId: id,
            },
            drafts,
            ctx.memberId,
          );
        }

        await tx.saleReturn.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            number,
            saleId: sale.id,
            branchId: sale.branchId,
            warehouseId: sale.warehouseId,
            customerId: sale.customerId,
            reason: input.reason,
            note: input.note,
            currency: sale.currency,
            amount: total,
            refundMode: input.refundMode,
            operationId,
            idempotencyKey: input.idempotencyKey,
            createdBy: ctx.memberId,
            lines: {
              create: lines.map((l) => ({
                id: newId(),
                saleLineId: l.line.id,
                quantity: l.input.quantity,
                status: l.line.tracksStock ? l.input.status : null,
                amount: l.amount,
                serials: l.input.serials,
              })),
            },
          },
        });
        for (const l of lines) {
          await tx.saleLine.update({
            where: { id: l.line.id },
            data: { returnedQuantity: { increment: l.input.quantity } },
          });
        }

        // Reintegro.
        let paidDelta = ZERO;
        if (input.refundMode === 'payment') {
          const rows = await this.payments.record(tx, ctx, {
            direction: 'refund',
            payments: input.refunds,
            currency: sale.currency,
            sourceType: 'sale_return',
            sourceId: id,
            customerId: sale.customerId,
            branchId: sale.branchId,
            registerId: input.registerId,
            cashKind: 'refund',
          });
          paidDelta = rows.reduce((a, p) => a.plus(p.amount), ZERO).negated();
        } else if (input.refundMode === 'account') {
          await this.account.post(
            tx,
            {
              customerId: sale.customerId!,
              kind: 'credit',
              side: 'credit',
              currency: sale.currency,
              amount: total,
              description: `Devolución ${number} (${sale.number})`,
              sourceType: 'sale_return',
              sourceId: id,
              branchId: sale.branchId,
            },
            ctx.memberId,
          );
        }
        const returned = sale.returnedAmount.plus(total);
        const paid = sale.paidAmount.plus(paidDelta);
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            returnedAmount: returned,
            paidAmount: paid,
            paymentStatus: salePaymentStatus(
              sale.total.toFixed(),
              paid.toFixed(),
              sale.creditAmount.toFixed(),
              returned.toFixed(),
            ),
            version: { increment: 1 },
          },
        });

        // Nota de crédito si la venta tenía comprobante.
        let fiscalId: string | null = null;
        const invoice = await tx.fiscalDocument.findFirst({
          where: { sourceType: 'sale', sourceId: sale.id, status: { not: 'rejected' } },
        });
        if (invoice) {
          const receiver = invoice.receiver as {
            docType: number;
            docNumber: string;
            name: string | null;
            taxCondition: Prisma.JsonValue;
          };
          const doc = await this.fiscal.request(tx, {
            sourceType: 'sale_return',
            sourceId: id,
            branchId: sale.branchId,
            kind: 'credit_note',
            receiver: {
              docType: DOC_NAME[receiver.docType] ?? null,
              docNumber: receiver.docType === 99 ? null : receiver.docNumber,
              name: receiver.name,
              taxCondition: (receiver.taxCondition as never) ?? null,
            },
            currency: sale.currency,
            lines: lines.map((l) => {
              const net = l.line.net
                .times(l.input.quantity)
                .div(l.line.quantity)
                .toDecimalPlaces(2);
              return {
                ivaRate: l.line.ivaRate,
                net: net.toFixed(2),
                tax: l.amount.minus(net).toFixed(2),
              };
            }),
            associatedId: invoice.id,
          });
          fiscalId = doc.id;
        }

        const context = {
          number,
          saleId: sale.id,
          saleNumber: sale.number,
          amount: amount(total, sale.currency),
          refundMode: input.refundMode,
          reason: input.reason,
          lines: lines.map((l) => ({
            variantId: l.line.variantId,
            quantity: l.input.quantity,
            status: l.input.status,
          })),
        };
        await this.audit.record(tx, {
          category: 'operations',
          action: 'sale.returned',
          entityType: 'sale_return',
          entityId: id,
          branchId: sale.branchId,
          context,
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.saleReturned,
          entityType: 'sale_return',
          entityId: id,
          payload: context,
        });
        return { id, fiscalId };
      },
      { timeoutMs: 30_000 },
    );
    if (fiscalId) await this.fiscal.tryAuthorize(fiscalId);
    return this.detail(id);
  }

  /** Lote con que salió cada variante en las entregas de la venta. */
  private async deliveredLots(tx: Tx, saleId: string): Promise<Map<string, string>> {
    const deliveries = await tx.saleDelivery.findMany({
      where: { saleId, operationId: { not: null } },
      select: { operationId: true },
    });
    const movements = deliveries.length
      ? await tx.stockMovement.findMany({
          where: {
            operationId: { in: deliveries.map((d) => d.operationId!) },
            lotId: { not: null },
          },
          orderBy: { createdAt: 'asc' },
          select: { variantId: true, lotId: true },
        })
      : [];
    const out = new Map<string, string>();
    for (const m of movements) if (!out.has(m.variantId)) out.set(m.variantId, m.lotId!);
    return out;
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: SaleReturnQuery): Promise<SaleReturnPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.saleReturn.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'sales.view'),
            query.saleId ? { saleId: query.saleId } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.customerId ? { customerId: query.customerId } : {},
            query.openExchange === 'true' ? { refundMode: 'exchange', exchangeSaleId: null } : {},
            query.q ? { number: { contains: query.q, mode: 'insensitive' } } : {},
            page.where ?? {},
          ],
        },
        include: { lines: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const dtos = await this.dtos(tx, result.items);
      return {
        items: dtos.map((d) => ({
          id: d.id,
          number: d.number,
          sale: d.sale,
          branch: d.branch,
          customer: d.customer,
          reason: d.reason,
          currency: d.currency,
          amount: d.amount,
          refundMode: d.refundMode,
          exchangeSale: d.exchangeSale,
          createdAt: d.createdAt,
          createdBy: d.createdBy,
        })),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<SaleReturnDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const r = await tx.saleReturn.findUnique({ where: { id }, include: { lines: true } });
      if (!r || !this.visible(ctx, r)) throw notFound();
      return (await this.dtos(tx, [r]))[0]!;
    });
  }

  private visible(ctx: AccessContext, r: ReturnRow) {
    return within(ctx, 'sales.view', { branchId: r.branchId, ownerId: r.createdBy });
  }

  private async dtos(tx: Tx, rows: ReturnRow[]): Promise<SaleReturnDto[]> {
    const saleIds = [...rows.map((r) => r.saleId), ...rows.map((r) => r.exchangeSaleId)].filter(
      (x): x is string => !!x,
    );
    const [branches, warehouses, customers, members, sales, ops, saleLines, payments, fiscal] =
      await Promise.all([
        branchRefs(
          tx,
          rows.map((r) => r.branchId),
        ),
        warehouseRefs(
          tx,
          rows.map((r) => r.warehouseId),
        ),
        customerRefs(
          tx,
          rows.map((r) => r.customerId),
        ),
        memberRefs(
          tx,
          rows.map((r) => r.createdBy),
        ),
        tx.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true, number: true } }),
        tx.stockOperation.findMany({
          where: { id: { in: rows.map((r) => r.operationId).filter((x): x is string => !!x) } },
          select: { id: true, number: true },
        }),
        tx.saleLine.findMany({
          where: { id: { in: rows.flatMap((r) => r.lines.map((l) => l.saleLineId)) } },
          select: { id: true, item: true },
        }),
        tx.paymentTransaction.findMany({
          where: { sourceType: 'sale_return', sourceId: { in: rows.map((r) => r.id) } },
          orderBy: { createdAt: 'asc' },
        }),
        this.fiscal.refsFor(
          tx,
          'sale_return',
          rows.map((r) => r.id),
        ),
      ]);
    const saleNumber = new Map(sales.map((s) => [s.id, s.number ?? '—']));
    const opNumber = new Map(ops.map((o) => [o.id, o.number]));
    const itemOf = new Map(saleLines.map((l) => [l.id, l.item as SaleItem]));
    return rows.map((r) => {
      const c = r.customerId ? customers.get(r.customerId) : null;
      const f = fiscal.get(r.id);
      return {
        id: r.id,
        number: r.number,
        sale: { id: r.saleId, number: saleNumber.get(r.saleId) ?? '—' },
        branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
        warehouse: refOf(warehouses.get(r.warehouseId), r.warehouseId),
        customer: c ? { id: c.id, name: nameOf(c) } : null,
        reason: r.reason as SaleReturnDto['reason'],
        note: r.note,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        refundMode: r.refundMode,
        operation: r.operationId
          ? { id: r.operationId, number: opNumber.get(r.operationId) ?? '—' }
          : null,
        exchangeSale: r.exchangeSaleId
          ? { id: r.exchangeSaleId, number: saleNumber.get(r.exchangeSaleId) ?? '—' }
          : null,
        lines: r.lines.map((l) => ({
          saleLineId: l.saleLineId,
          item: itemOf.get(l.saleLineId)!,
          quantity: l.quantity.toFixed(),
          status: l.status,
          amount: amount(l.amount, r.currency),
          serials: l.serials,
        })),
        payments: payments
          .filter((p) => p.sourceId === r.id)
          .map((p) => ({
            id: p.id,
            number: p.number,
            direction: p.direction,
            method: p.method,
            status: p.status,
            amount: amount(p.amount, p.currency),
            change: null,
            reference: p.reference,
            createdAt: p.createdAt.toISOString(),
          })),
        fiscal: f ? this.fiscal.ref(f) : null,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
      };
    });
  }
}

/** Código de documento de ARCA → tipo de documento del cliente. */
const DOC_NAME: Record<number, string> = { 80: 'cuit', 86: 'cuil', 96: 'dni', 94: 'passport' };
