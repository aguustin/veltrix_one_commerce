import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type CancelSale,
  type Checkout,
  type DeliverSale,
  type PaymentInput,
  type Quote,
  type QuoteSale,
  type SaleDto,
  type SalePage,
  type SalePayment,
  type SaleQuery,
  type SalesSettingsDto,
  type SaveSale,
  type UpdateSale,
  type UpdateSalesSettings,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, salePaymentStatus } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AccountService } from '../customers/account.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { StockEngine, type LineRequest } from '../inventory/stock-engine';
import {
  addDays,
  amount,
  assertCan,
  assertSeen,
  assertVersion,
  branchRefs,
  conflict,
  customerRefs,
  D,
  day,
  invalid,
  lockIdempotency,
  lockStock,
  memberOf,
  memberRefs,
  nameOf,
  nextNumber,
  notFound,
  scopeFilter,
  today,
  warehouseRefs,
  refOf,
  within,
  ZERO,
} from '../ops/ops-common';
import { PaymentsService, type PaymentRow } from '../payments/payments.service';
import { SalePricing, toBase, type Priced } from './sale-pricing';

export type SaleRow = Prisma.SaleGetPayload<{ include: { lines: true } }>;
type LineRow = SaleRow['lines'][number];

const SALE_SOURCE = 'sale';

/**
 * Ventas, pedidos y POS (02 §5). Un pedido o un carrito suspendido es una venta en borrador; al
 * confirmarse toma número (VT-) y conserva la foto de precios, descuentos y cliente. Estados
 * independientes: comercial (borrador/confirmada/anulada), de cobro y de entrega.
 *
 * - Pedido: no descuenta stock; lo reserva (configurable) hasta su vigencia.
 * - Venta con entrega inmediata: descuenta stock al confirmarse.
 * - Retiro o envío: reserva y descuenta en cada entrega (parciales permitidas).
 * - Saldo pendiente: sólo a cuenta corriente con crédito autorizado, o contra entrega.
 */
@Injectable()
export class SalesService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly pricing: SalePricing,
    private readonly engine: StockEngine,
    private readonly payments: PaymentsService,
    private readonly account: AccountService,
    private readonly fiscal: FiscalService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  onModuleInit(): void {
    // Una transferencia informada cuenta como cobrada recién al verificarse.
    this.payments.onSettlement(SALE_SOURCE, async (tx, p, outcome, reversed) => {
      await tx.$executeRaw`SELECT id FROM sale WHERE id = ${p.sourceId}::uuid FOR UPDATE`;
      const sale = await tx.sale.findUnique({ where: { id: p.sourceId } });
      if (!sale) return;
      // Reembolso o contracargo perdido: lo cobrado baja y la venta vuelve a tener saldo.
      const pending =
        outcome === 'reversed'
          ? sale.pendingAmount
          : Prisma.Decimal.max(sale.pendingAmount.minus(p.amount), ZERO);
      const paid =
        outcome === 'confirmed'
          ? sale.paidAmount.plus(p.amount)
          : outcome === 'reversed'
            ? Prisma.Decimal.max(sale.paidAmount.minus(reversed ?? ZERO), ZERO)
            : sale.paidAmount;
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          pendingAmount: pending,
          paidAmount: paid,
          paymentStatus: salePaymentStatus(
            sale.total.toFixed(),
            paid.toFixed(),
            sale.creditAmount.toFixed(),
            sale.returnedAmount.toFixed(),
          ),
          version: { increment: 1 },
        },
      });
    });
  }

  // ── Cotización ───────────────────────────────────────────────
  quote(input: QuoteSale): Promise<Quote> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => (await this.pricing.price(tx, ctx, input)).quote);
  }

  // ── Borradores: pedidos y carritos suspendidos ───────────────
  /**
   * `external`: borrador preparado por otro producto Veltrix (P06, 03 §9). No reserva stock ni
   * exige los permisos de excepción de precio o descuento: los exige la confirmación, que siempre
   * hace una persona. `onCreated` corre en la misma transacción (vínculo externo, avisos).
   */
  save(
    input: SaveSale,
    external?: {
      origin: string;
      onCreated: (tx: Tx, saleId: string, branchId: string) => Promise<void>;
    },
  ): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.sale.findFirst({ where: { idempotencyKey: input.idempotencyKey } });
      if (repeated) return this.detailOf(tx, ctx, repeated.id);
      if (!input.lines.length) throw invalid('lines', 'required');
      const priced = await this.pricing.price(tx, ctx, input);
      if (!external) this.pricing.assertPermissions(ctx, priced, input.globalDiscountPercent);
      const id = newId();
      const order = input.kind === 'order';
      const orderNumber = order ? await nextNumber(tx, 'sale_order', 'PE') : null;
      await tx.sale.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          orderNumber,
          status: 'draft',
          held: !order,
          heldLabel: order ? null : input.heldLabel,
          channel: input.channel,
          branchId: priced.branchId,
          warehouseId: priced.warehouse.id,
          customerId: priced.customer?.id ?? null,
          currency: priced.currency,
          globalDiscountPercent: input.globalDiscountPercent,
          ...this.totalsData(priced),
          deliveryMode: input.deliveryMode,
          deliveryAddress: input.deliveryAddress,
          deliveryOn: input.deliveryOn ? new Date(`${input.deliveryOn}T00:00:00Z`) : null,
          note: input.note,
          idempotencyKey: input.idempotencyKey,
          origin: external?.origin ?? null,
          createdBy: ctx.memberId,
          lines: { create: this.linesData(priced) },
        },
      });
      if (order && !external) await this.reserveDraft(tx, ctx, id);
      await this.event(tx, 'sale.draft_saved', DomainEventType.saleDraftSaved, {
        id,
        branchId: priced.branchId,
        context: {
          kind: input.kind,
          orderNumber,
          total: priced.quote.totals.total,
          ...(external ? { origin: external.origin } : {}),
        },
      });
      if (external) await external.onCreated(tx, id, priced.branchId);
      return this.detailOf(tx, ctx, id);
    });
  }

  update(id: string, input: UpdateSale): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const sale = await this.lockSale(tx, id);
      assertCan(ctx, 'sales.view', 'sales.create', this.owned(sale));
      assertVersion(sale.version, input.version);
      if (sale.status !== 'draft') throw conflict('status', 'not_editable');
      await this.releaseReservations(tx, sale, 'released');
      const merged = {
        warehouseId: input.warehouseId ?? sale.warehouseId,
        channel: input.channel ?? (sale.channel as Checkout['channel']),
        customerId: input.customerId !== undefined ? input.customerId : sale.customerId,
        currency: input.currency !== undefined ? input.currency : sale.currency,
        globalDiscountPercent: input.globalDiscountPercent ?? sale.globalDiscountPercent.toFixed(),
        lines: input.lines ?? this.inputLines(sale),
      };
      const priced = await this.pricing.price(tx, ctx, merged);
      this.pricing.assertPermissions(ctx, priced, merged.globalDiscountPercent);
      await tx.saleLine.deleteMany({ where: { saleId: id } });
      await tx.saleLine.createMany({
        data: this.linesData(priced).map((l) => ({
          ...l,
          organizationId: currentOrganizationId(),
          saleId: id,
        })),
      });
      await tx.sale.update({
        where: { id },
        data: {
          warehouseId: priced.warehouse.id,
          branchId: priced.branchId,
          channel: merged.channel,
          customerId: priced.customer?.id ?? null,
          currency: priced.currency,
          globalDiscountPercent: merged.globalDiscountPercent,
          ...this.totalsData(priced),
          ...(input.deliveryMode ? { deliveryMode: input.deliveryMode } : {}),
          ...(input.deliveryAddress !== undefined
            ? { deliveryAddress: input.deliveryAddress }
            : {}),
          ...(input.deliveryOn !== undefined
            ? { deliveryOn: input.deliveryOn ? new Date(`${input.deliveryOn}T00:00:00Z`) : null }
            : {}),
          ...(input.heldLabel !== undefined ? { heldLabel: input.heldLabel } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          reserved: false,
          version: { increment: 1 },
        },
      });
      if (sale.orderNumber) await this.reserveDraft(tx, ctx, id);
      await this.event(tx, 'sale.draft_saved', DomainEventType.saleDraftSaved, {
        id,
        branchId: priced.branchId,
        context: { orderNumber: sale.orderNumber, total: priced.quote.totals.total, updated: true },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Pedidos: reservan lo que llevan stock, si la configuración lo indica y hay disponible. */
  private async reserveDraft(tx: Tx, ctx: AccessContext, id: string) {
    const settings = await tx.salesSettings.findFirst();
    if (settings && !settings.reserveOrders) return;
    const days = settings ? settings.orderValidityDays : 7;
    const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null;
    const sale = await this.load(tx, id);
    await this.reserveLines(tx, ctx, sale, sale.lines, expiresAt, true);
  }

  /**
   * Reserva las líneas indicadas (lo pendiente de entregar). `soft`: si no alcanza el disponible,
   * esa línea queda sin reservar (pedido); si no, falla (venta confirmada para retiro o envío).
   */
  private async reserveLines(
    tx: Tx,
    ctx: AccessContext,
    sale: SaleRow,
    lines: LineRow[],
    expiresAt: Date | null,
    soft: boolean,
  ) {
    const stocked = lines.filter((l) => l.tracksStock);
    if (!stocked.length) return;
    await lockStock(
      tx,
      stocked.map((l) => ({ warehouseId: sale.warehouseId, variantId: l.variantId })),
    );
    let any = false;
    for (const l of stocked) {
      const pending = l.quantity.minus(l.deliveredQuantity);
      if (pending.lte(0)) continue;
      const base = toBase(pending, l.factor);
      const available = await this.engine.available(tx, sale.warehouseId, l.variantId);
      if (available.lt(base)) {
        if (soft) continue;
        throw conflict(`lines.${l.position}.quantity`, 'insufficient_available');
      }
      const reservationId = newId();
      await tx.stockReservation.create({
        data: {
          id: reservationId,
          organizationId: currentOrganizationId(),
          branchId: sale.branchId,
          warehouseId: sale.warehouseId,
          variantId: l.variantId,
          quantity: base,
          status: 'active',
          expiresAt,
          sourceType: SALE_SOURCE,
          sourceId: sale.id,
          presentationId: l.presentationId,
          presentationQuantity: pending,
          factor: l.factor,
          factorVersion: l.factorVersion,
          createdBy: ctx.memberId,
        },
      });
      await tx.saleLine.update({ where: { id: l.id }, data: { reservationId } });
      any = true;
    }
    if (any) await tx.sale.update({ where: { id: sale.id }, data: { reserved: true } });
    await this.engine.refreshLowStock(
      tx,
      stocked.map((l) => ({ warehouseId: sale.warehouseId, variantId: l.variantId })),
    );
  }

  private async releaseReservations(tx: Tx, sale: SaleRow, to: 'released' | 'consumed') {
    const ids = sale.lines.map((l) => l.reservationId).filter((x): x is string => !!x);
    if (!ids.length) return;
    await tx.stockReservation.updateMany({
      where: { id: { in: ids }, status: 'active' },
      data: { status: to, closedAt: new Date(), version: { increment: 1 } },
    });
    await tx.saleLine.updateMany({ where: { saleId: sale.id }, data: { reservationId: null } });
  }

  // ── Confirmación ─────────────────────────────────────────────
  async checkout(input: Checkout): Promise<SaleDto> {
    const ctx = this.access.current();
    const { id, fiscalId } = await this.tenantDb.run(
      async (tx) => {
        await lockIdempotency(tx, input.idempotencyKey);
        const repeated = await tx.sale.findFirst({
          where: { idempotencyKey: input.idempotencyKey, status: 'confirmed' },
        });
        if (repeated) return { id: repeated.id, fiscalId: null };

        let draft: SaleRow | null = null;
        if (input.saleId) {
          draft = await this.lockSale(tx, input.saleId);
          assertCan(ctx, 'sales.view', 'sales.create', this.owned(draft));
          if (input.version !== null) assertVersion(draft.version, input.version);
          if (draft.status !== 'draft') throw conflict('status', 'not_editable');
          // Lo reservado del pedido se libera: la venta reserva o descuenta lo suyo.
          await this.releaseReservations(
            tx,
            draft,
            input.deliveryMode === 'immediate' ? 'consumed' : 'released',
          );
        }
        const toAccount = new D(input.toAccount);
        const priced = await this.pricing.price(tx, ctx, input, toAccount);
        this.pricing.assertSellable(priced);
        const exceptions = this.pricing.assertPermissions(ctx, priced, input.globalDiscountPercent);
        const total = new D(priced.quote.totals.total);
        if (!total.eq(input.expectedTotal)) throw conflict('expectedTotal', 'price_changed');

        // Cobertura: pagos + cuenta corriente + crédito de un cambio.
        const exchange = input.exchangeReturnId
          ? await this.exchangeCredit(tx, ctx, input.exchangeReturnId, priced)
          : null;
        const applied = exchange ? Prisma.Decimal.min(exchange.amount, total) : ZERO;
        const paying = input.payments.reduce((a, p) => a.plus(p.amount), ZERO);
        const covered = paying.plus(toAccount).plus(applied);
        if (covered.gt(total)) throw invalid('payments', 'overpaid');
        if (covered.lt(total) && input.deliveryMode === 'immediate') {
          throw invalid('payments', 'insufficient_payment');
        }
        if (toAccount.gt(0))
          exceptions.push(...(await this.assertCredit(tx, ctx, priced, toAccount)));
        if (exchange && exchange.amount.gt(total) && !priced.customer) {
          throw invalid('exchangeReturnId', 'exchange_remainder');
        }

        const id = draft?.id ?? newId();
        const number = await nextNumber(tx, 'sale', 'VT');
        const customerSnapshot = priced.customer
          ? {
              id: priced.customer.id,
              name: nameOf(priced.customer),
              docType: priced.customer.docType,
              docNumber: priced.customer.docNumber,
              taxCondition: priced.customer.taxCondition,
              address: priced.customer.address,
            }
          : Prisma.JsonNull;
        const header = {
          number,
          status: 'confirmed' as const,
          held: false,
          heldLabel: null,
          channel: input.channel,
          branchId: priced.branchId,
          warehouseId: priced.warehouse.id,
          customerId: priced.customer?.id ?? null,
          customerSnapshot,
          currency: priced.currency,
          globalDiscountPercent: input.globalDiscountPercent,
          ...this.totalsData(priced),
          deliveryMode: input.deliveryMode,
          deliveryAddress: input.deliveryAddress,
          deliveryOn: input.deliveryOn ? new Date(`${input.deliveryOn}T00:00:00Z`) : null,
          note: input.note ?? draft?.note ?? null,
          exchangeOfReturnId: exchange?.id ?? null,
          confirmedAt: new Date(),
          confirmedBy: ctx.memberId,
        };
        if (draft) {
          await tx.saleLine.deleteMany({ where: { saleId: id } });
          await tx.saleLine.createMany({
            data: this.linesData(priced).map((l) => ({
              ...l,
              organizationId: currentOrganizationId(),
              saleId: id,
            })),
          });
          await tx.sale.update({
            where: { id },
            data: { ...header, idempotencyKey: input.idempotencyKey, version: { increment: 1 } },
          });
        } else {
          await tx.sale.create({
            data: {
              id,
              organizationId: currentOrganizationId(),
              ...header,
              idempotencyKey: input.idempotencyKey,
              createdBy: ctx.memberId,
              lines: { create: this.linesData(priced) },
            },
          });
        }
        const sale = await this.load(tx, id);

        // Stock: entrega inmediata descuenta; retiro o envío reserva hasta entregar.
        if (input.deliveryMode === 'immediate') {
          await this.deliverLines(
            tx,
            ctx,
            sale,
            sale.lines.map((l) => ({
              line: l,
              quantity: l.quantity,
              lotId: l.lotId,
              serials: l.serials,
            })),
            null,
            null,
          );
        } else {
          await this.reserveLines(tx, ctx, sale, sale.lines, null, false);
        }

        // Cobros, cuenta corriente y cambio.
        const rows = await this.collect(tx, ctx, sale, input.payments, input.registerId);
        if (toAccount.gt(0)) await this.chargeAccount(tx, ctx, sale, toAccount);
        if (exchange) {
          await tx.saleReturn.update({ where: { id: exchange.id }, data: { exchangeSaleId: id } });
          if (exchange.amount.gt(total)) {
            await this.account.post(
              tx,
              {
                customerId: priced.customer!.id,
                kind: 'credit',
                side: 'credit',
                currency: sale.currency,
                amount: exchange.amount.minus(total),
                description: `Saldo del cambio ${exchange.number}`,
                sourceType: 'sale_return',
                sourceId: exchange.id,
                branchId: sale.branchId,
              },
              ctx.memberId,
            );
          }
        }
        await this.applyAmounts(tx, id, {
          paid: this.confirmed(rows).plus(applied),
          pending: this.pendingOf(rows),
          credit: toAccount,
        });

        // Comprobante electrónico: queda pendiente y se autoriza después de confirmar.
        let fiscalId: string | null = null;
        if (input.invoice) {
          const doc = await this.fiscal.request(tx, {
            sourceType: 'sale',
            sourceId: id,
            branchId: sale.branchId,
            kind: 'invoice',
            receiver: {
              docType: priced.customer?.docType ?? null,
              docNumber: priced.customer?.docNumber ?? null,
              name: priced.customer ? nameOf(priced.customer) : null,
              taxCondition: priced.customer?.taxCondition ?? null,
            },
            currency: sale.currency,
            lines: sale.lines.map((l) => ({
              ivaRate: l.ivaRate,
              net: l.net.toFixed(),
              tax: l.tax.toFixed(),
            })),
          });
          fiscalId = doc.id;
        }

        for (const exception of exceptions) {
          await this.audit.record(tx, {
            category: 'operations',
            action: 'sale.exception_used',
            entityType: 'sale',
            entityId: id,
            branchId: sale.branchId,
            context: { number, permission: exception },
          });
        }
        await this.event(tx, 'sale.confirmed', DomainEventType.saleConfirmed, {
          id,
          branchId: sale.branchId,
          context: {
            number,
            channel: sale.channel,
            customerId: sale.customerId,
            currency: sale.currency,
            total: amount(sale.total, sale.currency),
            deliveryMode: sale.deliveryMode,
            payments: rows.map((p) => ({
              method: p.method,
              amount: p.amount.toFixed(),
              status: p.status,
            })),
            toAccount: toAccount.toFixed(),
            lines: sale.lines.map((l) => ({
              variantId: l.variantId,
              presentationId: l.presentationId,
              quantity: l.quantity.toFixed(),
              total: l.total.toFixed(),
            })),
          },
        });
        return { id, fiscalId };
      },
      { timeoutMs: 30_000 },
    );
    if (fiscalId) await this.fiscal.tryAuthorize(fiscalId);
    return this.detail(id);
  }

  /** Crédito de una devolución con modalidad cambio, todavía sin usar. */
  private async exchangeCredit(tx: Tx, ctx: AccessContext, returnId: string, priced: Priced) {
    await tx.$executeRaw`SELECT id FROM sale_return WHERE id = ${returnId}::uuid FOR UPDATE`;
    const r = await tx.saleReturn.findUnique({ where: { id: returnId } });
    if (!r) throw invalid('exchangeReturnId', 'not_found');
    if (!within(ctx, 'sales.view', { branchId: r.branchId, ownerId: r.createdBy })) {
      throw invalid('exchangeReturnId', 'not_found');
    }
    if (r.refundMode !== 'exchange' || r.exchangeSaleId) {
      throw conflict('exchangeReturnId', 'exchange_used');
    }
    if (r.currency !== priced.currency) throw invalid('exchangeReturnId', 'currency');
    return { id: r.id, number: r.number, amount: r.amount };
  }

  /**
   * Venta a cuenta corriente: cliente con crédito habilitado, sin deuda vencida (si bloquea) y
   * dentro del límite. Si no, sólo con la excepción `customers.credit.exception` (auditada).
   */
  private async assertCredit(
    tx: Tx,
    ctx: AccessContext,
    priced: Priced,
    toAccount: Prisma.Decimal,
  ): Promise<string[]> {
    if (!priced.customer) throw invalid('toAccount', 'customer_required');
    const info = priced.quote.customer!.credit;
    if (!info.blocked) return [];
    if (!this.access.has(ctx, 'customers.credit.exception')) {
      throw conflict('toAccount', `credit_${info.blocked}`);
    }
    void toAccount;
    return [`customers.credit.exception:${info.blocked}`];
  }

  private async chargeAccount(tx: Tx, ctx: AccessContext, sale: SaleRow, value: Prisma.Decimal) {
    const customer = await tx.customer.findUniqueOrThrow({ where: { id: sale.customerId! } });
    await this.account.post(
      tx,
      {
        customerId: customer.id,
        kind: 'charge',
        side: 'debit',
        currency: sale.currency,
        amount: value,
        description: `Venta ${sale.number}`,
        dueOn: addDays(today(), customer.creditTermDays),
        sourceType: SALE_SOURCE,
        sourceId: sale.id,
        branchId: sale.branchId,
      },
      ctx.memberId,
    );
  }

  private collect(
    tx: Tx,
    ctx: AccessContext,
    sale: SaleRow,
    payments: PaymentInput[],
    registerId: string | null,
  ): Promise<PaymentRow[]> {
    if (!payments.length) return Promise.resolve([]);
    return this.payments.record(tx, ctx, {
      direction: 'inbound',
      payments,
      currency: sale.currency,
      sourceType: SALE_SOURCE,
      sourceId: sale.id,
      customerId: sale.customerId,
      branchId: sale.branchId,
      registerId,
      cashKind: 'sale',
    });
  }

  private confirmed = (rows: PaymentRow[]) =>
    rows.filter((p) => p.status === 'confirmed').reduce((a, p) => a.plus(p.amount), ZERO);
  private pendingOf = (rows: PaymentRow[]) =>
    rows.filter((p) => p.status === 'pending').reduce((a, p) => a.plus(p.amount), ZERO);

  /** Suma a lo cobrado, lo pendiente de verificar y lo enviado a cuenta, y recalcula el estado. */
  private async applyAmounts(
    tx: Tx,
    id: string,
    delta: { paid?: Prisma.Decimal; pending?: Prisma.Decimal; credit?: Prisma.Decimal },
  ) {
    const s = await tx.sale.findUniqueOrThrow({ where: { id } });
    const paid = s.paidAmount.plus(delta.paid ?? 0);
    const pending = s.pendingAmount.plus(delta.pending ?? 0);
    const credit = s.creditAmount.plus(delta.credit ?? 0);
    await tx.sale.update({
      where: { id },
      data: {
        paidAmount: paid,
        pendingAmount: pending,
        creditAmount: credit,
        paymentStatus: salePaymentStatus(
          s.total.toFixed(),
          paid.toFixed(),
          credit.toFixed(),
          s.returnedAmount.toFixed(),
        ),
      },
    });
  }

  // ── Cobro posterior ──────────────────────────────────────────
  pay(id: string, input: SalePayment): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const sale = await this.lockSale(tx, id);
      assertCan(ctx, 'sales.view', 'sales.create', this.owned(sale));
      if (sale.status !== 'confirmed') throw conflict('status', 'not_confirmed');
      const repeated = await tx.auditLog.findFirst({
        where: {
          action: 'sale.paid',
          entityId: id,
          context: { path: ['idempotencyKey'], equals: input.idempotencyKey },
        },
      });
      if (repeated) return this.detailOf(tx, ctx, id);
      const due = this.balanceDue(sale);
      const toAccount = new D(input.toAccount);
      const paying = input.payments.reduce((a, p) => a.plus(p.amount), ZERO);
      if (paying.plus(toAccount).lte(0)) throw invalid('payments', 'required');
      if (paying.plus(toAccount).gt(due)) throw invalid('payments', 'overpaid');
      const exceptions: string[] = [];
      if (toAccount.gt(0)) {
        if (!sale.customerId) throw invalid('toAccount', 'customer_required');
        const customer = await tx.customer.findUniqueOrThrow({ where: { id: sale.customerId } });
        const info = await this.account.creditInfo(tx, customer, toAccount);
        if (info.blocked) {
          if (!this.access.has(ctx, 'customers.credit.exception'))
            throw conflict('toAccount', `credit_${info.blocked}`);
          exceptions.push(`customers.credit.exception:${info.blocked}`);
        }
      }
      const rows = await this.collect(tx, ctx, sale, input.payments, input.registerId);
      if (toAccount.gt(0)) await this.chargeAccount(tx, ctx, sale, toAccount);
      await this.applyAmounts(tx, id, {
        paid: this.confirmed(rows),
        pending: this.pendingOf(rows),
        credit: toAccount,
      });
      await tx.sale.update({ where: { id }, data: { version: { increment: 1 } } });
      for (const exception of exceptions) {
        await this.audit.record(tx, {
          category: 'operations',
          action: 'sale.exception_used',
          entityType: 'sale',
          entityId: id,
          branchId: sale.branchId,
          context: { number: sale.number, permission: exception },
        });
      }
      await this.event(tx, 'sale.paid', DomainEventType.salePaid, {
        id,
        branchId: sale.branchId,
        context: {
          idempotencyKey: input.idempotencyKey,
          number: sale.number,
          amount: amount(paying, sale.currency),
          toAccount: toAccount.toFixed(),
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  /** Lo que falta cobrar: total − devuelto − cobrado − pendiente de verificar − a cuenta. */
  balanceDue(s: Prisma.SaleGetPayload<object>): Prisma.Decimal {
    return Prisma.Decimal.max(
      s.total
        .minus(s.returnedAmount)
        .minus(s.paidAmount)
        .minus(s.pendingAmount)
        .minus(s.creditAmount),
      ZERO,
    );
  }

  // ── Entregas ─────────────────────────────────────────────────
  deliver(id: string, input: DeliverSale): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const repeated = await tx.saleDelivery.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (repeated) return this.detailOf(tx, ctx, repeated.saleId);
      const sale = await this.lockSale(tx, id);
      assertCan(ctx, 'sales.view', 'sales.create', this.owned(sale));
      if (sale.status !== 'confirmed') throw conflict('status', 'not_confirmed');
      const byId = new Map(sale.lines.map((l) => [l.id, l]));
      const requests = input.lines.map((r, i) => {
        const line = byId.get(r.lineId);
        if (!line) throw invalid(`lines.${i}.lineId`, 'not_found');
        const pending = line.quantity.minus(line.deliveredQuantity);
        if (new D(r.quantity).gt(pending)) throw invalid(`lines.${i}.quantity`, 'exceeds_pending');
        return { line, quantity: new D(r.quantity), lotId: r.lotId, serials: r.serials };
      });
      await this.deliverLines(tx, ctx, sale, requests, input.note, input.idempotencyKey);
      return this.detailOf(tx, ctx, id);
    });
  }

  /**
   * Entrega: consume la reserva de cada línea, descuenta el stock (operación `sale`) y deja
   * reservado lo que falta de una entrega parcial.
   */
  private async deliverLines(
    tx: Tx,
    ctx: AccessContext,
    sale: SaleRow,
    requests: {
      line: LineRow;
      quantity: Prisma.Decimal;
      lotId: string | null;
      serials: string[];
    }[],
    note: string | null,
    idempotencyKey: string | null,
  ) {
    const deliveryId = newId();
    const number = await nextNumber(tx, 'sale_delivery', 'EN');
    const stocked = requests.filter((r) => r.line.tracksStock && r.quantity.gt(0));
    const reservations = stocked.map((r) => r.line.reservationId).filter((x): x is string => !!x);
    if (reservations.length) {
      await tx.stockReservation.updateMany({
        where: { id: { in: reservations }, status: 'active' },
        data: {
          status: 'consumed',
          closedAt: new Date(),
          closedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
    }
    let operationId: string | null = null;
    if (stocked.length) {
      await lockStock(
        tx,
        stocked.map((r) => ({ warehouseId: sale.warehouseId, variantId: r.line.variantId })),
      );
      const lines: LineRequest[] = stocked.map((r) => ({
        line: r.line.position,
        presentationId: r.line.presentationId,
        quantity: r.quantity.toFixed(),
        direction: 'out',
        status: 'sellable',
        locationId: null,
        lotId: r.lotId,
        serials: r.serials,
      }));
      const resolved = new Map<number, Awaited<ReturnType<StockEngine['resolve']>>>();
      for (const r of stocked) {
        const res = await this.engine.resolve(tx, r.line.presentationId, r.line.position);
        // La foto de la venta manda: la equivalencia con que se vendió.
        resolved.set(r.line.position, {
          ...res,
          factor: r.line.factor,
          factorVersion: r.line.factorVersion,
        });
      }
      const drafts = await this.engine.buildDrafts(
        tx,
        { warehouseId: sale.warehouseId, allowNegative: false },
        lines,
        resolved,
      );
      operationId = await this.engine.record(
        tx,
        {
          kind: 'sale',
          status: 'posted',
          warehouseId: sale.warehouseId,
          branchId: sale.branchId,
          note: sale.number,
          sourceType: 'sale_delivery',
          sourceId: deliveryId,
        },
        drafts,
        ctx.memberId,
      );
    }
    await tx.saleDelivery.create({
      data: {
        id: deliveryId,
        organizationId: currentOrganizationId(),
        number,
        saleId: sale.id,
        warehouseId: sale.warehouseId,
        operationId,
        note,
        idempotencyKey,
        createdBy: ctx.memberId,
        lines: {
          create: requests
            .filter((r) => r.quantity.gt(0))
            .map((r) => ({
              id: newId(),
              saleLineId: r.line.id,
              quantity: r.quantity,
              lotId: r.lotId,
              serials: r.serials,
            })),
        },
      },
    });
    for (const r of requests) {
      await tx.saleLine.update({
        where: { id: r.line.id },
        data: {
          deliveredQuantity: { increment: r.quantity },
          ...(r.line.reservationId ? { reservationId: null } : {}),
          ...(r.lotId ? { lotId: r.lotId } : {}),
          ...(r.serials.length
            ? { serials: [...r.line.serials.filter((s) => !r.serials.includes(s)), ...r.serials] }
            : {}),
        },
      });
    }
    const fresh = await this.load(tx, sale.id);
    // Lo que queda de una entrega parcial vuelve a reservarse.
    const partial = fresh.lines.filter(
      (l) =>
        l.tracksStock &&
        l.quantity.gt(l.deliveredQuantity) &&
        reservations.includes(sale.lines.find((x) => x.id === l.id)?.reservationId ?? ''),
    );
    if (partial.length) await this.reserveLines(tx, ctx, fresh, partial, null, false);
    const all = fresh.lines.every((l) => l.deliveredQuantity.gte(l.quantity));
    const some = fresh.lines.some((l) => l.deliveredQuantity.gt(0));
    const stillReserved = await tx.saleLine.count({
      where: { saleId: sale.id, reservationId: { not: null } },
    });
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        deliveryStatus: all ? 'delivered' : some ? 'partial' : 'pending',
        reserved: stillReserved > 0,
        version: { increment: 1 },
      },
    });
    if (idempotencyKey !== null || sale.deliveryMode !== 'immediate') {
      await this.event(tx, 'sale.delivered', DomainEventType.saleDelivered, {
        id: sale.id,
        branchId: sale.branchId,
        context: {
          number: sale.number,
          delivery: number,
          complete: all,
          lines: requests.map((r) => ({ lineId: r.line.id, quantity: r.quantity.toFixed() })),
        },
      });
    }
  }

  // ── Anulación ────────────────────────────────────────────────
  /**
   * Anula un borrador (pedido o carrito) o una venta sin entregas, sin cobros y sin comprobante
   * electrónico. Lo que se entregó o se facturó se revierte con una devolución.
   */
  cancel(id: string, input: CancelSale): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const sale = await this.lockSale(tx, id);
      assertVersion(sale.version, input.version);
      if (sale.status === 'cancelled') throw conflict('status', 'cancelled');
      if (sale.status === 'draft') {
        assertCan(ctx, 'sales.view', 'sales.create', this.owned(sale));
      } else {
        assertCan(ctx, 'sales.view', 'sales.cancel', this.owned(sale));
        if (sale.lines.some((l) => l.deliveredQuantity.gt(0)))
          throw conflict('status', 'delivered');
        const payments = await this.payments.forSource(tx, SALE_SOURCE, id);
        if (payments.some((p) => p.status !== 'rejected')) throw conflict('status', 'paid');
        if (await tx.fiscalDocument.count({ where: { sourceType: 'sale', sourceId: id } })) {
          throw conflict('status', 'invoiced');
        }
        if (sale.creditAmount.gt(0)) {
          await this.account.post(
            tx,
            {
              customerId: sale.customerId!,
              kind: 'credit',
              side: 'credit',
              currency: sale.currency,
              amount: sale.creditAmount,
              description: `Anulación ${sale.number}`,
              sourceType: SALE_SOURCE,
              sourceId: sale.id,
              branchId: sale.branchId,
            },
            ctx.memberId,
          );
        }
        if (sale.exchangeOfReturnId) {
          await tx.saleReturn.update({
            where: { id: sale.exchangeOfReturnId },
            data: { exchangeSaleId: null },
          });
        }
      }
      await this.releaseReservations(tx, sale, 'released');
      await tx.sale.update({
        where: { id },
        data: {
          status: 'cancelled',
          held: false,
          reserved: false,
          cancelledAt: new Date(),
          cancelledBy: ctx.memberId,
          cancelReason: input.reason,
          version: { increment: 1 },
        },
      });
      await this.engine.refreshLowStock(
        tx,
        sale.lines.map((l) => ({ warehouseId: sale.warehouseId, variantId: l.variantId })),
      );
      await this.event(tx, 'sale.cancelled', DomainEventType.saleCancelled, {
        id,
        branchId: sale.branchId,
        context: {
          number: sale.number ?? sale.orderNumber,
          reason: input.reason,
          wasDraft: sale.status === 'draft',
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<SalesSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const s = await tx.salesSettings.findFirst();
      return {
        maxDiscountPercent: s?.maxDiscountPercent.toFixed() ?? '10',
        reserveOrders: s?.reserveOrders ?? true,
        orderValidityDays: s ? s.orderValidityDays : 7,
        version: s?.version ?? 1,
      };
    });
  }

  updateSettings(input: UpdateSalesSettings): Promise<SalesSettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await tx.salesSettings.findFirst();
      assertVersion(s?.version ?? 1, input.version);
      const { version: _v, ...fields } = input;
      if (s) {
        await tx.salesSettings.update({
          where: { organizationId: s.organizationId },
          data: { ...fields, updatedBy: ctx.memberId, version: { increment: 1 } },
        });
      } else {
        await tx.salesSettings.create({
          data: { organizationId: currentOrganizationId(), ...fields, updatedBy: ctx.memberId },
        });
      }
      await this.audit.record(tx, {
        category: 'administration',
        action: 'sales.settings_updated',
        entityType: 'sales_settings',
        changes: Object.fromEntries(
          Object.entries(fields).map(([k, v]) => [k, { from: null, to: v ?? null }]),
        ),
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.salesSettingsUpdated,
        entityType: 'sales_settings',
        entityId: currentOrganizationId(),
        payload: { fields: Object.keys(fields) },
      });
      const fresh = await tx.salesSettings.findFirstOrThrow();
      return {
        maxDiscountPercent: fresh.maxDiscountPercent.toFixed(),
        reserveOrders: fresh.reserveOrders,
        orderValidityDays: fresh.orderValidityDays,
        version: fresh.version,
      };
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: SaleQuery): Promise<SalePage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const view: Prisma.SaleWhereInput =
        query.view === 'sales'
          ? { status: { in: ['confirmed', 'cancelled'] }, number: { not: null } }
          : query.view === 'orders'
            ? { status: 'draft', orderNumber: { not: null } }
            : query.view === 'held'
              ? { status: 'draft', held: true }
              : {};
      const q = query.q?.trim();
      const rows = await tx.sale.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'sales.view'),
            view,
            query.status ? { status: query.status } : {},
            query.paymentStatus ? { paymentStatus: query.paymentStatus } : {},
            query.deliveryStatus ? { deliveryStatus: query.deliveryStatus } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.customerId ? { customerId: query.customerId } : {},
            query.channel ? { channel: query.channel } : {},
            query.from ? { createdAt: { gte: new Date(`${query.from}T00:00:00Z`) } } : {},
            query.to ? { createdAt: { lt: new Date(`${addDays(query.to, 1)}T00:00:00Z`) } } : {},
            q
              ? {
                  OR: [
                    { number: { contains: q, mode: 'insensitive' } },
                    { orderNumber: { contains: q, mode: 'insensitive' } },
                    { heldLabel: { contains: q, mode: 'insensitive' } },
                  ],
                }
              : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const refs = await this.refs(tx, result.items);
      const fiscal = await this.fiscal.refsFor(
        tx,
        'sale',
        result.items.map((s) => s.id),
      );
      return {
        items: result.items.map((s) => this.row(s, refs, fiscal.get(s.id)?.status ?? null)),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<SaleDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<SaleDto> {
    const s = await this.load(tx, id);
    assertSeen(ctx, 'sales.view', this.owned(s));
    const refs = await this.refs(tx, [s]);
    const [payments, deliveries, returns, fiscal, reservations, lots, exchangeOf] =
      await Promise.all([
        this.payments.forSource(tx, SALE_SOURCE, id),
        tx.saleDelivery.findMany({
          where: { saleId: id },
          include: { lines: true },
          orderBy: { createdAt: 'asc' },
        }),
        tx.saleReturn.findMany({ where: { saleId: id }, orderBy: { createdAt: 'asc' } }),
        this.fiscal.refFor(tx, 'sale', id),
        tx.stockReservation.findMany({
          where: {
            id: { in: s.lines.map((l) => l.reservationId).filter((x): x is string => !!x) },
            status: 'active',
          },
          select: { id: true },
        }),
        tx.stockLot.findMany({
          where: { id: { in: s.lines.map((l) => l.lotId).filter((x): x is string => !!x) } },
          select: { id: true, code: true },
        }),
        s.exchangeOfReturnId
          ? tx.saleReturn.findUnique({
              where: { id: s.exchangeOfReturnId },
              select: { id: true, number: true },
            })
          : Promise.resolve(null),
      ]);
    const returnedBy = new Map(
      (
        await tx.saleReturnLine.groupBy({
          by: ['saleLineId'],
          where: { saleLineId: { in: s.lines.map((l) => l.id) } },
          _sum: { amount: true },
        })
      ).map((p) => [p.saleLineId, p._sum.amount ?? 0]),
    );
    const members = await memberRefs(tx, [
      s.createdBy,
      s.confirmedBy,
      ...deliveries.map((d) => d.createdBy),
    ]);
    const active = new Set(reservations.map((r) => r.id));
    const lotBy = new Map(lots.map((l) => [l.id, l]));
    const confirmed = s.status === 'confirmed';
    const draft = s.status === 'draft';
    const create = within(ctx, 'sales.create', this.owned(s));
    const due = this.balanceDue(s);
    const pendingDelivery = s.lines.some((l) => l.quantity.gt(l.deliveredQuantity));
    return {
      ...this.row(
        s,
        { ...refs, members: new Map([...refs.members, ...members]) },
        fiscal?.status ?? null,
      ),
      globalDiscountPercent: s.globalDiscountPercent.toFixed(),
      totals: {
        gross: amount(s.grossTotal, s.currency),
        discount: amount(s.discountTotal, s.currency),
        net: amount(s.netTotal, s.currency),
        tax: amount(s.taxTotal, s.currency),
        total: amount(s.total, s.currency),
      },
      paidAmount: amount(s.paidAmount, s.currency),
      pendingAmount: amount(s.pendingAmount, s.currency),
      creditAmount: amount(s.creditAmount, s.currency),
      returnedAmount: amount(s.returnedAmount, s.currency),
      balanceDue: amount(due, s.currency),
      deliveryAddress: s.deliveryAddress,
      deliveryOn: day(s.deliveryOn),
      reserved: s.reserved,
      note: s.note,
      lines: [...s.lines]
        .sort((a, b) => a.position - b.position)
        .map((l) => ({
          id: l.id,
          position: l.position,
          item: l.item as SaleDto['lines'][number]['item'],
          quantity: l.quantity.toFixed(),
          listPrice: l.listPrice ? amount(l.listPrice, s.currency) : null,
          priceList: l.priceListId
            ? { id: l.priceListId, name: refs.lists.get(l.priceListId) ?? '—' }
            : null,
          taxIncluded: l.taxIncluded,
          ivaRate: l.ivaRate,
          unitPrice: amount(l.unitPrice, s.currency),
          priceOverridden: l.priceOverridden,
          promotionDiscount: amount(l.promotionDiscount, s.currency),
          promotions: l.promotions as SaleDto['lines'][number]['promotions'],
          discountPercent: l.discountPercent.toFixed(),
          discountAmount: amount(l.discountAmount, s.currency),
          net: amount(l.net, s.currency),
          tax: amount(l.tax, s.currency),
          total: amount(l.total, s.currency),
          deliveredQuantity: l.deliveredQuantity.toFixed(),
          returnedQuantity: l.returnedQuantity.toFixed(),
          returnedAmount: amount(returnedBy.get(l.id) ?? 0, s.currency),
          pendingDelivery: l.quantity.minus(l.deliveredQuantity).toFixed(),
          reserved: !!l.reservationId && active.has(l.reservationId),
          lot: l.lotId ? (lotBy.get(l.lotId) ?? null) : null,
          serials: l.serials,
        })),
      payments: payments.map((p) => ({
        id: p.id,
        number: p.number,
        direction: p.direction,
        method: p.method,
        status: p.status,
        amount: amount(p.amount, p.currency),
        change: p.change ? amount(p.change, p.currency) : null,
        reference: p.reference,
        createdAt: p.createdAt.toISOString(),
      })),
      deliveries: deliveries.map((d) => ({
        id: d.id,
        number: d.number,
        createdAt: d.createdAt.toISOString(),
        createdBy: memberOf(members, d.createdBy),
        lines: d.lines.map((x) => ({ lineId: x.saleLineId, quantity: x.quantity.toFixed() })),
      })),
      returns: returns.map((r) => ({
        id: r.id,
        number: r.number,
        amount: amount(r.amount, r.currency),
        refundMode: r.refundMode,
        createdAt: r.createdAt.toISOString(),
      })),
      fiscal,
      exchangeOf,
      confirmedBy: memberOf(members, s.confirmedBy),
      cancelledAt: s.cancelledAt?.toISOString() ?? null,
      cancelReason: s.cancelReason,
      can: {
        edit: draft && create,
        checkout: draft && create,
        pay: confirmed && create && due.gt(0),
        deliver: confirmed && create && pendingDelivery,
        cancel: draft
          ? create
          : confirmed &&
            within(ctx, 'sales.cancel', this.owned(s)) &&
            !s.lines.some((l) => l.deliveredQuantity.gt(0)) &&
            !payments.some((p) => p.status !== 'rejected') &&
            !fiscal,
        return:
          confirmed &&
          within(ctx, 'sales.return', this.owned(s)) &&
          s.lines.some((l) => l.deliveredQuantity.gt(l.returnedQuantity)),
        invoice: false,
      },
      version: s.version,
    };
  }

  // ── Comunes ──────────────────────────────────────────────────
  owned(s: { branchId: string; createdBy: string | null }) {
    return { branchId: s.branchId, ownerId: s.createdBy };
  }

  async lockSale(tx: Tx, id: string): Promise<SaleRow> {
    await tx.$executeRaw`SELECT id FROM sale WHERE id = ${id}::uuid FOR UPDATE`;
    return this.load(tx, id);
  }

  async load(tx: Tx, id: string): Promise<SaleRow> {
    const s = await tx.sale.findUnique({ where: { id }, include: { lines: true } });
    if (!s) throw notFound();
    return s;
  }

  private inputLines(sale: SaleRow) {
    return [...sale.lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        presentationId: l.presentationId,
        quantity: l.quantity.toFixed(),
        unitPrice: l.priceOverridden ? l.unitPrice.toFixed() : null,
        discountPercent: l.discountPercent.toFixed(),
        lotId: l.lotId,
        serials: l.serials,
      }));
  }

  private totalsData(priced: Priced) {
    const t = priced.quote.totals;
    return {
      grossTotal: t.gross,
      discountTotal: t.discount,
      netTotal: t.net,
      taxTotal: t.tax,
      total: t.total,
    };
  }

  private linesData(priced: Priced) {
    return priced.lines.map((l, i) => ({
      id: newId(),
      position: i,
      productId: l.item.productId,
      variantId: l.item.variantId,
      presentationId: l.presentationId,
      item: l.item,
      factor: l.presentation.factor,
      factorVersion: l.factorVersion,
      tracksStock: l.item.tracksStock,
      ivaRate: l.ivaRate,
      quantity: l.quantity,
      listPrice: l.listPrice,
      priceListId: l.priceList?.id ?? null,
      taxIncluded: l.taxIncluded,
      unitPrice: l.unitPrice ?? '0',
      priceOverridden: l.priceOverridden,
      promotionDiscount: l.amounts.promotionDiscount,
      promotions: l.promotions,
      discountPercent: l.input.discountPercent,
      discountAmount: l.amounts.discountAmount,
      net: l.amounts.net,
      tax: l.amounts.tax,
      total: l.amounts.total,
      lotId: l.input.lotId,
      serials: l.input.serials,
    }));
  }

  private async refs(tx: Tx, sales: Prisma.SaleGetPayload<object>[] | SaleRow[]) {
    const lines = (sales as SaleRow[]).flatMap((s) => s.lines ?? []);
    const [branches, warehouses, customers, members, lists] = await Promise.all([
      branchRefs(
        tx,
        sales.map((s) => s.branchId),
      ),
      warehouseRefs(
        tx,
        sales.map((s) => s.warehouseId),
      ),
      customerRefs(
        tx,
        sales.map((s) => s.customerId),
      ),
      memberRefs(
        tx,
        sales.map((s) => s.createdBy),
      ),
      tx.priceList.findMany({
        where: { id: { in: lines.map((l) => l.priceListId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
    ]);
    return {
      branches,
      warehouses,
      customers,
      members,
      lists: new Map(lists.map((l) => [l.id, l.name])),
    };
  }

  private row(
    s: Prisma.SaleGetPayload<object>,
    refs: Awaited<ReturnType<SalesService['refs']>>,
    fiscalStatus: 'pending' | 'authorized' | 'rejected' | null,
  ) {
    const snapshot = s.customerSnapshot as {
      name: string;
      docType: string | null;
      docNumber: string | null;
      taxCondition: SaleDto['customer'] extends infer C
        ? C extends { taxCondition: infer T }
          ? T
          : never
        : never;
    } | null;
    const live = s.customerId ? refs.customers.get(s.customerId) : null;
    // Una venta confirmada muestra la foto del cliente; un borrador, sus datos actuales.
    const customer = s.customerId
      ? snapshot && s.status !== 'draft'
        ? { id: s.customerId, ...snapshot }
        : live
          ? {
              id: live.id,
              name: nameOf(live),
              docType: live.docType,
              docNumber: live.docNumber,
              taxCondition: live.taxCondition,
            }
          : null
      : null;
    return {
      id: s.id,
      number: s.number,
      orderNumber: s.orderNumber,
      status: s.status,
      held: s.held,
      heldLabel: s.heldLabel,
      channel: s.channel as SaleDto['channel'],
      origin: s.origin,
      branch: refs.branches.get(s.branchId) ?? { id: s.branchId, name: '—' },
      warehouse: refOf(refs.warehouses.get(s.warehouseId), s.warehouseId),
      customer: customer
        ? {
            id: customer.id,
            name: customer.name,
            docType: customer.docType,
            docNumber: customer.docNumber,
            taxCondition: customer.taxCondition,
          }
        : null,
      currency: s.currency,
      total: amount(s.total, s.currency),
      paymentStatus: s.paymentStatus,
      deliveryMode: s.deliveryMode,
      deliveryStatus: s.deliveryStatus,
      fiscalStatus,
      createdAt: s.createdAt.toISOString(),
      createdBy: memberOf(refs.members, s.createdBy),
      confirmedAt: s.confirmedAt?.toISOString() ?? null,
    };
  }

  async event(
    tx: Tx,
    action: string,
    eventType: DomainEventType,
    e: { id: string; branchId: string; context: Prisma.InputJsonObject },
  ) {
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: 'sale',
      entityId: e.id,
      branchId: e.branchId,
      context: e.context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'sale',
      entityId: e.id,
      payload: e.context,
    });
  }
}
