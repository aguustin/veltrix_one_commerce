import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type ApplyFinancePayment,
  type CreateCompensation,
  type CreateFinancePayment,
  type FinancePaymentDto,
  type FinancePaymentPage,
  type FinancePaymentQuery,
  type ObligationDirection,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  amount,
  asDate,
  assertVersion,
  conflict,
  D,
  day,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  ZERO,
  type Dec,
} from '../ops/ops-common';
import { AccountsService } from './accounts.service';
import { counterpartyOf, FinanceBridge, supplierMap } from './finance-common';
import { ObligationsService } from './obligations.service';

type Row = Prisma.FinancePaymentGetPayload<{ include: { allocations: true } }>;
interface Party {
  direction: ObligationDirection;
  currency: string;
  supplierId: string | null;
  counterpartyName: string | null;
}

/**
 * Pagos y cobros de obligaciones (02 §9). Un pago sale de una cuenta o de una caja y se imputa a
 * obligaciones de la misma contraparte y moneda; lo que no se imputa queda como anticipo y se
 * imputa después. La compensación aplica saldos a favor contra deudas sin mover dinero. Las
 * imputaciones no se borran: anular el pago revierte su dinero y desimputa.
 */
@Injectable()
export class FinancePaymentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly accounts: AccountsService,
    private readonly obligations: ObligationsService,
    private readonly bridge: FinanceBridge,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  create(input: CreateFinancePayment): Promise<FinancePaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertSupplier(tx, input.supplierId);
      const value = new D(input.amount);
      const allocated = this.total(input.allocations);
      if (allocated.gt(value)) throw invalid('allocations', 'exceeds_amount');
      const party: Party = {
        direction: input.direction,
        currency: input.currency,
        supplierId: input.supplierId,
        counterpartyName: input.supplierId ? null : input.counterpartyName,
      };
      const id = newId();
      const number = await nextNumber(tx, 'finance_payment', 'PG');
      const label = await this.partyLabel(tx, party);
      const description = `${input.direction === 'payable' ? 'Pago' : 'Cobro'} ${number} · ${label}`;
      // Pago: sale dinero (−). Cobro: entra (+).
      const signed = input.direction === 'payable' ? value.negated() : value;
      let movementId: string | null = null;
      let shiftId: string | null = null;
      let cashMovementId: string | null = null;
      if (input.method === 'account') {
        const m = await this.accounts.recordFromSource(
          tx,
          {
            accountId: input.accountId!,
            kind: input.direction === 'payable' ? 'obligation_payment' : 'collection',
            currency: input.currency,
            amount: signed,
            occurredOn: input.occurredOn,
            description,
            reference: input.reference,
            supplierId: party.supplierId,
            counterpartyName: party.counterpartyName,
            sourceType: 'finance_payment',
            sourceId: id,
          },
          ctx.memberId,
        );
        movementId = m.id;
      } else {
        const cash = await this.bridge.cash.record(tx, {
          registerId: input.registerId!,
          currency: input.currency,
          amount: signed,
          sourceId: id,
          note: description,
          reference: input.reference,
        });
        shiftId = cash.shiftId;
        cashMovementId = cash.movementId;
      }
      await tx.financePayment.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          direction: input.direction,
          method: input.method,
          status: 'recorded',
          supplierId: party.supplierId,
          counterpartyName: party.counterpartyName,
          accountId: input.method === 'account' ? input.accountId : null,
          movementId,
          shiftId,
          cashMovementId,
          currency: input.currency,
          amount: value,
          occurredOn: asDate(input.occurredOn),
          reference: input.reference,
          note: input.note,
          createdBy: ctx.memberId,
        },
      });
      await this.allocateAll(tx, id, party, input.allocations, 'allocations', ctx.memberId);
      const context = {
        number,
        direction: input.direction,
        method: input.method,
        counterparty: label,
        currency: input.currency,
        amount: amount(value, input.currency),
        applied: amount(allocated, input.currency),
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_payment.recorded',
        entityType: 'finance_payment',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financePaymentRecorded,
        entityType: 'finance_payment',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, id);
    });
  }

  /** Imputa el anticipo de un pago a obligaciones de la misma contraparte. */
  apply(id: string, input: ApplyFinancePayment): Promise<FinancePaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.lock(tx, id);
      assertVersion(p.version, input.version);
      if (p.status !== 'recorded' || p.method === 'compensation') {
        throw conflict('status', 'not_recorded');
      }
      const value = this.total(input.allocations);
      if (value.gt(p.amount.minus(p.appliedAmount))) throw invalid('allocations', 'exceeds_amount');
      await this.allocateAll(tx, id, p, input.allocations, 'allocations', ctx.memberId);
      await tx.financePayment.update({ where: { id }, data: { version: { increment: 1 } } });
      const context = { number: p.number, applied: amount(value, p.currency) };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_payment.applied',
        entityType: 'finance_payment',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financePaymentApplied,
        entityType: 'finance_payment',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, id);
    });
  }

  /** Aplica notas de crédito u otros saldos a favor contra deudas del mismo proveedor. */
  compensate(input: CreateCompensation): Promise<FinancePaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertSupplier(tx, input.supplierId);
      const payables = this.total(input.payables);
      if (!payables.eq(this.total(input.receivables))) throw invalid('receivables', 'unbalanced');
      const id = newId();
      const number = await nextNumber(tx, 'finance_payment', 'PG');
      await tx.financePayment.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          direction: 'payable',
          method: 'compensation',
          status: 'recorded',
          supplierId: input.supplierId,
          currency: input.currency,
          amount: payables,
          occurredOn: asDate(input.occurredOn),
          note: input.note,
          createdBy: ctx.memberId,
        },
      });
      const party = (direction: ObligationDirection): Party => ({
        direction,
        currency: input.currency,
        supplierId: input.supplierId,
        counterpartyName: null,
      });
      await this.allocateAll(tx, id, party('payable'), input.payables, 'payables', ctx.memberId);
      await this.allocateAll(
        tx,
        id,
        party('receivable'),
        input.receivables,
        'receivables',
        ctx.memberId,
        false,
      );
      const context = {
        number,
        method: 'compensation',
        currency: input.currency,
        amount: amount(payables, input.currency),
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_payment.compensated',
        entityType: 'finance_payment',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financePaymentRecorded,
        entityType: 'finance_payment',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, id);
    });
  }

  /** Revierte el dinero (cuenta o caja abierta) y desimputa. Las imputaciones quedan registradas. */
  cancel(id: string, reason: string, version: number): Promise<FinancePaymentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.lock(tx, id);
      assertVersion(p.version, version);
      if (p.status !== 'recorded') throw conflict('status', 'not_recorded');
      if (p.method === 'account' && p.movementId) {
        await this.accounts.reverseFromSource(tx, p.movementId, reason, ctx.memberId);
      } else if (p.method === 'cash' && p.cashMovementId) {
        await this.bridge.cash.reverse(tx, {
          movementId: p.cashMovementId,
          sourceId: p.id,
          note: `Anulación de ${p.number}: ${reason}`,
        });
      }
      for (const a of p.allocations) {
        await this.obligations.allocate(tx, a.obligationId, new D(a.amount).negated(), null);
      }
      await tx.financePayment.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: this.clock.now(),
          cancelledBy: ctx.memberId,
          cancelReason: reason,
          version: { increment: 1 },
        },
      });
      const context = { number: p.number, reason };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_payment.cancelled',
        entityType: 'finance_payment',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financePaymentCancelled,
        entityType: 'finance_payment',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, id);
    });
  }

  list(query: FinancePaymentQuery): Promise<FinancePaymentPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [
          { field: 'occurredOn', dir: 'desc', date: true },
          { field: 'createdAt', dir: 'desc', date: true },
        ],
        query.cursor,
        query.limit,
      );
      const rows = await tx.financePayment.findMany({
        where: {
          AND: [
            query.direction ? { direction: query.direction } : {},
            query.method ? { method: query.method } : {},
            query.status ? { status: query.status } : {},
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.currency ? { currency: query.currency } : {},
            query.from ? { occurredOn: { gte: asDate(query.from) } } : {},
            query.to ? { occurredOn: { lte: asDate(query.to) } } : {},
            page.where ?? {},
          ],
        },
        include: { allocations: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      let items = await this.dtos(tx, result.items);
      // El anticipo es calculado: se filtra sobre la página (aproximación suficiente).
      if (query.unapplied === 'true') items = items.filter((p) => Number(p.unapplied) > 0);
      return { items, nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<FinancePaymentDto> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  // ── Internos ─────────────────────────────────────────────────
  private async detailOf(tx: Tx, id: string): Promise<FinancePaymentDto> {
    const p = await tx.financePayment.findUnique({ where: { id }, include: { allocations: true } });
    if (!p) throw notFound();
    return (await this.dtos(tx, [p]))[0]!;
  }

  private async lock(tx: Tx, id: string): Promise<Row> {
    await tx.$executeRaw`SELECT id FROM finance_payment WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.financePayment.findUnique({ where: { id }, include: { allocations: true } });
    if (!p) throw notFound();
    return p;
  }

  private total(items: { amount: string }[]): Dec {
    return items.reduce((acc, a) => acc.plus(a.amount), ZERO);
  }

  private async assertSupplier(tx: Tx, supplierId: string | null) {
    if (!supplierId) return;
    const s = await tx.supplier.findUnique({ where: { id: supplierId } });
    if (!s) throw invalid('supplierId', 'not_found');
  }

  private async partyLabel(tx: Tx, party: Party) {
    const suppliers = await supplierMap(tx, [party.supplierId]);
    return counterpartyOf(party, suppliers).name;
  }

  /**
   * Imputa en orden de id (evita esperas cruzadas) y suma lo imputado al pago. En la compensación
   * el lado de los saldos a favor no suma: el importe del pago es lo que se canceló de deuda.
   */
  private async allocateAll(
    tx: Tx,
    paymentId: string,
    party: Party,
    items: { obligationId: string; amount: string }[],
    field: string,
    actor: string | null,
    countsAsApplied = true,
  ) {
    const sorted = items
      .map((a, index) => ({ ...a, index }))
      .sort((a, b) => a.obligationId.localeCompare(b.obligationId));
    for (const a of sorted) {
      const value = new D(a.amount);
      await this.obligations.allocate(tx, a.obligationId, value, {
        ...party,
        field: `${field}.${a.index}.obligationId`,
      });
      await tx.financeAllocation.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          paymentId,
          obligationId: a.obligationId,
          amount: value,
          createdBy: actor,
        },
      });
    }
    if (countsAsApplied && sorted.length) {
      await tx.financePayment.update({
        where: { id: paymentId },
        data: { appliedAmount: { increment: this.total(items) } },
      });
    }
  }

  private async dtos(tx: Tx, rows: Row[]): Promise<FinancePaymentDto[]> {
    const ctx = this.access.current();
    const obligationIds = [
      ...new Set(rows.flatMap((r) => r.allocations.map((a) => a.obligationId))),
    ];
    const [suppliers, accounts, movements, obligations, members, shifts] = await Promise.all([
      supplierMap(
        tx,
        rows.map((r) => r.supplierId),
      ),
      tx.financeAccount.findMany({
        where: { id: { in: rows.map((r) => r.accountId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
      tx.financeMovement.findMany({
        where: { id: { in: rows.map((r) => r.movementId).filter((x): x is string => !!x) } },
        select: { id: true, number: true },
      }),
      tx.financeObligation.findMany({
        where: { id: { in: obligationIds } },
        select: { id: true, number: true, direction: true, description: true },
      }),
      memberRefs(
        tx,
        rows.map((r) => r.createdBy),
      ),
      this.shiftsOf(
        tx,
        rows.map((r) => r.shiftId).filter((x): x is string => !!x),
      ),
    ]);
    const account = new Map(accounts.map((a) => [a.id, a]));
    const movement = new Map(movements.map((m) => [m.id, m]));
    const obligation = new Map(obligations.map((o) => [o.id, o]));
    const pay = this.access.has(ctx, 'finance.pay');
    return rows.map((r) => {
      const unapplied = r.method === 'compensation' ? ZERO : new D(r.amount).minus(r.appliedAmount);
      const recorded = r.status === 'recorded';
      return {
        id: r.id,
        number: r.number,
        direction: r.direction,
        method: r.method,
        status: r.status,
        counterparty: counterpartyOf(r, suppliers),
        account: r.accountId ? (account.get(r.accountId) ?? { id: r.accountId, name: '—' }) : null,
        shift: r.shiftId ? (shifts.get(r.shiftId) ?? null) : null,
        movement: r.movementId ? (movement.get(r.movementId) ?? null) : null,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        appliedAmount: amount(r.method === 'compensation' ? r.amount : r.appliedAmount, r.currency),
        unapplied: amount(unapplied, r.currency),
        occurredOn: day(r.occurredOn)!,
        reference: r.reference,
        note: r.note,
        allocations: r.allocations
          .slice()
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((a) => {
            const o = obligation.get(a.obligationId);
            return {
              id: a.id,
              amount: amount(a.amount, r.currency),
              createdAt: a.createdAt.toISOString(),
              obligation: o ?? {
                id: a.obligationId,
                number: '—',
                direction: r.direction,
                description: '',
              },
            };
          }),
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        cancelReason: r.cancelReason,
        can: {
          apply: pay && recorded && unapplied.gt(0),
          cancel: pay && recorded,
        },
        version: r.version,
      };
    });
  }

  private async shiftsOf(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map();
    try {
      return await this.bridge.cash.shifts(tx, ids);
    } catch {
      return new Map();
    }
  }
}
