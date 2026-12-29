import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  VERIFIED_LATER,
  type CashMovementKind,
  type Chargeback,
  type DecidePayment,
  type PaymentDirection,
  type PaymentDto,
  type PaymentInput,
  type PaymentPage,
  type PaymentQuery,
  type PaymentReversalDto,
  type PaymentReversalPage,
  type PaymentReversalQuery,
  type RefundPayment,
  type ResolveChargeback,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { cashChange, currencyDecimals, newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { CashService } from '../cash/cash.service';
import {
  addDays,
  amount,
  asDate,
  assertCan,
  assertVersion,
  branchRefs,
  conflict,
  customerRefs,
  D,
  day,
  invalid,
  memberOf,
  memberRefs,
  nameOf,
  nextNumber,
  notFound,
  scopeFilter,
  today,
  within,
  ZERO,
  type Dec,
} from '../ops/ops-common';

export type PaymentRow = Prisma.PaymentTransactionGetPayload<object>;
type ConditionRow = Prisma.PaymentConditionGetPayload<object>;
type ReversalRow = Prisma.PaymentReversalGetPayload<object>;

/**
 * Quien originó el pago (venta, cuenta corriente) aplica su verificación, su rechazo o su
 * reversión (reembolso o contracargo perdido, por `reversed`).
 */
export type SettlementHandler = (
  tx: Tx,
  payment: PaymentRow,
  outcome: 'confirmed' | 'rejected' | 'reversed',
  reversed?: Prisma.Decimal,
) => Promise<void>;

export interface RecordPayments {
  direction: PaymentDirection;
  payments: PaymentInput[];
  currency: string;
  sourceType: string;
  sourceId: string;
  customerId: string | null;
  branchId: string;
  registerId: string | null;
  cashKind: CashMovementKind;
  /** Reembolso de un pago: mismo proveedor y vínculo con el original. */
  refundOf?: PaymentRow;
}

/** Costos calculados con la condición del proveedor. */
interface Costs {
  providerId: string | null;
  conditionId: string | null;
  feeAmount: Dec;
  financialCost: Dec;
  withholdingAmount: Dec;
  netExpected: Dec | null;
  settlementExpectedOn: Date | null;
}

/**
 * Pagos (02 §8). Cada medio de un cobro es una transacción propia. El efectivo exige turno
 * abierto y suma a la caja neto del vuelto; las transferencias nacen pendientes. Los medios
 * procesados por un proveedor guardan comisión, costo financiero, retención y neto esperado según
 * la condición más específica; la liquidación y la acreditación son registros aparte.
 */
@Injectable()
export class PaymentsService {
  private readonly handlers = new Map<string, SettlementHandler>();

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly cash: CashService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  onSettlement(sourceType: string, handler: SettlementHandler) {
    this.handlers.set(sourceType, handler);
  }

  /**
   * Registra los pagos de una operación dentro de su transacción. Devuelve las filas creadas; la
   * operación suma lo confirmado y lo pendiente.
   */
  async record(tx: Tx, ctx: AccessContext, input: RecordPayments): Promise<PaymentRow[]> {
    const out: PaymentRow[] = [];
    const cash = input.payments.filter((p) => p.method === 'cash');
    // El efectivo exige turno abierto; los demás medios se asocian al turno si se cobra en caja,
    // para informarlos en el cierre.
    const shift = cash.length
      ? await this.cash.openShiftFor(tx, ctx, input.registerId, input.branchId)
      : input.registerId
        ? await tx.cashShift.findFirst({
            where: { registerId: input.registerId, branchId: input.branchId, status: 'open' },
          })
        : null;
    if (cash.length && shift && input.direction === 'refund') {
      const total = cash.reduce((a, p) => a.plus(p.amount), new D(0));
      const available = (await this.cash.expected(tx, shift.id)).get(input.currency) ?? new D(0);
      if (available.lt(total)) throw conflict('refunds', 'insufficient_cash');
    }
    for (const [i, p] of input.payments.entries()) {
      const id = newId();
      const pending = input.direction === 'inbound' && VERIFIED_LATER.includes(p.method);
      const isCash = p.method === 'cash';
      const costs = await this.costs(tx, input, p, i);
      const row = await tx.paymentTransaction.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number: await nextNumber(tx, 'payment', 'PG'),
          direction: input.direction,
          method: p.method,
          status: pending ? 'pending' : 'confirmed',
          currency: input.currency,
          amount: p.amount,
          tendered: isCash && input.direction === 'inbound' ? p.tendered : null,
          change:
            isCash && input.direction === 'inbound' && p.tendered
              ? cashChange(p.amount, p.tendered, input.currency)
              : null,
          reference: p.reference,
          cardBrand: p.cardBrand,
          installments: p.installments,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          customerId: input.customerId,
          branchId: input.branchId,
          shiftId: shift?.id ?? null,
          decidedAt: pending ? null : new Date(),
          createdBy: ctx.memberId,
          refundOfId: input.refundOf?.id ?? null,
          ...costs,
        },
      });
      if (isCash) {
        await this.cash.recordMovement(
          tx,
          {
            shiftId: shift!.id,
            kind: input.cashKind,
            currency: input.currency,
            amount: input.direction === 'refund' ? new D(p.amount).negated() : p.amount,
            paymentId: id,
            sourceType: input.sourceType,
            sourceId: input.sourceId,
          },
          ctx.memberId,
        );
      }
      await this.outbox.record(tx, {
        eventType: DomainEventType.paymentRecorded,
        entityType: 'payment',
        entityId: id,
        payload: {
          number: row.number,
          direction: row.direction,
          method: row.method,
          status: row.status,
          currency: row.currency,
          amount: row.amount.toFixed(),
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          ...(row.providerId ? { providerId: row.providerId } : {}),
          ...(row.netExpected ? { netExpected: row.netExpected.toFixed() } : {}),
        },
      });
      out.push(row);
    }
    return out;
  }

  /** Proveedor (explícito o predeterminado del medio) y costos según su condición. */
  private async costs(tx: Tx, input: RecordPayments, p: PaymentInput, i: number): Promise<Costs> {
    const none: Costs = {
      providerId: null,
      conditionId: null,
      feeAmount: ZERO,
      financialCost: ZERO,
      withholdingAmount: ZERO,
      netExpected: null,
      settlementExpectedOn: null,
    };
    if (p.method === 'cash') return none;
    const path = `payments.${i}.providerId`;
    const explicit = input.refundOf?.providerId ?? p.providerId;
    const provider = explicit
      ? await tx.paymentProvider.findUnique({ where: { id: explicit } })
      : await tx.paymentProvider.findFirst({
          where: { isActive: true, defaultFor: { has: p.method } },
          orderBy: { createdAt: 'asc' },
        });
    if (!provider) {
      if (explicit) throw invalid(path, 'not_found');
      return none;
    }
    if (!input.refundOf && (!provider.isActive || !provider.methods.includes(p.method))) {
      throw invalid(path, 'invalid_option');
    }
    const signed = new D(p.amount).times(input.direction === 'refund' ? -1 : 1);
    // Los reintegros descuentan el importe del próximo neto; no generan comisión propia.
    if (input.direction === 'refund') {
      return {
        ...none,
        providerId: provider.id,
        netExpected: signed,
        settlementExpectedOn: asDate(today()),
      };
    }
    const condition = this.bestCondition(
      await tx.paymentCondition.findMany({ where: { providerId: provider.id, isActive: true } }),
      p,
      input.branchId,
    );
    const decimals = currencyDecimals(input.currency);
    const pct = (v: Prisma.Decimal | null | undefined) =>
      new D(p.amount)
        .times(v ?? 0)
        .div(100)
        .toDecimalPlaces(decimals);
    const fee = condition ? pct(condition.feePercent).plus(condition.fixedFee) : ZERO;
    const financial = condition ? pct(condition.financialCostPercent) : ZERO;
    const withholding = condition ? pct(condition.withholdingPercent) : ZERO;
    return {
      providerId: provider.id,
      conditionId: condition?.id ?? null,
      feeAmount: fee,
      financialCost: financial,
      withholdingAmount: withholding,
      netExpected: new D(p.amount).minus(fee).minus(financial).minus(withholding),
      settlementExpectedOn: asDate(addDays(today(), condition?.settlementDays ?? 0)),
    };
  }

  /** La condición vigente más específica: medio, tarjeta, cuotas y sucursal. */
  private bestCondition(rows: ConditionRow[], p: PaymentInput, branchId: string) {
    const now = today();
    const installments = p.installments ?? 1;
    const fits = rows.filter(
      (c) =>
        (!c.method || c.method === p.method) &&
        (!c.cardBrand || c.cardBrand.toLowerCase() === (p.cardBrand ?? '').toLowerCase()) &&
        (c.installmentsFrom === null || installments >= c.installmentsFrom) &&
        (c.installmentsTo === null || installments <= c.installmentsTo) &&
        (!c.branchId || c.branchId === branchId) &&
        (!c.validFrom || day(c.validFrom)! <= now) &&
        (!c.validUntil || day(c.validUntil)! >= now),
    );
    const score = (c: ConditionRow) =>
      (c.method ? 8 : 0) +
      (c.cardBrand ? 4 : 0) +
      (c.installmentsFrom !== null || c.installmentsTo !== null ? 2 : 0) +
      (c.branchId ? 1 : 0);
    return (
      fits.sort(
        (a, b) => score(b) - score(a) || b.createdAt.getTime() - a.createdAt.getTime(),
      )[0] ?? null
    );
  }

  confirm(id: string, input: DecidePayment): Promise<PaymentDto> {
    return this.decide(id, input, 'confirmed');
  }

  reject(id: string, input: DecidePayment): Promise<PaymentDto> {
    return this.decide(id, input, 'rejected');
  }

  private decide(
    id: string,
    input: DecidePayment,
    outcome: 'confirmed' | 'rejected',
  ): Promise<PaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.lock(tx, id);
      assertCan(ctx, 'payments.view', 'payments.reconcile', this.owned(p));
      assertVersion(p.version, input.version);
      if (p.status !== 'pending') throw conflict('status', 'not_pending');
      const updated = await tx.paymentTransaction.update({
        where: { id },
        data: {
          status: outcome,
          decidedAt: new Date(),
          decidedBy: ctx.memberId,
          decisionNote: input.note,
          version: { increment: 1 },
        },
      });
      await this.handlers.get(p.sourceType)?.(tx, updated, outcome);
      await this.event(
        tx,
        p,
        `payment.${outcome}`,
        outcome === 'confirmed'
          ? DomainEventType.paymentConfirmed
          : DomainEventType.paymentRejected,
        input.note ? { note: input.note } : {},
      );
      return (await this.dtos(tx, ctx, [updated]))[0]!;
    });
  }

  // ── Reembolsos y contracargos ────────────────────────────────
  /** Reembolso total o parcial de un cobro confirmado, por el mismo medio y proveedor. */
  refund(id: string, input: RefundPayment): Promise<PaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.lock(tx, id);
      assertCan(ctx, 'payments.view', 'payments.refund', this.owned(p));
      assertVersion(p.version, input.version);
      const value = new D(input.amount);
      this.assertReversible(p, value, await this.openChargebacks(tx, id));
      const [refund] = await this.record(tx, ctx, {
        direction: 'refund',
        payments: [
          {
            method: p.method,
            amount: input.amount,
            tendered: null,
            reference: input.reference,
            cardBrand: p.cardBrand,
            installments: null,
            providerId: p.providerId,
          },
        ],
        currency: p.currency,
        sourceType: p.sourceType,
        sourceId: p.sourceId,
        customerId: p.customerId,
        branchId: p.branchId,
        registerId: input.registerId,
        cashKind: 'refund',
        refundOf: p,
      });
      const updated = await this.reverse(tx, p, value);
      const number = await nextNumber(tx, 'payment_reversal', 'RV');
      await tx.paymentReversal.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          number,
          paymentId: p.id,
          kind: 'refund',
          status: 'done',
          currency: p.currency,
          amount: value,
          reason: input.reason,
          refundPaymentId: refund!.id,
          createdBy: ctx.memberId,
          decidedAt: new Date(),
          decidedBy: ctx.memberId,
        },
      });
      await this.event(tx, p, 'payment.refunded', DomainEventType.paymentRefunded, {
        reversal: number,
        refund: refund!.number,
        refunded: value.toFixed(),
        reason: input.reason,
      });
      return (await this.dtos(tx, ctx, [updated]))[0]!;
    });
  }

  /** El proveedor informa un contracargo: queda abierto hasta saber si se gana o se pierde. */
  chargeback(id: string, input: Chargeback): Promise<PaymentReversalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.lock(tx, id);
      assertCan(ctx, 'payments.view', 'payments.refund', this.owned(p));
      assertVersion(p.version, input.version);
      if (p.method === 'cash') throw conflict('method', 'invalid_option');
      const value = new D(input.amount);
      this.assertReversible(p, value, await this.openChargebacks(tx, id));
      const reversalId = newId();
      const number = await nextNumber(tx, 'payment_reversal', 'RV');
      await tx.paymentReversal.create({
        data: {
          id: reversalId,
          organizationId: currentOrganizationId(),
          number,
          paymentId: p.id,
          kind: 'chargeback',
          status: 'open',
          currency: p.currency,
          amount: value,
          reason: input.reason,
          createdBy: ctx.memberId,
        },
      });
      await tx.paymentTransaction.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.event(tx, p, 'payment.chargeback_opened', DomainEventType.chargebackOpened, {
        reversal: number,
        disputed: value.toFixed(),
        reason: input.reason,
      });
      return this.reversalOf(tx, ctx, reversalId);
    });
  }

  resolveChargeback(id: string, input: ResolveChargeback): Promise<PaymentReversalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM payment_reversal WHERE id = ${id}::uuid FOR UPDATE`;
      const r = await tx.paymentReversal.findUnique({ where: { id } });
      if (!r) throw notFound();
      const p = await this.lock(tx, r.paymentId);
      assertCan(ctx, 'payments.view', 'payments.refund', this.owned(p));
      assertVersion(r.version, input.version);
      if (r.kind !== 'chargeback' || r.status !== 'open') throw conflict('status', 'not_open');
      await tx.paymentReversal.update({
        where: { id },
        data: {
          status: input.outcome,
          decidedAt: new Date(),
          decidedBy: ctx.memberId,
          decisionNote: input.note,
          version: { increment: 1 },
        },
      });
      // Perdido: el cobro se revierte como si se hubiera reembolsado.
      if (input.outcome === 'lost') {
        const left = p.amount.minus(p.reversedAmount);
        await this.reverse(tx, p, Prisma.Decimal.min(r.amount, left));
      }
      await this.event(tx, p, 'payment.chargeback_resolved', DomainEventType.chargebackResolved, {
        reversal: r.number,
        outcome: input.outcome,
        disputed: r.amount.toFixed(),
        ...(input.note ? { note: input.note } : {}),
      });
      return this.reversalOf(tx, ctx, id);
    });
  }

  private assertReversible(p: PaymentRow, value: Dec, disputed: Dec) {
    if (p.direction !== 'inbound' || p.status !== 'confirmed') {
      throw conflict('status', 'not_reversible');
    }
    if (value.gt(p.amount.minus(p.reversedAmount).minus(disputed))) {
      throw invalid('amount', 'exceeds_available');
    }
  }

  private async openChargebacks(tx: Tx, paymentId: string): Promise<Dec> {
    const r = await tx.paymentReversal.aggregate({
      where: { paymentId, kind: 'chargeback', status: 'open' },
      _sum: { amount: true },
    });
    return new D(r._sum.amount ?? 0);
  }

  private async reverse(tx: Tx, p: PaymentRow, value: Dec): Promise<PaymentRow> {
    const updated = await tx.paymentTransaction.update({
      where: { id: p.id },
      data: { reversedAmount: { increment: value }, version: { increment: 1 } },
    });
    if (value.gt(0)) await this.handlers.get(p.sourceType)?.(tx, updated, 'reversed', value);
    return updated;
  }

  reversals(query: PaymentReversalQuery): Promise<PaymentReversalPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const visible = await tx.paymentTransaction.findMany({
        where: scopeFilter(ctx, 'payments.view'),
        select: { id: true },
      });
      const rows = await tx.paymentReversal.findMany({
        where: {
          AND: [
            { paymentId: { in: visible.map((v) => v.id) } },
            query.kind ? { kind: query.kind } : {},
            query.status ? { status: query.status } : {},
            query.paymentId ? { paymentId: query.paymentId } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return {
        items: await this.reversalDtos(tx, ctx, result.items),
        nextCursor: result.nextCursor,
      };
    });
  }

  private async reversalOf(tx: Tx, ctx: AccessContext, id: string) {
    const row = await tx.paymentReversal.findUniqueOrThrow({ where: { id } });
    return (await this.reversalDtos(tx, ctx, [row]))[0]!;
  }

  private async reversalDtos(
    tx: Tx,
    ctx: AccessContext,
    rows: ReversalRow[],
  ): Promise<PaymentReversalDto[]> {
    const payments = await tx.paymentTransaction.findMany({
      where: {
        id: {
          in: rows.flatMap((r) => [r.paymentId, r.refundPaymentId]).filter((x): x is string => !!x),
        },
      },
    });
    const [members, sources] = await Promise.all([
      memberRefs(
        tx,
        rows.flatMap((r) => [r.createdBy, r.decidedBy]),
      ),
      this.sourceNumbers(tx, payments),
    ]);
    const paymentOf = new Map(payments.map((p) => [p.id, p]));
    return rows.map((r) => {
      const p = paymentOf.get(r.paymentId)!;
      const refund = r.refundPaymentId ? paymentOf.get(r.refundPaymentId) : null;
      return {
        id: r.id,
        number: r.number,
        kind: r.kind,
        status: r.status,
        payment: {
          id: p.id,
          number: p.number,
          method: p.method,
          amount: amount(p.amount, p.currency),
          source: { type: p.sourceType, id: p.sourceId, number: sources.get(p.sourceId) ?? null },
        },
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        reason: r.reason,
        refundPayment: refund ? { id: refund.id, number: refund.number } : null,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: memberOf(members, r.decidedBy),
        decisionNote: r.decisionNote,
        can: {
          resolve:
            r.kind === 'chargeback' &&
            r.status === 'open' &&
            within(ctx, 'payments.refund', this.owned(p)),
        },
        version: r.version,
      };
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: PaymentQuery): Promise<PaymentPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.paymentTransaction.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'payments.view'),
            query.status ? { status: query.status } : {},
            query.method ? { method: query.method } : {},
            query.direction ? { direction: query.direction } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.customerId ? { customerId: query.customerId } : {},
            query.providerId ? { providerId: query.providerId } : {},
            query.currency ? { currency: query.currency } : {},
            query.settlement === 'pending'
              ? { status: 'confirmed', providerId: { not: null }, settlementId: null }
              : query.settlement === 'settled'
                ? { settlementId: { not: null } }
                : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.dtos(tx, ctx, result.items), nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<PaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await tx.paymentTransaction.findUnique({ where: { id } });
      if (!p || !within(ctx, 'payments.view', this.owned(p))) throw notFound();
      return (await this.dtos(tx, ctx, [p]))[0]!;
    });
  }

  /** Pagos de una operación, para su detalle. */
  forSource(tx: Tx, sourceType: string, sourceId: string) {
    return tx.paymentTransaction.findMany({
      where: { sourceType, sourceId },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async lock(tx: Tx, id: string): Promise<PaymentRow> {
    await tx.$executeRaw`SELECT id FROM payment_transaction WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.paymentTransaction.findUnique({ where: { id } });
    if (!p) throw notFound();
    return p;
  }

  private owned(p: { branchId: string; createdBy: string | null }) {
    return { branchId: p.branchId, ownerId: p.createdBy };
  }

  private async event(
    tx: Tx,
    p: PaymentRow,
    action: string,
    eventType: DomainEventType,
    extra: Record<string, string>,
  ) {
    const context = {
      number: p.number,
      method: p.method,
      amount: p.amount.toFixed(),
      currency: p.currency,
      sourceType: p.sourceType,
      sourceId: p.sourceId,
      ...extra,
    };
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: 'payment',
      entityId: p.id,
      branchId: p.branchId,
      context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'payment',
      entityId: p.id,
      payload: context,
    });
  }

  async dtos(tx: Tx, ctx: AccessContext, rows: PaymentRow[]): Promise<PaymentDto[]> {
    const ids = (pick: (r: PaymentRow) => string | null) => [
      ...new Set(rows.map(pick).filter((x): x is string => !!x)),
    ];
    const [branches, members, customers, shifts, sources, providers, settlements, originals, open] =
      await Promise.all([
        branchRefs(
          tx,
          rows.map((r) => r.branchId),
        ),
        memberRefs(
          tx,
          rows.flatMap((r) => [r.createdBy, r.decidedBy]),
        ),
        customerRefs(
          tx,
          rows.map((r) => r.customerId),
        ),
        tx.cashShift.findMany({
          where: { id: { in: ids((r) => r.shiftId) } },
          select: { id: true, number: true },
        }),
        this.sourceNumbers(tx, rows),
        tx.paymentProvider.findMany({
          where: { id: { in: ids((r) => r.providerId) } },
          select: { id: true, name: true },
        }),
        tx.paymentSettlement.findMany({
          where: { id: { in: ids((r) => r.settlementId) } },
          select: { id: true, number: true },
        }),
        tx.paymentTransaction.findMany({
          where: { id: { in: ids((r) => r.refundOfId) } },
          select: { id: true, number: true },
        }),
        tx.paymentReversal.groupBy({
          by: ['paymentId'],
          where: { paymentId: { in: rows.map((r) => r.id) }, kind: 'chargeback', status: 'open' },
          _sum: { amount: true },
        }),
      ]);
    const shiftNumber = new Map(shifts.map((s) => [s.id, s.number]));
    const providerOf = new Map(providers.map((p) => [p.id, p]));
    const settlementOf = new Map(settlements.map((s) => [s.id, s]));
    const originalOf = new Map(originals.map((o) => [o.id, o]));
    const disputed = new Map(open.map((o) => [o.paymentId, new D(o._sum.amount ?? 0)]));
    return rows.map((r) => {
      const c = r.customerId ? customers.get(r.customerId) : null;
      const provider = r.providerId ? providerOf.get(r.providerId) : null;
      const settlement = r.settlementId ? settlementOf.get(r.settlementId) : null;
      const original = r.refundOfId ? originalOf.get(r.refundOfId) : null;
      const reversible =
        r.direction === 'inbound' &&
        r.status === 'confirmed' &&
        r.amount
          .minus(r.reversedAmount)
          .minus(disputed.get(r.id) ?? ZERO)
          .gt(0) &&
        within(ctx, 'payments.refund', this.owned(r));
      return {
        id: r.id,
        number: r.number,
        direction: r.direction,
        method: r.method,
        status: r.status,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        tendered: r.tendered ? amount(r.tendered, r.currency) : null,
        change: r.change ? amount(r.change, r.currency) : null,
        reference: r.reference,
        cardBrand: r.cardBrand,
        installments: r.installments,
        source: { type: r.sourceType, id: r.sourceId, number: sources.get(r.sourceId) ?? null },
        customer: c ? { id: c.id, name: nameOf(c) } : null,
        branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
        shift: r.shiftId ? { id: r.shiftId, number: shiftNumber.get(r.shiftId) ?? '—' } : null,
        provider: provider ? { id: provider.id, name: provider.name } : null,
        feeAmount: amount(r.feeAmount, r.currency),
        financialCost: amount(r.financialCost, r.currency),
        withholdingAmount: amount(r.withholdingAmount, r.currency),
        netExpected: r.netExpected ? amount(r.netExpected, r.currency) : null,
        settlementExpectedOn: day(r.settlementExpectedOn),
        settlement: settlement ? { id: settlement.id, number: settlement.number } : null,
        refundOf: original ? { id: original.id, number: original.number } : null,
        reversedAmount: amount(r.reversedAmount, r.currency),
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: memberOf(members, r.decidedBy),
        decisionNote: r.decisionNote,
        can: {
          decide: r.status === 'pending' && within(ctx, 'payments.reconcile', this.owned(r)),
          refund: reversible,
          chargeback: reversible && r.method !== 'cash',
        },
        version: r.version,
      };
    });
  }

  private async sourceNumbers(tx: Tx, rows: PaymentRow[]): Promise<Map<string, string>> {
    const ids = (type: string) => rows.filter((r) => r.sourceType === type).map((r) => r.sourceId);
    const [sales, returns, entries] = await Promise.all([
      tx.sale.findMany({
        where: { id: { in: ids('sale') } },
        select: { id: true, number: true, orderNumber: true },
      }),
      tx.saleReturn.findMany({
        where: { id: { in: ids('sale_return') } },
        select: { id: true, number: true },
      }),
      tx.customer.findMany({
        where: { id: { in: ids('customer_account') } },
        select: { id: true, code: true, name: true, tradeName: true },
      }),
    ]);
    return new Map<string, string>([
      ...sales.map((s) => [s.id, s.number ?? s.orderNumber ?? '—'] as [string, string]),
      ...returns.map((r) => [r.id, r.number] as [string, string]),
      ...entries.map((e) => [e.id, e.code ?? nameOf(e)] as [string, string]),
    ]);
  }
}
