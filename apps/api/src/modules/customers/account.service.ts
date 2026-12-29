import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type AccountAdjustment,
  type AccountEntryKind,
  type AccountPayment,
  type AccountPaymentResult,
  type AccountQuery,
  type AccountStatement,
  type CreditInfo,
  type CustomerBalance,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  amount,
  asDate,
  conflict,
  D,
  day,
  invalid,
  lockIdempotency,
  memberOf,
  memberRefs,
  nameOf,
  nextNumber,
  notFound,
  orgContext,
  today,
  ZERO,
} from '../ops/ops-common';
import { PaymentsService, type PaymentRow } from '../payments/payments.service';

type EntryRow = Prisma.CustomerAccountEntryGetPayload<object>;
type CustomerRow = Prisma.CustomerGetPayload<object>;

export interface EntryInput {
  customerId: string;
  kind: AccountEntryKind;
  side: 'debit' | 'credit';
  currency: string;
  amount: Prisma.Decimal | string;
  description: string;
  dueOn?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  branchId?: string | null;
}

/** Origen de los cobros de cuenta corriente en Pagos. */
export const ACCOUNT_SOURCE = 'customer_account';

/**
 * Cuenta corriente de clientes (02 §6). Los movimientos son inmutables: sólo baja su saldo abierto
 * al imputarse. Un haber (cobro, crédito, ajuste a favor) se imputa a los cargos indicados o a los
 * más antiguos; lo que sobra queda a favor y se imputa solo al próximo cargo.
 */
@Injectable()
export class AccountService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  onModuleInit(): void {
    // Una transferencia informada se acredita recién al verificarse.
    this.payments.onSettlement(ACCOUNT_SOURCE, async (tx, payment, outcome, reversed) => {
      if (outcome === 'confirmed') await this.creditPayment(tx, payment, null, payment.decidedBy);
      if (outcome !== 'reversed' || !payment.customerId || !reversed) return;
      // Un cobro reembolsado o perdido por contracargo vuelve a ser deuda del cliente.
      await this.post(
        tx,
        {
          customerId: payment.customerId,
          kind: 'adjustment',
          side: 'debit',
          currency: payment.currency,
          amount: reversed,
          description: `Reversión del pago ${payment.number}`,
          sourceType: 'payment_reversal',
          sourceId: payment.id,
          branchId: payment.branchId,
        },
        null,
      );
    });
  }

  // ── Por contrato (Ventas) ────────────────────────────────────
  /** Registra un movimiento y lo imputa contra los opuestos abiertos (FIFO). */
  async post(
    tx: Tx,
    input: EntryInput,
    actor: string | null,
    allocations: { entryId: string; amount: string }[] | null = null,
  ): Promise<EntryRow> {
    await this.lock(tx, input.customerId);
    const entry = await tx.customerAccountEntry.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        customerId: input.customerId,
        number: await nextNumber(tx, 'account_entry', 'CC'),
        kind: input.kind,
        side: input.side,
        currency: input.currency,
        amount: input.amount,
        openAmount: input.amount,
        issuedOn: asDate(today()),
        dueOn: input.dueOn ? asDate(input.dueOn) : null,
        description: input.description,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        branchId: input.branchId ?? null,
        createdBy: actor,
      },
    });
    await this.allocate(tx, entry, actor, allocations);
    return entry;
  }

  /**
   * Situación de crédito del cliente en la moneda base: habilitado, deuda vencida y límite. El
   * resultado `blocked` dice por qué no se le puede vender a crédito sin excepción.
   */
  async creditInfo(
    tx: Tx,
    customer: CustomerRow,
    extra: Prisma.Decimal = ZERO,
  ): Promise<CreditInfo> {
    const { baseCurrency } = await orgContext(tx);
    const balance = (await this.balancesOf(tx, [customer.id])).get(customer.id) ?? [];
    const base = balance.find((b) => b.currency === baseCurrency);
    const owed = new D(base?.balance ?? 0);
    const overdue = new D(base?.overdue ?? 0);
    const limit = customer.creditLimit;
    const available = limit ? limit.minus(owed) : null;
    const blocked: CreditInfo['blocked'] = !customer.creditEnabled
      ? 'disabled'
      : customer.blockOnOverdue && overdue.gt(0)
        ? 'overdue'
        : available && available.lt(extra)
          ? 'limit'
          : null;
    const currency = baseCurrency ?? 'ARS';
    return {
      enabled: customer.creditEnabled,
      limit: limit ? amount(limit, currency) : null,
      balance: amount(owed, currency),
      overdue: amount(overdue, currency),
      available: available ? amount(available, currency) : null,
      blocked,
    };
  }

  /** Saldo y vencido por moneda de cada cliente. */
  async balancesOf(tx: Tx, customerIds: string[]): Promise<Map<string, CustomerBalance[]>> {
    const ids = [...new Set(customerIds)];
    if (!ids.length) return new Map();
    const rows = await tx.$queryRaw<
      { customer_id: string; currency: string; balance: string; overdue: string }[]
    >`
      SELECT customer_id, currency,
        SUM(CASE WHEN side = 'debit' THEN open_amount ELSE -open_amount END)::text AS balance,
        SUM(CASE WHEN side = 'debit' AND due_on < CURRENT_DATE THEN open_amount ELSE 0 END)::text AS overdue
      FROM customer_account_entry
      WHERE customer_id = ANY(${ids}::uuid[]) AND open_amount > 0
      GROUP BY customer_id, currency`;
    const out = new Map<string, CustomerBalance[]>();
    for (const r of rows) {
      const list = out.get(r.customer_id) ?? [];
      list.push({
        currency: r.currency,
        balance: amount(r.balance, r.currency),
        overdue: amount(r.overdue, r.currency),
      });
      out.set(r.customer_id, list);
    }
    return out;
  }

  /** Bloqueo por cliente: las imputaciones concurrentes no se pisan. */
  private async lock(tx: Tx, customerId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'account:' + customerId}, 0))`;
  }

  private async allocate(
    tx: Tx,
    entry: EntryRow,
    actor: string | null,
    requested: { entryId: string; amount: string }[] | null,
  ) {
    const opposite = entry.side === 'debit' ? 'credit' : 'debit';
    let left = entry.amount;
    const targets: { row: EntryRow; max: Prisma.Decimal }[] = [];
    if (requested && entry.side === 'credit') {
      for (const [i, r] of requested.entries()) {
        const row = await tx.customerAccountEntry.findUnique({ where: { id: r.entryId } });
        if (!row || row.customerId !== entry.customerId || row.side !== 'debit') {
          throw invalid(`allocations.${i}.entryId`, 'not_found');
        }
        if (row.currency !== entry.currency) throw invalid(`allocations.${i}.entryId`, 'currency');
        if (new D(r.amount).gt(row.openAmount)) throw invalid(`allocations.${i}.amount`, 'exceeds');
        targets.push({ row, max: new D(r.amount) });
      }
    } else {
      const rows = await tx.customerAccountEntry.findMany({
        where: {
          customerId: entry.customerId,
          currency: entry.currency,
          side: opposite,
          openAmount: { gt: 0 },
          id: { not: entry.id },
        },
        orderBy: [
          { dueOn: { sort: 'asc', nulls: 'last' } },
          { issuedOn: 'asc' },
          { number: 'asc' },
        ],
      });
      for (const row of rows) targets.push({ row, max: row.openAmount });
    }
    for (const t of targets) {
      if (left.lte(0)) break;
      const take = Prisma.Decimal.min(left, t.max, t.row.openAmount);
      if (take.lte(0)) continue;
      await tx.customerAccountAllocation.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          customerId: entry.customerId,
          debitEntryId: entry.side === 'debit' ? entry.id : t.row.id,
          creditEntryId: entry.side === 'credit' ? entry.id : t.row.id,
          amount: take,
          createdBy: actor,
        },
      });
      await tx.customerAccountEntry.update({
        where: { id: t.row.id },
        data: { openAmount: { decrement: take } },
      });
      left = left.minus(take);
    }
    if (!left.eq(entry.amount)) {
      await tx.customerAccountEntry.update({ where: { id: entry.id }, data: { openAmount: left } });
    }
  }

  private async creditPayment(
    tx: Tx,
    p: PaymentRow,
    allocations: { entryId: string; amount: string }[] | null,
    actor: string | null,
  ): Promise<EntryRow> {
    return this.post(
      tx,
      {
        customerId: p.customerId!,
        kind: 'payment',
        side: 'credit',
        currency: p.currency,
        amount: p.amount,
        description: `Cobro ${p.number}`,
        sourceType: 'payment',
        sourceId: p.id,
        branchId: p.branchId,
      },
      actor,
      allocations,
    );
  }

  // ── Cobros y ajustes ─────────────────────────────────────────
  collect(customerId: string, input: AccountPayment): Promise<AccountPaymentResult> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const customer = await this.customer(tx, customerId);
      const branchId = await this.branchFor(tx, ctx, input.registerId, input.branchId);
      // Reintento: los pagos ya registrados con esta clave.
      const prior = await tx.auditLog.findFirst({
        where: {
          action: 'customer_account.payment_recorded',
          entityId: customerId,
          context: { path: ['idempotencyKey'], equals: input.idempotencyKey },
        },
      });
      if (prior) throw conflict('idempotencyKey', 'already_processed');
      const payments = await this.payments.record(tx, ctx, {
        direction: 'inbound',
        payments: input.payments,
        currency: input.currency,
        sourceType: ACCOUNT_SOURCE,
        sourceId: customer.id,
        customerId: customer.id,
        branchId,
        registerId: input.registerId,
        cashKind: 'account_payment',
      });
      const entries: EntryRow[] = [];
      let pendingAllocations = input.allocations;
      for (const p of payments.filter((x) => x.status === 'confirmed')) {
        // Las imputaciones pedidas se aplican con el primer pago; el resto, FIFO.
        entries.push(await this.creditPayment(tx, p, pendingAllocations, ctx.memberId));
        pendingAllocations = null;
      }
      const fresh = entries.length
        ? await tx.customerAccountEntry.findMany({
            where: { id: { in: entries.map((e) => e.id) } },
          })
        : [];
      const total = fresh.reduce((a, e) => a.plus(e.amount), ZERO);
      const unallocated = fresh.reduce((a, e) => a.plus(e.openAmount), ZERO);
      const context = {
        idempotencyKey: input.idempotencyKey,
        currency: input.currency,
        amount: amount(
          payments.reduce((a, p) => a.plus(p.amount), ZERO),
          input.currency,
        ),
        payments: payments.map((p) => p.number),
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'customer_account.payment_recorded',
        entityType: 'customer',
        entityId: customer.id,
        branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.accountPaymentRecorded,
        entityType: 'customer',
        entityId: customer.id,
        payload: context,
      });
      return {
        entries: fresh.map((e) => ({ id: e.id, number: e.number })),
        payments: payments.map((p) => ({ id: p.id, number: p.number, status: p.status })),
        allocated: amount(total.minus(unallocated), input.currency),
        unallocated: amount(unallocated, input.currency),
      };
    });
  }

  adjust(customerId: string, input: AccountAdjustment): Promise<AccountStatement> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await lockIdempotency(tx, input.idempotencyKey);
      const customer = await this.customer(tx, customerId);
      const prior = await tx.customerAccountEntry.findFirst({
        where: { customerId, sourceType: 'adjustment', sourceId: input.idempotencyKey },
      });
      if (!prior) {
        const entry = await this.post(
          tx,
          {
            customerId,
            kind: 'adjustment',
            side: input.side,
            currency: input.currency,
            amount: input.amount,
            description: input.reason,
            sourceType: 'adjustment',
            // La clave de idempotencia identifica el ajuste: un reintento no lo duplica.
            sourceId: input.idempotencyKey,
          },
          ctx.memberId,
        );
        const context = {
          number: entry.number,
          side: input.side,
          amount: input.amount,
          currency: input.currency,
          reason: input.reason,
          exception: 'customers.credit.exception',
        };
        await this.audit.record(tx, {
          category: 'operations',
          action: 'customer_account.adjusted',
          entityType: 'customer',
          entityId: customerId,
          context,
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.accountAdjusted,
          entityType: 'customer',
          entityId: customerId,
          payload: context,
        });
      }
      return this.statementOf(tx, ctx, customer, {});
    });
  }

  private async branchFor(
    tx: Tx,
    ctx: AccessContext,
    registerId: string | null,
    branchId: string | null,
  ): Promise<string> {
    if (registerId) {
      const r = await tx.cashRegister.findUnique({ where: { id: registerId } });
      if (!r) throw invalid('registerId', 'not_found');
      return r.branchId;
    }
    const id = branchId ?? ctx.defaultBranchId ?? ctx.branchIds[0];
    if (!id) throw invalid('branchId', 'required');
    return id;
  }

  // ── Estado de cuenta ─────────────────────────────────────────
  statement(customerId: string, query: AccountQuery): Promise<AccountStatement> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const customer = await this.customer(tx, customerId, true);
      return this.statementOf(tx, ctx, customer, query);
    });
  }

  private async statementOf(
    tx: Tx,
    ctx: AccessContext,
    customer: CustomerRow,
    query: AccountQuery,
  ): Promise<AccountStatement> {
    const rows = await tx.customerAccountEntry.findMany({
      where: {
        customerId: customer.id,
        ...(query.currency ? { currency: query.currency } : {}),
      },
      orderBy: [{ issuedOn: 'asc' }, { number: 'asc' }],
      take: 2000,
    });
    const allocations = rows.length
      ? await tx.customerAccountAllocation.findMany({
          where: {
            OR: [
              { debitEntryId: { in: rows.map((r) => r.id) } },
              { creditEntryId: { in: rows.map((r) => r.id) } },
            ],
          },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const numbers = new Map(rows.map((r) => [r.id, r.number]));
    const members = await memberRefs(
      tx,
      rows.map((r) => r.createdBy),
    );
    const sources = await this.sourceNumbers(tx, rows);
    const running = new Map<string, Prisma.Decimal>();
    const now = today();
    const entries = rows.map((r) => {
      const prev = running.get(r.currency) ?? ZERO;
      const next = r.side === 'debit' ? prev.plus(r.amount) : prev.minus(r.amount);
      running.set(r.currency, next);
      return {
        id: r.id,
        number: r.number,
        kind: r.kind,
        side: r.side as 'debit' | 'credit',
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        openAmount: amount(r.openAmount, r.currency),
        issuedOn: day(r.issuedOn)!,
        dueOn: day(r.dueOn),
        overdue: r.side === 'debit' && r.openAmount.gt(0) && !!r.dueOn && day(r.dueOn)! < now,
        description: r.description,
        source:
          r.sourceType && r.sourceId
            ? { type: r.sourceType, id: r.sourceId, number: sources.get(r.sourceId) ?? null }
            : null,
        runningBalance: amount(next, r.currency),
        allocations: allocations
          .filter((a) => a.debitEntryId === r.id || a.creditEntryId === r.id)
          .map((a) => {
            const other = a.debitEntryId === r.id ? a.creditEntryId : a.debitEntryId;
            return {
              entryId: other,
              number: numbers.get(other) ?? '—',
              amount: amount(a.amount, r.currency),
              createdAt: a.createdAt.toISOString(),
            };
          }),
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
      };
    });
    const filtered = entries.filter(
      (e) =>
        (query.open !== 'true' || new D(e.openAmount).gt(0)) &&
        (!query.from || e.issuedOn >= query.from) &&
        (!query.to || e.issuedOn <= query.to),
    );
    const balances = (await this.balancesOf(tx, [customer.id])).get(customer.id) ?? [];
    return {
      customer: { id: customer.id, name: nameOf(customer) },
      balances,
      entries: filtered.reverse(),
      can: {
        collect: this.access.has(ctx, 'cash.operate') || this.access.has(ctx, 'payments.view'),
        adjust: this.access.has(ctx, 'customers.credit.exception'),
      },
    };
  }

  private async sourceNumbers(tx: Tx, rows: EntryRow[]) {
    const of = (t: string) =>
      rows.filter((r) => r.sourceType === t && r.sourceId).map((r) => r.sourceId!);
    const [sales, returns, payments] = await Promise.all([
      tx.sale.findMany({ where: { id: { in: of('sale') } }, select: { id: true, number: true } }),
      tx.saleReturn.findMany({
        where: { id: { in: of('sale_return') } },
        select: { id: true, number: true },
      }),
      tx.paymentTransaction.findMany({
        where: { id: { in: of('payment') } },
        select: { id: true, number: true },
      }),
    ]);
    return new Map<string, string | null>([
      ...sales.map((s) => [s.id, s.number] as [string, string | null]),
      ...returns.map((r) => [r.id, r.number] as [string, string | null]),
      ...payments.map((p) => [p.id, p.number] as [string, string | null]),
    ]);
  }

  private async customer(tx: Tx, id: string, allowInactive = false): Promise<CustomerRow> {
    const c = await tx.customer.findUnique({ where: { id } });
    if (!c) throw notFound();
    if (!allowInactive && c.mergedIntoId) throw conflict('customerId', 'merged');
    return c;
  }
}
