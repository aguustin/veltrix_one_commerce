import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CreateFinanceAccount,
  type CreateFinanceMovement,
  type CreateFinanceTransfer,
  type FinanceAccountDto,
  type FinanceAccountList,
  type FinanceAccountOptions,
  type FinanceMovementDto,
  type FinanceMovementKind,
  type FinanceMovementPage,
  type FinanceMovementQuery,
  type UpdateFinanceAccount,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  amount,
  asDate,
  assertVersion,
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  orgContext,
  ZERO,
  type Dec,
} from '../ops/ops-common';
import { counterpartyOf, linkStatementLine, supplierMap } from './finance-common';

type AccountRow = Prisma.FinanceAccountGetPayload<object>;
type MovementRow = Prisma.FinanceMovementGetPayload<object>;

/** Lo que otro módulo (o Finanzas) necesita para registrar un movimiento de una cuenta. */
export interface MovementInput {
  accountId: string;
  kind: FinanceMovementKind;
  currency: string;
  /** Con signo: positivo entra, negativo sale. */
  amount: Dec;
  occurredOn: string;
  description: string;
  reference?: string | null;
  categoryId?: string | null;
  supplierId?: string | null;
  counterpartyName?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  groupId?: string | null;
  /** Campo del formulario al que se atribuyen los errores de cuenta. */
  field?: string;
}

/** Movimientos que se registran o revierten desde Finanzas (los demás, desde su operación). */
const OWN_KINDS: FinanceMovementKind[] = [
  'opening',
  'income',
  'bank_fee',
  'adjustment',
  'transfer_in',
  'transfer_out',
];

/**
 * Cuentas y movimientos de Finanzas (02 §9). El saldo surge de los movimientos y nunca se edita;
 * un movimiento no se modifica ni se borra (lo impide la base): se revierte con otro.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Contrato para otros módulos (dentro de su transacción) ───
  async recordFromSource(tx: Tx, input: MovementInput, actor: string | null): Promise<MovementRow> {
    const field = input.field ?? 'accountId';
    const account = await tx.financeAccount.findUnique({ where: { id: input.accountId } });
    if (!account) throw invalid(field, 'not_found');
    if (!account.isActive) throw invalid(field, 'inactive');
    if (account.currency !== input.currency) throw invalid(field, 'currency_mismatch');
    if (input.amount.isZero()) throw invalid('amount', 'invalid_money');
    const id = newId();
    const number = await nextNumber(tx, 'finance_movement', 'MF');
    const row = await tx.financeMovement.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        accountId: account.id,
        kind: input.kind,
        currency: input.currency,
        amount: input.amount,
        occurredOn: asDate(input.occurredOn),
        description: input.description.slice(0, 300),
        reference: input.reference ?? null,
        categoryId: input.categoryId ?? null,
        supplierId: input.supplierId ?? null,
        counterpartyName: input.counterpartyName ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        groupId: input.groupId ?? null,
        createdBy: actor,
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.financeMovementRecorded,
      entityType: 'finance_movement',
      entityId: id,
      payload: {
        number,
        accountId: account.id,
        kind: input.kind,
        currency: input.currency,
        amount: input.amount.toFixed(),
        ...(input.sourceType ? { source: { type: input.sourceType, id: input.sourceId } } : {}),
      },
    });
    return row;
  }

  /** Revierte un movimiento con otro de signo contrario. Un movimiento se revierte una sola vez. */
  async reverseFromSource(
    tx: Tx,
    movementId: string,
    reason: string,
    actor: string | null,
  ): Promise<MovementRow> {
    await tx.$executeRaw`SELECT id FROM finance_movement WHERE id = ${movementId}::uuid FOR UPDATE`;
    const m = await tx.financeMovement.findUnique({ where: { id: movementId } });
    if (!m) throw notFound();
    if (m.kind === 'reversal') throw conflict('kind', 'not_reversible');
    const done = await tx.financeMovement.findFirst({ where: { reversalOfId: m.id } });
    if (done) throw conflict('status', 'already_reversed');
    const id = newId();
    const number = await nextNumber(tx, 'finance_movement', 'MF');
    const row = await tx.financeMovement.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        accountId: m.accountId,
        kind: 'reversal',
        currency: m.currency,
        amount: new D(m.amount).negated(),
        occurredOn: asDate(await this.today(tx)),
        description: `Reversión de ${m.number}: ${reason}`.slice(0, 300),
        reference: m.reference,
        categoryId: m.categoryId,
        supplierId: m.supplierId,
        counterpartyName: m.counterpartyName,
        sourceType: m.sourceType,
        sourceId: m.sourceId,
        groupId: m.groupId,
        reversalOfId: m.id,
        createdBy: actor,
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.financeMovementReversed,
      entityType: 'finance_movement',
      entityId: m.id,
      payload: { number: m.number, reversal: number, reason },
    });
    return row;
  }

  /** Saldo de una cuenta. */
  async balanceOf(tx: Tx, accountId: string): Promise<Dec> {
    const r = await tx.financeMovement.aggregate({ where: { accountId }, _sum: { amount: true } });
    return new D(r._sum.amount ?? 0);
  }

  async today(tx: Tx) {
    const { timezone } = await orgContext(tx);
    return localDate(this.clock.now(), timezone);
  }

  // ── Cuentas ──────────────────────────────────────────────────
  list(): Promise<FinanceAccountList> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.financeAccount.findMany({
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      });
      return { items: await this.accountDtos(tx, rows) };
    });
  }

  options(): Promise<FinanceAccountOptions> {
    return this.tenantDb.run(async (tx) => ({
      items: await tx.financeAccount.findMany({
        where: { isActive: true },
        select: { id: true, name: true, kind: true, currency: true },
        orderBy: { name: 'asc' },
      }),
    }));
  }

  createAccount(input: CreateFinanceAccount): Promise<FinanceAccountDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const clash = await tx.financeAccount.findFirst({ where: { name: input.name } });
      if (clash) throw conflict('name', 'duplicate');
      if (input.branchId) await this.assertBranch(tx, input.branchId);
      const id = newId();
      const row = await tx.financeAccount.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          kind: input.kind,
          bankName: input.bankName,
          identifier: input.identifier,
          currency: input.currency,
          branchId: input.branchId,
          createdBy: ctx.memberId,
        },
      });
      const opening = new D(input.openingBalance);
      if (!opening.isZero()) {
        await this.recordFromSource(
          tx,
          {
            accountId: id,
            kind: 'opening',
            currency: input.currency,
            amount: opening,
            occurredOn: input.openingOn,
            description: 'Saldo inicial',
          },
          ctx.memberId,
        );
      }
      await this.accountEvent(tx, 'finance_account.created', row, {
        openingBalance: amount(opening, input.currency),
      });
      return (await this.accountDtos(tx, [row]))[0]!;
    });
  }

  updateAccount(id: string, input: UpdateFinanceAccount): Promise<FinanceAccountDto> {
    return this.tenantDb.run(async (tx) => {
      const a = await tx.financeAccount.findUnique({ where: { id } });
      if (!a) throw notFound();
      assertVersion(a.version, input.version);
      if (input.name.toLowerCase() !== a.name.toLowerCase()) {
        const clash = await tx.financeAccount.findFirst({
          where: { name: input.name, id: { not: id } },
        });
        if (clash) throw conflict('name', 'duplicate');
      }
      if (input.branchId) await this.assertBranch(tx, input.branchId);
      // Una cuenta con saldo no se desactiva: primero hay que transferirlo.
      if (a.isActive && !input.isActive && !(await this.balanceOf(tx, id)).isZero()) {
        throw conflict('isActive', 'has_balance');
      }
      const row = await tx.financeAccount.update({
        where: { id },
        data: {
          name: input.name,
          bankName: input.bankName,
          identifier: input.identifier,
          branchId: input.branchId,
          isActive: input.isActive,
          version: { increment: 1 },
        },
      });
      await this.accountEvent(tx, 'finance_account.updated', row, { isActive: row.isActive });
      return (await this.accountDtos(tx, [row]))[0]!;
    });
  }

  private async assertBranch(tx: Tx, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId } });
    if (!b) throw invalid('branchId', 'not_found');
  }

  private async accountEvent(
    tx: Tx,
    action: string,
    a: AccountRow,
    extra: Prisma.InputJsonObject = {},
  ) {
    const context = { name: a.name, kind: a.kind, currency: a.currency, ...extra };
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'finance_account',
      entityId: a.id,
      branchId: a.branchId,
      context,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.financeAccountChanged,
      entityType: 'finance_account',
      entityId: a.id,
      payload: context,
    });
  }

  private async accountDtos(tx: Tx, rows: AccountRow[]): Promise<FinanceAccountDto[]> {
    const ids = rows.map((r) => r.id);
    const where = { accountId: { in: ids } };
    const [totals, reconciled, pending, branches] = await Promise.all([
      tx.financeMovement.groupBy({
        by: ['accountId'],
        where,
        _sum: { amount: true },
        _max: { occurredOn: true },
      }),
      tx.financeMovement.groupBy({
        by: ['accountId'],
        where: { ...where, reconciledAt: { not: null } },
        _sum: { amount: true },
      }),
      tx.financeMovement.groupBy({
        by: ['accountId'],
        where: { ...where, reconciledAt: null },
        _count: { _all: true },
      }),
      branchRefs(
        tx,
        rows.map((r) => r.branchId).filter((x): x is string => !!x),
      ),
    ]);
    const total = new Map(totals.map((t) => [t.accountId, t]));
    const rec = new Map(reconciled.map((t) => [t.accountId, new D(t._sum.amount ?? 0)]));
    const open = new Map(pending.map((t) => [t.accountId, t._count._all]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      bankName: r.bankName,
      identifier: r.identifier,
      currency: r.currency,
      branch: r.branchId ? (branches.get(r.branchId) ?? { id: r.branchId, name: '—' }) : null,
      isActive: r.isActive,
      balance: amount(new D(total.get(r.id)?._sum.amount ?? 0), r.currency),
      reconciledBalance: amount(rec.get(r.id) ?? ZERO, r.currency),
      unreconciled: open.get(r.id) ?? 0,
      lastMovementOn: day(total.get(r.id)?._max.occurredOn ?? null),
      version: r.version,
    }));
  }

  // ── Movimientos ──────────────────────────────────────────────
  movements(query: FinanceMovementQuery): Promise<FinanceMovementPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [
          { field: 'occurredOn', dir: 'desc', date: true },
          { field: 'createdAt', dir: 'desc', date: true },
        ],
        query.cursor,
        query.limit,
      );
      const rows = await tx.financeMovement.findMany({
        where: {
          AND: [
            query.accountId ? { accountId: query.accountId } : {},
            query.kind ? { kind: query.kind } : {},
            query.categoryId ? { categoryId: query.categoryId } : {},
            query.reconciled === 'true' ? { reconciledAt: { not: null } } : {},
            query.reconciled === 'false' ? { reconciledAt: null } : {},
            query.from ? { occurredOn: { gte: asDate(query.from) } } : {},
            query.to ? { occurredOn: { lte: asDate(query.to) } } : {},
            query.q
              ? {
                  OR: [
                    { number: { contains: query.q, mode: 'insensitive' } },
                    { description: { contains: query.q, mode: 'insensitive' } },
                    { reference: { contains: query.q, mode: 'insensitive' } },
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
      return { items: await this.movementDtos(tx, result.items), nextCursor: result.nextCursor };
    });
  }

  movement(id: string): Promise<FinanceMovementDto> {
    return this.tenantDb.run(async (tx) => {
      const m = await tx.financeMovement.findUnique({ where: { id } });
      if (!m) throw notFound();
      return (await this.movementDtos(tx, [m]))[0]!;
    });
  }

  /** Ingreso extraordinario, comisión o gasto bancario, o ajuste. */
  createMovement(input: CreateFinanceMovement): Promise<FinanceMovementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const account = await tx.financeAccount.findUnique({ where: { id: input.accountId } });
      if (!account) throw invalid('accountId', 'not_found');
      if (input.categoryId) {
        const c = await tx.financeExpenseCategory.findUnique({ where: { id: input.categoryId } });
        const kind = input.kind === 'income' ? 'income' : 'expense';
        if (!c || !c.isActive || c.kind !== kind) throw invalid('categoryId', 'not_found');
      }
      if (input.supplierId) {
        const s = await tx.supplier.findUnique({ where: { id: input.supplierId } });
        if (!s) throw invalid('supplierId', 'not_found');
      }
      const value = new D(input.amount);
      const row = await this.recordFromSource(
        tx,
        {
          accountId: account.id,
          kind: input.kind,
          currency: account.currency,
          amount: input.kind === 'bank_fee' ? value.negated() : value,
          occurredOn: input.occurredOn,
          description: input.description,
          reference: input.reference,
          categoryId: input.categoryId,
          supplierId: input.supplierId,
          counterpartyName: input.counterpartyName,
          sourceType: input.statementLineId ? 'finance_statement_line' : null,
          sourceId: input.statementLineId,
        },
        ctx.memberId,
      );
      if (input.statementLineId) {
        await linkStatementLine(tx, input.statementLineId, row.id, ctx.memberId, this.clock.now());
      }
      await this.audit.record(tx, {
        category: 'operations',
        action: `finance_movement.${input.kind}`,
        entityType: 'finance_movement',
        entityId: row.id,
        branchId: account.branchId,
        context: {
          number: row.number,
          account: account.name,
          amount: amount(row.amount, row.currency),
          currency: row.currency,
          description: input.description,
        },
      });
      const fresh = await tx.financeMovement.findUnique({ where: { id: row.id } });
      return (await this.movementDtos(tx, [fresh!]))[0]!;
    });
  }

  /** Revierte un movimiento propio de Finanzas (los demás se revierten desde su operación). */
  reverse(id: string, reason: string): Promise<FinanceMovementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const m = await tx.financeMovement.findUnique({ where: { id } });
      if (!m) throw notFound();
      if (
        !OWN_KINDS.includes(m.kind) ||
        (m.sourceType && m.sourceType !== 'finance_statement_line')
      ) {
        throw conflict('kind', 'reverse_from_source');
      }
      const transfer = m.kind === 'transfer_in' || m.kind === 'transfer_out';
      const needed = transfer ? 'finance.pay' : 'finance.manage';
      if (!this.access.has(ctx, needed)) throw new AppError(ErrorCode.forbidden, needed);
      // Una transferencia se revierte entera: los dos movimientos.
      const legs = transfer
        ? await tx.financeMovement.findMany({
            where: { groupId: m.groupId, kind: { in: ['transfer_in', 'transfer_out'] } },
            orderBy: { amount: 'asc' },
          })
        : [m];
      for (const leg of legs) await this.reverseFromSource(tx, leg.id, reason, ctx.memberId);
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_movement.reversed',
        entityType: 'finance_movement',
        entityId: m.id,
        context: { number: m.number, legs: legs.map((l) => l.number), reason },
      });
      const fresh = await tx.financeMovement.findUnique({ where: { id } });
      return (await this.movementDtos(tx, [fresh!]))[0]!;
    });
  }

  /** Transferencia entre cuentas: dos movimientos relacionados, no un ingreso y un gasto. */
  transfer(input: CreateFinanceTransfer): Promise<FinanceMovementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const [from, to] = await Promise.all([
        tx.financeAccount.findUnique({ where: { id: input.fromAccountId } }),
        tx.financeAccount.findUnique({ where: { id: input.toAccountId } }),
      ]);
      if (!from) throw invalid('fromAccountId', 'not_found');
      if (!to) throw invalid('toAccountId', 'not_found');
      const sent = new D(input.amount);
      const sameCurrency = from.currency === to.currency;
      if (!sameCurrency && !input.toAmount) throw invalid('toAmount', 'required');
      const received = sameCurrency ? sent : new D(input.toAmount!);
      const groupId = newId();
      const description =
        input.description ?? (sameCurrency ? 'Transferencia entre cuentas' : 'Cambio de moneda');
      const out = await this.recordFromSource(
        tx,
        {
          accountId: from.id,
          kind: 'transfer_out',
          currency: from.currency,
          amount: sent.negated(),
          occurredOn: input.occurredOn,
          description: `${description} → ${to.name}`,
          reference: input.reference,
          groupId,
          field: 'fromAccountId',
        },
        ctx.memberId,
      );
      const inbound = await this.recordFromSource(
        tx,
        {
          accountId: to.id,
          kind: 'transfer_in',
          currency: to.currency,
          amount: received,
          occurredOn: input.occurredOn,
          description: `${description} ← ${from.name}`,
          reference: input.reference,
          groupId,
          field: 'toAccountId',
        },
        ctx.memberId,
      );
      const context = {
        from: from.name,
        to: to.name,
        sent: amount(sent, from.currency),
        received: amount(received, to.currency),
        fromCurrency: from.currency,
        toCurrency: to.currency,
        numbers: [out.number, inbound.number],
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_transfer.recorded',
        entityType: 'finance_movement',
        entityId: out.id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financeTransferRecorded,
        entityType: 'finance_movement',
        entityId: out.id,
        payload: { groupId, ...context },
      });
      return (await this.movementDtos(tx, [out]))[0]!;
    });
  }

  /** Concilia (o desconcilia) a mano un movimiento que no está en un extracto. */
  reconcile(id: string, reconciled: boolean): Promise<FinanceMovementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM finance_movement WHERE id = ${id}::uuid FOR UPDATE`;
      const m = await tx.financeMovement.findUnique({ where: { id } });
      if (!m) throw notFound();
      if (m.statementLineId) throw conflict('statement', 'in_statement');
      if (!!m.reconciledAt === reconciled) throw conflict('reconciled', 'unchanged');
      const row = await tx.financeMovement.update({
        where: { id },
        data: reconciled
          ? { reconciledAt: this.clock.now(), reconciledBy: ctx.memberId }
          : { reconciledAt: null, reconciledBy: null },
      });
      await this.audit.record(tx, {
        category: 'operations',
        action: reconciled ? 'finance_movement.reconciled' : 'finance_movement.unreconciled',
        entityType: 'finance_movement',
        entityId: id,
        context: { number: m.number },
      });
      return (await this.movementDtos(tx, [row]))[0]!;
    });
  }

  async movementDtos(tx: Tx, rows: MovementRow[]): Promise<FinanceMovementDto[]> {
    const ctx = this.access.current();
    const ids = rows.map((r) => r.id);
    const groupIds = [...new Set(rows.map((r) => r.groupId).filter((x): x is string => !!x))];
    const of = (type: string) => rows.filter((r) => r.sourceType === type).map((r) => r.sourceId!);
    const lineIds = rows.map((r) => r.statementLineId).filter((x): x is string => !!x);
    const [accounts, categories, suppliers, members, pairs, reversals, originals, lines] =
      await Promise.all([
        tx.financeAccount.findMany({
          where: { id: { in: [...new Set(rows.map((r) => r.accountId))] } },
          select: { id: true, name: true, currency: true },
        }),
        tx.financeExpenseCategory.findMany({
          where: { id: { in: rows.map((r) => r.categoryId).filter((x): x is string => !!x) } },
          select: { id: true, name: true },
        }),
        supplierMap(
          tx,
          rows.map((r) => r.supplierId),
        ),
        memberRefs(
          tx,
          rows.map((r) => r.createdBy),
        ),
        groupIds.length
          ? tx.financeMovement.findMany({
              where: {
                groupId: { in: groupIds },
                kind: { in: ['transfer_in', 'transfer_out'] },
              },
              select: { id: true, number: true, accountId: true, groupId: true },
            })
          : [],
        tx.financeMovement.findMany({
          where: { reversalOfId: { in: ids } },
          select: { id: true, number: true, reversalOfId: true },
        }),
        tx.financeMovement.findMany({
          where: { id: { in: rows.map((r) => r.reversalOfId).filter((x): x is string => !!x) } },
          select: { id: true, number: true },
        }),
        tx.financeStatementLine.findMany({
          where: { id: { in: lineIds } },
          select: { id: true, statement: { select: { id: true, number: true } } },
        }),
      ]);
    const sources = await this.sourceNumbers(tx, {
      expenses: of('finance_expense'),
      payments: of('finance_payment'),
      credits: of('payment_settlement_credit'),
      cash: of('cash_movement'),
      lines: of('finance_statement_line'),
    });
    const pairAccounts = await tx.financeAccount.findMany({
      where: { id: { in: [...new Set(pairs.map((p) => p.accountId))] } },
      select: { id: true, name: true },
    });
    const account = new Map(accounts.map((a) => [a.id, a]));
    const pairAccount = new Map(pairAccounts.map((a) => [a.id, a]));
    const category = new Map(categories.map((c) => [c.id, c]));
    const reversedBy = new Map(reversals.map((r) => [r.reversalOfId!, r]));
    const original = new Map(originals.map((o) => [o.id, o]));
    const line = new Map(lines.map((l) => [l.id, l]));
    const reconcile = this.access.has(ctx, 'finance.reconcile');
    const manage = this.access.has(ctx, 'finance.manage');
    const pay = this.access.has(ctx, 'finance.pay');
    return rows.map((r) => {
      const a = account.get(r.accountId);
      const pair =
        r.kind === 'transfer_in' || r.kind === 'transfer_out'
          ? pairs.find((p) => p.groupId === r.groupId && p.id !== r.id)
          : undefined;
      const rev = reversedBy.get(r.id);
      const l = r.statementLineId ? line.get(r.statementLineId) : undefined;
      const own =
        OWN_KINDS.includes(r.kind) && (!r.sourceType || r.sourceType === 'finance_statement_line');
      const transfer = r.kind === 'transfer_in' || r.kind === 'transfer_out';
      return {
        id: r.id,
        number: r.number,
        account: a ?? { id: r.accountId, name: '—', currency: r.currency },
        kind: r.kind,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        occurredOn: day(r.occurredOn)!,
        description: r.description,
        reference: r.reference,
        category: r.categoryId ? (category.get(r.categoryId) ?? null) : null,
        counterparty: r.supplierId || r.counterpartyName ? counterpartyOf(r, suppliers) : null,
        source:
          r.sourceType && r.sourceId
            ? { type: r.sourceType, id: r.sourceId, number: sources.get(r.sourceId) ?? null }
            : null,
        pair: pair
          ? {
              id: pair.id,
              number: pair.number,
              account: pairAccount.get(pair.accountId) ?? { id: pair.accountId, name: '—' },
            }
          : null,
        reversalOf: r.reversalOfId ? (original.get(r.reversalOfId) ?? null) : null,
        reversedBy: rev ? { id: rev.id, number: rev.number } : null,
        reconciled: !!r.reconciledAt,
        reconciledAt: r.reconciledAt?.toISOString() ?? null,
        statement: l ? { id: l.statement.id, number: l.statement.number, lineId: l.id } : null,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        can: {
          reverse: own && !rev && r.kind !== 'reversal' && (transfer ? pay : manage),
          reconcile: reconcile && !r.statementLineId,
        },
      };
    });
  }

  /** Número visible del documento que originó cada movimiento. */
  private async sourceNumbers(
    tx: Tx,
    ids: {
      expenses: string[];
      payments: string[];
      credits: string[];
      cash: string[];
      lines: string[];
    },
  ): Promise<Map<string, string>> {
    const [expenses, payments, credits, cash, lines] = await Promise.all([
      tx.financeExpense.findMany({
        where: { id: { in: ids.expenses } },
        select: { id: true, number: true },
      }),
      tx.financePayment.findMany({
        where: { id: { in: ids.payments } },
        select: { id: true, number: true },
      }),
      tx.paymentSettlementCredit.findMany({
        where: { id: { in: ids.credits } },
        select: { id: true, settlement: { select: { number: true } } },
      }),
      tx.cashMovement.findMany({
        where: { id: { in: ids.cash } },
        select: { id: true, shiftId: true },
      }),
      tx.financeStatementLine.findMany({
        where: { id: { in: ids.lines } },
        select: { id: true, statement: { select: { number: true } } },
      }),
    ]);
    const shifts = await tx.cashShift.findMany({
      where: { id: { in: cash.map((c) => c.shiftId) } },
      select: { id: true, number: true },
    });
    const shift = new Map(shifts.map((s) => [s.id, s.number]));
    return new Map<string, string>([
      ...expenses.map((e) => [e.id, e.number] as [string, string]),
      ...payments.map((p) => [p.id, p.number] as [string, string]),
      ...credits.map((c) => [c.id, c.settlement.number] as [string, string]),
      ...cash.map((c) => [c.id, shift.get(c.shiftId) ?? '—'] as [string, string]),
      ...lines.map((l) => [l.id, l.statement.number] as [string, string]),
    ]);
  }
}
