import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type CancelExpense,
  type CreateExpense,
  type CreateExpenseCategory,
  type FinanceCategoryKind,
  type ExpenseCategoryDto,
  type ExpenseDto,
  type ExpensePage,
  type ExpenseQuery,
  type UpdateExpenseCategory,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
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
  D,
  branchRefs,
  conflict,
  day,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  today,
} from '../ops/ops-common';
import { AccountsService } from './accounts.service';
import { ObligationsService } from './obligations.service';

type Row = Prisma.FinanceExpenseGetPayload<object>;

/** Lo que Caja necesita para registrar un gasto pagado en efectivo (contrato, P01). */
export interface ExpenseInput {
  categoryId: string | null;
  supplierId: string | null;
  branchId: string | null;
  description: string;
  receipt: string | null;
  currency: string;
  amount: string;
  sourceType: string;
  sourceId: string;
  issuedOn?: string;
}

/**
 * Quien originó el gasto revierte su efecto al anularse (Caja devuelve el efectivo al turno).
 * Si no puede —el turno ya cerró—, lanza el error y la anulación no ocurre.
 */
export type ExpenseCancelHandler = (tx: Tx, expense: Row, reason: string) => Promise<void>;

/**
 * Gastos de Finanzas (02 §9). Finanzas es dueña del gasto. Un gasto en efectivo nace en Caja con su
 * movimiento; los demás se registran aquí, pagados desde una cuenta (con su movimiento) o a pagar
 * (con su obligación). Anularlo revierte lo que generó, en la misma transacción.
 */
@Injectable()
export class ExpensesService implements OnModuleInit {
  private readonly cancelHandlers = new Map<string, ExpenseCancelHandler>();

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly accounts: AccountsService,
    private readonly obligations: ObligationsService,
  ) {}

  onModuleInit(): void {
    // Pagado desde una cuenta: se revierte el movimiento.
    this.onCancel('finance_movement', async (tx, expense, reason) => {
      await this.accounts.reverseFromSource(
        tx,
        expense.sourceId!,
        reason,
        this.access.current().memberId,
      );
    });
    // A pagar: se anula la obligación (no se puede si ya tiene pagos).
    this.onCancel('finance_obligation', async (tx, expense, reason) => {
      await this.obligations.cancelFromSource(
        tx,
        'finance_expense',
        expense.id,
        reason,
        this.access.current().memberId,
      );
    });
  }

  onCancel(sourceType: string, handler: ExpenseCancelHandler) {
    this.cancelHandlers.set(sourceType, handler);
  }

  // ── Contrato para otros módulos (dentro de su transacción) ───
  async createFromSource(tx: Tx, input: ExpenseInput, actor: string | null): Promise<Row> {
    if (input.categoryId) {
      const c = await tx.financeExpenseCategory.findUnique({ where: { id: input.categoryId } });
      if (!c || !c.isActive || c.kind !== 'expense') {
        throw invalid('expense.categoryId', 'not_found');
      }
    }
    if (input.supplierId) {
      const s = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!s) throw invalid('expense.supplierId', 'not_found');
    }
    return this.insert(tx, newId(), input, actor);
  }

  private async insert(tx: Tx, id: string, input: ExpenseInput, actor: string | null) {
    const number = await nextNumber(tx, 'finance_expense', 'GS');
    const row = await tx.financeExpense.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        status: 'recorded',
        categoryId: input.categoryId,
        branchId: input.branchId,
        supplierId: input.supplierId,
        description: input.description,
        receipt: input.receipt,
        currency: input.currency,
        amount: input.amount,
        issuedOn: asDate(input.issuedOn ?? today()),
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        createdBy: actor,
      },
    });
    const context = {
      number,
      amount: input.amount,
      currency: input.currency,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    };
    await this.audit.record(tx, {
      category: 'operations',
      action: 'finance_expense.recorded',
      entityType: 'finance_expense',
      entityId: id,
      branchId: input.branchId,
      context,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.expenseRecorded,
      entityType: 'finance_expense',
      entityId: id,
      payload: context,
    });
    return row;
  }

  // ── Gastos ───────────────────────────────────────────────────
  /** Gasto pagado desde una cuenta o a pagar (el de efectivo se registra desde Caja). */
  create(input: CreateExpense): Promise<ExpenseDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (input.categoryId) {
        const c = await tx.financeExpenseCategory.findUnique({ where: { id: input.categoryId } });
        if (!c || !c.isActive || c.kind !== 'expense') throw invalid('categoryId', 'not_found');
      }
      if (input.supplierId) {
        const s = await tx.supplier.findUnique({ where: { id: input.supplierId } });
        if (!s) throw invalid('supplierId', 'not_found');
      }
      if (input.branchId) {
        const b = await tx.branch.findUnique({ where: { id: input.branchId } });
        if (!b) throw invalid('branchId', 'not_found');
      }
      const id = newId();
      let sourceType: string;
      let sourceId: string;
      if (input.payment.mode === 'account') {
        const m = await this.accounts.recordFromSource(
          tx,
          {
            accountId: input.payment.accountId,
            kind: 'expense',
            currency: input.currency,
            amount: new D(input.amount).negated(),
            occurredOn: input.issuedOn,
            description: input.description,
            reference: input.payment.reference ?? input.receipt,
            categoryId: input.categoryId,
            supplierId: input.supplierId,
            counterpartyName: input.supplierId ? null : input.counterpartyName,
            sourceType: 'finance_expense',
            sourceId: id,
            field: 'payment.accountId',
          },
          ctx.memberId,
        );
        sourceType = 'finance_movement';
        sourceId = m.id;
      } else {
        const o = await this.obligations.createFromSource(
          tx,
          {
            direction: 'payable',
            supplierId: input.supplierId,
            counterpartyName: input.counterpartyName,
            branchId: input.branchId,
            sourceType: 'finance_expense',
            sourceId: id,
            description: input.description,
            currency: input.currency,
            amount: input.amount,
            issuedOn: input.issuedOn,
            dueOn: input.payment.dueOn,
          },
          ctx.memberId,
        );
        sourceType = 'finance_obligation';
        sourceId = o.id;
      }
      const row = await this.insert(
        tx,
        id,
        {
          categoryId: input.categoryId,
          supplierId: input.supplierId,
          branchId: input.branchId,
          description: input.description,
          receipt: input.receipt,
          currency: input.currency,
          amount: input.amount,
          issuedOn: input.issuedOn,
          sourceType,
          sourceId,
        },
        ctx.memberId,
      );
      return (await this.dtos(tx, [row]))[0]!;
    });
  }

  list(query: ExpenseQuery): Promise<ExpensePage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.financeExpense.findMany({
        where: {
          AND: [
            query.status ? { status: query.status } : {},
            query.categoryId ? { categoryId: query.categoryId } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.payment ? { sourceType: SOURCE_OF[query.payment] } : {},
            query.from ? { issuedOn: { gte: asDate(query.from) } } : {},
            query.to ? { issuedOn: { lte: asDate(query.to) } } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.dtos(tx, result.items), nextCursor: result.nextCursor };
    });
  }

  cancel(id: string, input: CancelExpense): Promise<ExpenseDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM finance_expense WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.financeExpense.findUnique({ where: { id } });
      if (!e) throw notFound();
      assertVersion(e.version, input.version);
      if (e.status !== 'recorded') throw conflict('status', 'not_recorded');
      if (e.sourceType) await this.cancelHandlers.get(e.sourceType)?.(tx, e, input.reason);
      const updated = await tx.financeExpense.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: ctx.memberId,
          cancelReason: input.reason,
          version: { increment: 1 },
        },
      });
      const context = { number: e.number, reason: input.reason };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_expense.cancelled',
        entityType: 'finance_expense',
        entityId: id,
        branchId: e.branchId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.expenseCancelled,
        entityType: 'finance_expense',
        entityId: id,
        payload: context,
      });
      return (await this.dtos(tx, [updated]))[0]!;
    });
  }

  private async dtos(tx: Tx, rows: Row[]): Promise<ExpenseDto[]> {
    const ctx = this.access.current();
    const ids = (pick: (r: Row) => string | null) => [
      ...new Set(rows.map(pick).filter((x): x is string => !!x)),
    ];
    const of = (type: string) => rows.filter((r) => r.sourceType === type).map((r) => r.sourceId!);
    const movementIds = of('cash_movement');
    const [fMovements, fObligations] = await Promise.all([
      tx.financeMovement.findMany({
        where: { id: { in: of('finance_movement') } },
        select: { id: true, number: true, accountId: true },
      }),
      tx.financeObligation.findMany({
        where: { id: { in: of('finance_obligation') } },
        select: { id: true, number: true, status: true, amount: true, paidAmount: true },
      }),
    ]);
    const fAccounts = await tx.financeAccount.findMany({
      where: { id: { in: fMovements.map((m) => m.accountId) } },
      select: { id: true, name: true },
    });
    const fMovement = new Map(fMovements.map((m) => [m.id, m]));
    const fAccount = new Map(fAccounts.map((a) => [a.id, a]));
    const fObligation = new Map(fObligations.map((o) => [o.id, o]));
    const [categories, suppliers, branches, members, movements] = await Promise.all([
      tx.financeExpenseCategory.findMany({ where: { id: { in: ids((r) => r.categoryId) } } }),
      tx.supplier.findMany({
        where: { id: { in: ids((r) => r.supplierId) } },
        select: { id: true, name: true },
      }),
      branchRefs(
        tx,
        ids((r) => r.branchId),
      ),
      memberRefs(
        tx,
        rows.map((r) => r.createdBy),
      ),
      tx.cashMovement.findMany({
        where: { id: { in: movementIds } },
        select: { id: true, shiftId: true },
      }),
    ]);
    const shifts = await tx.cashShift.findMany({
      where: { id: { in: movements.map((m) => m.shiftId) } },
      select: { id: true, number: true, status: true },
    });
    const category = new Map(categories.map((c) => [c.id, c]));
    const supplier = new Map(suppliers.map((s) => [s.id, s]));
    const shiftOf = new Map(
      movements.map((m) => [m.id, shifts.find((s) => s.id === m.shiftId) ?? null]),
    );
    const manage = this.access.has(ctx, 'finance.manage');
    return rows.map((r) => {
      const c = r.categoryId ? category.get(r.categoryId) : null;
      const s = r.supplierId ? supplier.get(r.supplierId) : null;
      const shift = r.sourceId ? (shiftOf.get(r.sourceId) ?? null) : null;
      const fm = r.sourceType === 'finance_movement' ? fMovement.get(r.sourceId!) : undefined;
      const fo = r.sourceType === 'finance_obligation' ? fObligation.get(r.sourceId!) : undefined;
      return {
        id: r.id,
        number: r.number,
        status: r.status,
        category: c ? { id: c.id, name: c.name } : null,
        branch: r.branchId ? (branches.get(r.branchId) ?? { id: r.branchId, name: '—' }) : null,
        supplier: s ? { id: s.id, name: s.name } : null,
        description: r.description,
        receipt: r.receipt,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        issuedOn: day(r.issuedOn)!,
        payment: MODE_OF[r.sourceType ?? 'cash_movement'] ?? 'cash',
        source:
          r.sourceType && r.sourceId
            ? {
                type: r.sourceType,
                id: r.sourceId,
                shift: shift ? { id: shift.id, number: shift.number, status: shift.status } : null,
                movement: fm
                  ? {
                      id: fm.id,
                      number: fm.number,
                      account: fAccount.get(fm.accountId) ?? { id: fm.accountId, name: '—' },
                    }
                  : null,
                obligation: fo
                  ? {
                      id: fo.id,
                      number: fo.number,
                      status: fo.status,
                      outstanding: amount(fo.amount.minus(fo.paidAmount), r.currency),
                    }
                  : null,
              }
            : null,
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        cancelReason: r.cancelReason,
        // Un gasto de caja sólo vuelve a un turno abierto; uno a pagar, si no tiene pagos.
        can: {
          cancel:
            manage &&
            r.status === 'recorded' &&
            (r.sourceType !== 'cash_movement' || shift?.status === 'open') &&
            (!fo || (fo.paidAmount.isZero() && fo.status !== 'cancelled')),
        },
        version: r.version,
      };
    });
  }

  // ── Categorías ───────────────────────────────────────────────
  categories(kind: FinanceCategoryKind): Promise<ExpenseCategoryDto[]> {
    return this.tenantDb.run(async (tx) =>
      (await tx.financeExpenseCategory.findMany({ where: { kind }, orderBy: { name: 'asc' } })).map(
        categoryDto,
      ),
    );
  }

  createCategory(input: CreateExpenseCategory): Promise<ExpenseCategoryDto> {
    return this.tenantDb.run(async (tx) => {
      const clash = await tx.financeExpenseCategory.findFirst({
        where: { name: input.name, kind: input.kind },
      });
      if (clash) throw conflict('name', 'duplicate');
      const row = await tx.financeExpenseCategory.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          name: input.name,
          kind: input.kind,
        },
      });
      await this.categoryEvent(tx, 'finance_expense_category.created', row.id, { name: row.name });
      return categoryDto(row);
    });
  }

  updateCategory(id: string, input: UpdateExpenseCategory): Promise<ExpenseCategoryDto> {
    return this.tenantDb.run(async (tx) => {
      const c = await tx.financeExpenseCategory.findUnique({ where: { id } });
      if (!c) throw notFound();
      assertVersion(c.version, input.version);
      if (input.name !== undefined && input.name.toLowerCase() !== c.name.toLowerCase()) {
        const clash = await tx.financeExpenseCategory.findFirst({
          where: { name: input.name, kind: c.kind, id: { not: id } },
        });
        if (clash) throw conflict('name', 'duplicate');
      }
      const row = await tx.financeExpenseCategory.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          version: { increment: 1 },
        },
      });
      await this.categoryEvent(tx, 'finance_expense_category.updated', id, {
        name: row.name,
        isActive: row.isActive,
      });
      return categoryDto(row);
    });
  }

  private async categoryEvent(tx: Tx, action: string, id: string, context: Prisma.InputJsonObject) {
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'finance_expense_category',
      entityId: id,
      context,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.expenseCategoryChanged,
      entityType: 'finance_expense_category',
      entityId: id,
      payload: context,
    });
  }
}

const categoryDto = (c: Prisma.FinanceExpenseCategoryGetPayload<object>): ExpenseCategoryDto => ({
  id: c.id,
  kind: c.kind,
  name: c.name,
  isActive: c.isActive,
  version: c.version,
});

const SOURCE_OF: Record<ExpenseDto['payment'], string> = {
  cash: 'cash_movement',
  account: 'finance_movement',
  later: 'finance_obligation',
};
const MODE_OF: Record<string, ExpenseDto['payment']> = {
  cash_movement: 'cash',
  finance_movement: 'account',
  finance_obligation: 'later',
};
