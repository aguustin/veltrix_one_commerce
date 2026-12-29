import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CashAuditDto,
  type CashBalance,
  type CashMovementKind,
  type CashRegisterDto,
  type CashShiftDto,
  type CashShiftPage,
  type CashShiftQuery,
  type CashTransferDto,
  type CloseShift,
  type CreateCashMovement,
  type CreateCashRegister,
  type OpenShift,
  type OpeningSuggestion,
  type UpdateCashRegister,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AccountsService } from '../finance/accounts.service';
import { ExpensesService } from '../finance/expenses.service';
import { FinanceBridge } from '../finance/finance-common';
import { branchesWith, branchFilter } from '../inventory/inventory-common';
import {
  amount,
  assertCan,
  assertSeen,
  assertVersion,
  branchRefs,
  conflict,
  D,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  orgContext,
  scopeFilter,
  within,
  ZERO,
  type Dec,
} from '../ops/ops-common';

export type ShiftRow = Prisma.CashShiftGetPayload<{ include: { counts: true } }>;
type RegisterRow = Prisma.CashRegisterGetPayload<object>;
type TransferRow = Prisma.CashTransferGetPayload<object>;
type AuditRow = Prisma.CashAuditGetPayload<{ include: { lines: true } }>;

export interface CashMovementInput {
  id?: string;
  shiftId: string;
  kind: CashMovementKind;
  currency: string;
  /** Con signo: positivo entra, negativo sale. */
  amount: Prisma.Decimal | string;
  paymentId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  note?: string | null;
  reference?: string | null;
}

/** Movimientos registrados al cerrar (retiro y entrega): no forman parte del esperado. */
export const CLOSE_SOURCE = 'cash_close';
const OUTFLOWS: CashMovementKind[] = ['withdrawal', 'expense', 'deposit'];
const BREAKDOWN: Record<CashMovementKind, keyof CashBalance> = {
  opening: 'opening',
  sale: 'sales',
  refund: 'refunds',
  account_payment: 'accountPayments',
  income: 'incomes',
  withdrawal: 'withdrawals',
  expense: 'expenses',
  deposit: 'deposits',
  transfer_in: 'transfersIn',
  transfer_out: 'transfersOut',
  adjustment: 'adjustments',
  finance_payment: 'financePayments',
};

/**
 * Caja (02 §7). Cada caja tiene a lo sumo un turno abierto con su responsable. El esperado de
 * cada moneda es la suma de los movimientos de efectivo; al cerrar se declara lo contado, queda
 * la diferencia y se retira (o se entrega a otra caja) lo que no queda para el próximo turno.
 * Los cierres confirmados no cambian: se corrigen con un registro excepcional y auditado. Los
 * medios que no son efectivo se informan pero no cambian el saldo de caja.
 */
@Injectable()
export class CashService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly expenses: ExpensesService,
    private readonly accounts: AccountsService,
    private readonly bridge: FinanceBridge,
  ) {}

  onModuleInit(): void {
    // Finanzas paga y cobra obligaciones en efectivo y consulta el efectivo disponible (E7).
    this.bridge.registerCash({
      record: (tx, input) => this.recordFinancePayment(tx, input),
      reverse: (tx, input) => this.reverseFinancePayment(tx, input),
      available: (tx) => this.availableCash(tx),
      shifts: (tx, ids) => this.shiftRefs(tx, ids),
    });
    // Anular en Finanzas un gasto pagado desde caja devuelve el efectivo al mismo turno.
    this.expenses.onCancel('cash_movement', async (tx, expense, reason) => {
      const m = await tx.cashMovement.findUnique({ where: { id: expense.sourceId! } });
      if (!m) return;
      await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${m.shiftId}::uuid FOR UPDATE`;
      const shift = await this.load(tx, m.shiftId);
      if (shift.status !== 'open') throw conflict('status', 'shift_closed');
      await this.recordMovement(
        tx,
        {
          shiftId: shift.id,
          kind: 'expense',
          currency: m.currency,
          amount: new D(m.amount).negated(),
          sourceType: 'finance_expense',
          sourceId: expense.id,
          note: reason,
        },
        this.access.current().memberId,
      );
    });
  }

  // ── Cajas ────────────────────────────────────────────────────
  registers(): Promise<CashRegisterDto[]> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.ensureDefaults(tx);
      const allowed = branchesWith(ctx, 'cash.view');
      const rows = await tx.cashRegister.findMany({
        where: branchFilter(allowed),
        orderBy: [{ code: 'asc' }],
      });
      return this.registerDtos(tx, rows);
    });
  }

  /** Cada sucursal activa sin cajas recibe una (sin intervención: la caja es un dato operativo). */
  private async ensureDefaults(tx: Tx) {
    const branches = await tx.branch.findMany({ where: { isActive: true } });
    const withRegister = new Set(
      (await tx.cashRegister.findMany({ select: { branchId: true }, distinct: ['branchId'] })).map(
        (r) => r.branchId,
      ),
    );
    for (const b of branches.filter((x) => !withRegister.has(x.id))) {
      await tx.$executeRaw`
        INSERT INTO cash_register (id, organization_id, branch_id, code, name)
        VALUES (${newId()}::uuid, ${currentOrganizationId()}::uuid, ${b.id}::uuid,
          ${`${b.code}-1`}, ${'Caja 1'})
        ON CONFLICT DO NOTHING`;
    }
  }

  createRegister(input: CreateCashRegister): Promise<CashRegisterDto> {
    return this.tenantDb.run(async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
      if (!branch || !branch.isActive) throw invalid('branchId', 'not_found');
      const clash = await tx.cashRegister.findFirst({ where: { code: input.code } });
      if (clash) throw conflict('code', 'duplicate');
      const id = newId();
      await tx.cashRegister.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          branchId: branch.id,
          code: input.code,
          name: input.name,
          kind: input.kind,
          createdBy: this.access.current().memberId,
        },
      });
      await this.event(tx, 'cash_register.created', DomainEventType.cashRegisterChanged, {
        entityType: 'cash_register',
        id,
        branchId: branch.id,
        context: { code: input.code, name: input.name, kind: input.kind },
      });
      const row = await tx.cashRegister.findUniqueOrThrow({ where: { id } });
      return (await this.registerDtos(tx, [row]))[0]!;
    });
  }

  updateRegister(id: string, input: UpdateCashRegister): Promise<CashRegisterDto> {
    return this.tenantDb.run(async (tx) => {
      const r = await tx.cashRegister.findUnique({ where: { id } });
      if (!r) throw notFound();
      assertVersion(r.version, input.version);
      if (input.isActive === false) {
        const open = await tx.cashShift.count({ where: { registerId: id, status: 'open' } });
        if (open) throw conflict('isActive', 'shift_open');
        const pending = await tx.cashTransfer.count({
          where: { toRegisterId: id, status: 'in_transit' },
        });
        if (pending) throw conflict('isActive', 'transfers_in_transit');
      }
      await tx.cashRegister.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'cash_register.updated', DomainEventType.cashRegisterChanged, {
        entityType: 'cash_register',
        id,
        branchId: r.branchId,
        context: {
          name: input.name ?? r.name,
          kind: input.kind ?? r.kind,
          isActive: input.isActive ?? r.isActive,
        },
      });
      const row = await tx.cashRegister.findUniqueOrThrow({ where: { id } });
      return (await this.registerDtos(tx, [row]))[0]!;
    });
  }

  private async registerDtos(tx: Tx, rows: RegisterRow[]): Promise<CashRegisterDto[]> {
    const shifts = rows.length
      ? await tx.cashShift.findMany({
          where: { registerId: { in: rows.map((r) => r.id) }, status: 'open' },
        })
      : [];
    const [branches, members] = await Promise.all([
      branchRefs(
        tx,
        rows.map((r) => r.branchId),
      ),
      memberRefs(
        tx,
        shifts.map((s) => s.openedBy),
      ),
    ]);
    const open = new Map(shifts.map((s) => [s.registerId, s]));
    return rows.map((r) => {
      const s = open.get(r.id);
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        kind: r.kind,
        branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
        isActive: r.isActive,
        openShift: s
          ? {
              id: s.id,
              number: s.number,
              openedAt: s.openedAt.toISOString(),
              openedBy: memberOf(members, s.openedBy),
            }
          : null,
        version: r.version,
      };
    });
  }

  // ── Turnos ───────────────────────────────────────────────────
  /** Lo que quedó en la caja al cerrar el último turno: el efectivo inicial sugerido. */
  suggestion(registerId: string): Promise<OpeningSuggestion> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const register = await tx.cashRegister.findUnique({ where: { id: registerId } });
      if (!register || !within(ctx, 'cash.view', { branchId: register.branchId, ownerId: null })) {
        throw notFound();
      }
      const last = await this.lastClosed(tx, registerId);
      if (!last) return { lastShift: null, amounts: [] };
      const remaining = await this.remainingOf(tx, last);
      return {
        lastShift: { id: last.id, number: last.number, closedAt: last.closedAt!.toISOString() },
        amounts: [...remaining.entries()].map(([currency, v]) => ({
          currency,
          amount: amount(v, currency),
        })),
      };
    });
  }

  open(input: OpenShift): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const register = await tx.cashRegister.findUnique({ where: { id: input.registerId } });
      if (!register) throw invalid('registerId', 'not_found');
      this.access.assertBranch(ctx, 'cash.operate', register.branchId);
      if (!register.isActive) throw invalid('registerId', 'inactive');
      await tx.$executeRaw`SELECT id FROM cash_register WHERE id = ${register.id}::uuid FOR UPDATE`;
      const already = await tx.cashShift.findFirst({
        where: { registerId: register.id, status: 'open' },
      });
      if (already) throw conflict('registerId', 'shift_open');
      const { baseCurrency } = await orgContext(tx);
      if (!baseCurrency) throw invalid('opening', 'base_currency_missing');
      if (!input.opening.some((o) => o.currency === baseCurrency)) {
        throw invalid('opening', 'base_currency_required');
      }
      const id = newId();
      const number = await nextNumber(tx, 'cash_shift', 'TC');
      await tx.cashShift.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          registerId: register.id,
          branchId: register.branchId,
          status: 'open',
          openedAt: new Date(),
          openedBy: ctx.memberId!,
          note: input.note,
        },
      });
      for (const o of input.opening) {
        await this.recordMovement(
          tx,
          { shiftId: id, kind: 'opening', currency: o.currency, amount: o.amount },
          ctx.memberId,
        );
      }
      // Lo declarado al abrir se compara con lo que quedó en el cierre anterior.
      const last = await this.lastClosed(tx, register.id, id);
      const previous = last ? await this.remainingOf(tx, last) : new Map<string, Dec>();
      const openingDiffs = input.opening
        .filter((o) => !new D(o.amount).eq(previous.get(o.currency) ?? ZERO))
        .map((o) => ({
          currency: o.currency,
          previous: amount(previous.get(o.currency) ?? ZERO, o.currency),
          opening: o.amount,
        }));
      await this.event(tx, 'cash_shift.opened', DomainEventType.cashShiftOpened, {
        entityType: 'cash_shift',
        id,
        branchId: register.branchId,
        context: {
          number,
          registerId: register.id,
          opening: input.opening,
          ...(last && openingDiffs.length ? { openingDifferences: openingDiffs } : {}),
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  close(id: string, input: CloseShift): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${id}::uuid FOR UPDATE`;
      const shift = await this.load(tx, id);
      assertCan(ctx, 'cash.view', 'cash.operate', this.owned(shift));
      assertVersion(shift.version, input.version);
      if (shift.status !== 'open') throw conflict('status', 'not_open');
      // Las entregas en tránsito no impiden cerrar: siguen su curso hasta que las reciben.
      const expected = await this.expected(tx, id);
      const declared = new Map(input.declared.map((d) => [d.currency, new D(d.amount)]));
      for (const currency of expected.keys()) {
        if (!declared.has(currency)) throw invalid('declared', 'missing_currency');
      }
      const withdrawals = new Map(input.withdrawals.map((w) => [w.currency, new D(w.amount)]));
      for (const [currency, w] of withdrawals) {
        if (!declared.has(currency)) throw invalid('withdrawals', 'missing_currency');
        if (w.gt(declared.get(currency)!)) throw invalid('withdrawals', 'exceeds_declared');
      }
      const target = input.toRegisterId
        ? await this.transferTarget(tx, shift, input.toRegisterId)
        : null;
      const counts = [...new Set([...expected.keys(), ...declared.keys()])].map((currency) => {
        const e = expected.get(currency) ?? ZERO;
        const d = declared.get(currency) ?? ZERO;
        const w = withdrawals.get(currency) ?? ZERO;
        return { currency, expected: e, declared: d, difference: d.minus(e), withdrawn: w };
      });
      // Diferencias por encima de la tolerancia: con explicación y, si quien cierra no puede
      // aprobarlas, pendientes de aprobación.
      const tolerance = await this.tolerance(tx);
      const exceeds = counts.some((c) => c.difference.abs().gt(tolerance));
      if (exceeds && !input.differenceReason) throw invalid('differenceReason', 'required');
      const approver = within(ctx, 'cash.difference.approve', this.owned(shift));
      const differenceStatus = !exceeds ? 'none' : approver ? 'approved' : 'pending';
      await tx.cashShiftCount.createMany({
        data: counts.map((c) => ({
          id: newId(),
          organizationId: currentOrganizationId(),
          shiftId: id,
          currency: c.currency,
          expected: c.expected,
          declared: c.declared,
          difference: c.difference,
          withdrawn: c.withdrawn,
          remaining: c.declared.minus(c.withdrawn),
        })),
      });
      const closedAt = new Date();
      for (const c of counts.filter((x) => x.withdrawn.gt(0))) {
        if (target) {
          await this.createTransfer(tx, ctx, shift, target, c.currency, c.withdrawn, null, true);
        } else {
          await this.recordMovement(
            tx,
            {
              shiftId: id,
              kind: 'withdrawal',
              currency: c.currency,
              amount: c.withdrawn.negated(),
              sourceType: CLOSE_SOURCE,
              sourceId: id,
              note: input.note,
            },
            ctx.memberId,
          );
        }
      }
      await tx.cashShift.update({
        where: { id },
        data: {
          status: 'closed',
          closedAt,
          closedBy: ctx.memberId,
          closeNote: input.note,
          differenceStatus,
          differenceReason: input.differenceReason,
          ...(differenceStatus === 'approved'
            ? { differenceDecidedAt: closedAt, differenceDecidedBy: ctx.memberId }
            : {}),
          version: { increment: 1 },
        },
      });
      await this.event(tx, 'cash_shift.closed', DomainEventType.cashShiftClosed, {
        entityType: 'cash_shift',
        id,
        branchId: shift.branchId,
        context: {
          number: shift.number,
          differenceStatus,
          ...(input.differenceReason ? { differenceReason: input.differenceReason } : {}),
          ...(target ? { toRegisterId: target.id } : {}),
          counts: counts.map((c) => ({
            currency: c.currency,
            expected: amount(c.expected, c.currency),
            declared: amount(c.declared, c.currency),
            difference: amount(c.difference, c.currency),
            withdrawn: amount(c.withdrawn, c.currency),
          })),
        },
      });
      return this.detailOf(tx, ctx, id);
    });
  }

  // ── Movimientos manuales ─────────────────────────────────────
  /**
   * Ingreso, retiro, depósito o gasto en efectivo. El gasto nace en Finanzas en la misma
   * operación, con el movimiento de caja asociado (02 §7).
   */
  move(shiftId: string, input: CreateCashMovement): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const shift = await this.lockOpen(tx, ctx, shiftId);
      const expected = await this.expected(tx, shiftId);
      if (!expected.has(input.currency)) throw invalid('currency', 'not_in_shift');
      const value = new D(input.amount);
      const outflow = OUTFLOWS.includes(input.kind);
      if (outflow && expected.get(input.currency)!.lt(value)) {
        throw conflict('amount', 'insufficient_cash');
      }
      if (input.kind !== 'expense' && input.expense) throw invalid('expense', 'invalid');
      if (input.kind !== 'deposit' && input.accountId) throw invalid('accountId', 'invalid');
      const movementId = newId();
      // Un depósito en una cuenta de Finanzas genera su movimiento allí, en la misma operación.
      const deposit = input.accountId
        ? await this.accounts.recordFromSource(
            tx,
            {
              accountId: input.accountId,
              kind: 'cash_deposit',
              currency: input.currency,
              amount: value,
              occurredOn: await this.accounts.today(tx),
              description: `Depósito de efectivo · ${shift.number}`,
              reference: input.reference,
              sourceType: 'cash_movement',
              sourceId: movementId,
            },
            ctx.memberId,
          )
        : null;
      const expense =
        input.kind === 'expense'
          ? await this.expenses.createFromSource(
              tx,
              {
                categoryId: input.expense?.categoryId ?? null,
                supplierId: input.expense?.supplierId ?? null,
                branchId: shift.branchId,
                description: input.reason,
                receipt: input.reference,
                currency: input.currency,
                amount: value.toFixed(),
                sourceType: 'cash_movement',
                sourceId: movementId,
              },
              ctx.memberId,
            )
          : null;
      await this.recordMovement(
        tx,
        {
          id: movementId,
          shiftId,
          kind: input.kind,
          currency: input.currency,
          amount: outflow ? value.negated() : value,
          sourceType: expense ? 'finance_expense' : null,
          sourceId: expense?.id ?? null,
          note: input.reason,
          reference: input.reference,
        },
        ctx.memberId,
      );
      await this.event(tx, `cash_movement.${input.kind}`, DomainEventType.cashMovementRecorded, {
        entityType: 'cash_shift',
        id: shiftId,
        branchId: shift.branchId,
        context: {
          number: shift.number,
          kind: input.kind,
          currency: input.currency,
          amount: amount(value, input.currency),
          reason: input.reason,
          ...(input.reference ? { reference: input.reference } : {}),
          ...(expense ? { expenseId: expense.id, expenseNumber: expense.number } : {}),
          ...(deposit ? { financeMovement: deposit.number } : {}),
        },
      });
      return this.detailOf(tx, ctx, shiftId);
    });
  }

  // ── Para Finanzas (por el puente) ────────────────────────────
  private async recordFinancePayment(
    tx: Tx,
    input: {
      registerId: string;
      currency: string;
      amount: Dec;
      sourceId: string;
      note: string;
      reference: string | null;
    },
  ) {
    const ctx = this.access.current();
    const open = await tx.cashShift.findFirst({
      where: { registerId: input.registerId, status: 'open' },
    });
    if (!open) throw conflict('registerId', 'no_open_shift');
    const shift = await this.lockOpen(tx, ctx, open.id);
    if (input.amount.lt(0)) {
      const available = (await this.expected(tx, shift.id)).get(input.currency) ?? ZERO;
      if (available.lt(input.amount.abs())) throw conflict('amount', 'insufficient_cash');
    }
    const movementId = await this.recordMovement(
      tx,
      {
        shiftId: shift.id,
        kind: 'finance_payment',
        currency: input.currency,
        amount: input.amount,
        sourceType: 'finance_payment',
        sourceId: input.sourceId,
        note: input.note.slice(0, 300),
        reference: input.reference,
      },
      ctx.memberId,
    );
    return { shiftId: shift.id, movementId };
  }

  private async reverseFinancePayment(
    tx: Tx,
    input: { movementId: string; sourceId: string; note: string },
  ) {
    const ctx = this.access.current();
    const m = await tx.cashMovement.findUnique({ where: { id: input.movementId } });
    if (!m) return;
    await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${m.shiftId}::uuid FOR UPDATE`;
    const shift = await this.load(tx, m.shiftId);
    if (shift.status !== 'open') throw conflict('status', 'shift_closed');
    const back = new D(m.amount).negated();
    if (back.lt(0)) {
      const available = (await this.expected(tx, shift.id)).get(m.currency) ?? ZERO;
      if (available.lt(back.abs())) throw conflict('amount', 'insufficient_cash');
    }
    await this.recordMovement(
      tx,
      {
        shiftId: shift.id,
        kind: 'finance_payment',
        currency: m.currency,
        amount: back,
        sourceType: 'finance_payment',
        sourceId: input.sourceId,
        note: input.note.slice(0, 300),
      },
      ctx.memberId,
    );
  }

  /** Efectivo de la organización: turnos abiertos, lo que quedó al cerrar y lo que está en tránsito. */
  async availableCash(tx: Tx): Promise<Map<string, Dec>> {
    const registers = await tx.cashRegister.findMany({ select: { id: true } });
    const open = await tx.cashShift.findMany({
      where: { status: 'open' },
      select: { id: true, registerId: true },
    });
    const openOf = new Map(open.map((s) => [s.registerId, s.id]));
    const out = new Map<string, Dec>();
    const add = (currency: string, v: Dec) =>
      out.set(currency, (out.get(currency) ?? ZERO).plus(v));
    for (const r of registers) {
      const shiftId = openOf.get(r.id);
      if (shiftId) {
        for (const [c, v] of await this.expected(tx, shiftId)) add(c, v);
      } else {
        const last = await this.lastClosed(tx, r.id);
        if (last) for (const [c, v] of await this.remainingOf(tx, last)) add(c, v);
      }
    }
    const transit = await tx.cashTransfer.groupBy({
      by: ['currency'],
      where: { status: 'in_transit' },
      _sum: { amount: true },
    });
    for (const t of transit) add(t.currency, new D(t._sum.amount ?? 0));
    return out;
  }

  private async shiftRefs(tx: Tx, ids: string[]) {
    const shifts = await tx.cashShift.findMany({
      where: { id: { in: ids } },
      select: { id: true, number: true, registerId: true },
    });
    const registers = await tx.cashRegister.findMany({
      where: { id: { in: shifts.map((s) => s.registerId) } },
      select: { id: true, name: true },
    });
    const reg = new Map(registers.map((r) => [r.id, r]));
    return new Map(
      shifts.map((s) => [
        s.id,
        {
          id: s.id,
          number: s.number,
          register: reg.get(s.registerId) ?? { id: s.registerId, name: '—' },
        },
      ]),
    );
  }

  // ── Para Pagos y Tesorería (por contrato) ───────────────────
  /**
   * Turno abierto de la caja donde el miembro puede cobrar. Queda bloqueado (compartido) hasta el
   * fin de la transacción: el cierre espera a que terminen los cobros en curso.
   */
  async openShiftFor(tx: Tx, ctx: AccessContext, registerId: string | null, branchId: string) {
    if (!registerId) throw invalid('registerId', 'required');
    const shift = await tx.cashShift.findFirst({ where: { registerId, status: 'open' } });
    if (!shift) throw conflict('registerId', 'no_open_shift');
    await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${shift.id}::uuid FOR SHARE`;
    if (shift.branchId !== branchId) throw invalid('registerId', 'other_branch');
    if (!within(ctx, 'cash.operate', this.owned(shift))) {
      throw new AppError(ErrorCode.forbidden, 'cash.operate');
    }
    return shift;
  }

  /** Turno abierto bloqueado en exclusiva, donde el miembro puede operar. */
  async lockOpen(tx: Tx, ctx: AccessContext, shiftId: string): Promise<ShiftRow> {
    await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${shiftId}::uuid FOR UPDATE`;
    const shift = await this.load(tx, shiftId);
    assertCan(ctx, 'cash.view', 'cash.operate', this.owned(shift));
    if (shift.status !== 'open') throw conflict('status', 'not_open');
    return shift;
  }

  async recordMovement(tx: Tx, m: CashMovementInput, actor: string | null): Promise<string> {
    const id = m.id ?? newId();
    await tx.cashMovement.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        shiftId: m.shiftId,
        kind: m.kind,
        currency: m.currency,
        amount: m.amount,
        paymentId: m.paymentId ?? null,
        sourceType: m.sourceType ?? null,
        sourceId: m.sourceId ?? null,
        note: m.note ?? null,
        reference: m.reference ?? null,
        createdBy: actor,
      },
    });
    return id;
  }

  /** Efectivo esperado por moneda: la suma de los movimientos del turno. */
  async expected(tx: Tx, shiftId: string): Promise<Map<string, Prisma.Decimal>> {
    const rows = await tx.cashMovement.groupBy({
      by: ['currency'],
      where: { shiftId },
      _sum: { amount: true },
    });
    return new Map(rows.map((r) => [r.currency, new D(r._sum.amount ?? 0)]));
  }

  /** Caja destino de una entrega: activa y distinta de la de origen. */
  async transferTarget(tx: Tx, from: { registerId: string }, toRegisterId: string) {
    const target = await tx.cashRegister.findUnique({ where: { id: toRegisterId } });
    if (!target || !target.isActive) throw invalid('toRegisterId', 'not_found');
    if (target.id === from.registerId) throw invalid('toRegisterId', 'same_register');
    return target;
  }

  /** Entrega de efectivo: sale del turno de origen y queda en tránsito hasta que la reciben. */
  async createTransfer(
    tx: Tx,
    ctx: AccessContext,
    shift: ShiftRow,
    target: RegisterRow,
    currency: string,
    value: Dec,
    note: string | null,
    atClose: boolean,
  ): Promise<string> {
    const id = newId();
    const number = await nextNumber(tx, 'cash_transfer', 'TF');
    await tx.cashTransfer.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        status: 'in_transit',
        fromRegisterId: shift.registerId,
        fromShiftId: shift.id,
        toRegisterId: target.id,
        currency,
        amount: value,
        note,
        createdBy: ctx.memberId,
      },
    });
    await this.recordMovement(
      tx,
      {
        shiftId: shift.id,
        kind: 'transfer_out',
        currency,
        amount: value.negated(),
        sourceType: atClose ? CLOSE_SOURCE : 'cash_transfer',
        sourceId: id,
        note,
      },
      ctx.memberId,
    );
    await this.event(tx, 'cash_transfer.sent', DomainEventType.cashTransferSent, {
      entityType: 'cash_transfer',
      id,
      branchId: shift.branchId,
      context: {
        number,
        fromShift: shift.number,
        toRegisterId: target.id,
        currency,
        amount: amount(value, currency),
        atClose,
      },
    });
    return id;
  }

  async tolerance(tx: Tx): Promise<Dec> {
    const s = await tx.cashSettings.findFirst();
    return new D(s?.differenceTolerance ?? 0);
  }

  /** Último turno cerrado de la caja (sin contar `except`). */
  async lastClosed(tx: Tx, registerId: string, except?: string) {
    return tx.cashShift.findFirst({
      where: { registerId, status: 'closed', ...(except ? { id: { not: except } } : {}) },
      orderBy: { closedAt: 'desc' },
      include: { counts: true },
    });
  }

  /** Lo que quedó en la caja al cerrar, con las correcciones de lo declarado. */
  async remainingOf(tx: Tx, shift: ShiftRow): Promise<Map<string, Dec>> {
    const corrected = await this.corrected(tx, shift.id);
    return new Map(
      shift.counts.map((c) => [
        c.currency,
        Prisma.Decimal.max((corrected.get(c.currency) ?? c.declared).minus(c.withdrawn), ZERO),
      ]),
    );
  }

  /** Último declarado vigente por moneda, tras correcciones excepcionales. */
  async corrected(tx: Tx, shiftId: string): Promise<Map<string, Dec>> {
    const rows = await tx.cashClosureCorrection.findMany({
      where: { shiftId },
      orderBy: { createdAt: 'asc' },
    });
    return new Map(rows.map((r) => [r.currency, new D(r.declared)]));
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: CashShiftQuery): Promise<CashShiftPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'openedAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.cashShift.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'cash.view', 'openedBy'),
            query.registerId ? { registerId: query.registerId } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.status ? { status: query.status } : {},
            query.differenceStatus ? { differenceStatus: query.differenceStatus } : {},
            page.where ?? {},
          ],
        },
        include: { counts: true },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      const dtos = await Promise.all(result.items.map((s) => this.compose(tx, ctx, s, false)));
      return {
        items: dtos.map((d) => ({
          id: d.id,
          number: d.number,
          status: d.status,
          register: d.register,
          branch: d.branch,
          openedAt: d.openedAt,
          openedBy: d.openedBy,
          closedAt: d.closedAt,
          closedBy: d.closedBy,
          differenceStatus: d.differenceStatus,
          balances: d.balances,
        })),
        nextCursor: result.nextCursor,
      };
    });
  }

  detail(id: string): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detailOf(tx, ctx, id));
  }

  /** Turno abierto de una caja, o null. */
  current(registerId: string): Promise<CashShiftDto | null> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await tx.cashShift.findFirst({ where: { registerId, status: 'open' } });
      if (!s || !within(ctx, 'cash.view', this.owned(s))) return null;
      return this.detailOf(tx, ctx, s.id);
    });
  }

  async detailOf(tx: Tx, ctx: AccessContext, id: string): Promise<CashShiftDto> {
    const s = await this.load(tx, id);
    assertSeen(ctx, 'cash.view', this.owned(s));
    return this.compose(tx, ctx, s, true);
  }

  private async compose(
    tx: Tx,
    ctx: AccessContext,
    s: ShiftRow,
    full: boolean,
  ): Promise<CashShiftDto> {
    const [register, movements, others, corrections, audits, transfers] = await Promise.all([
      tx.cashRegister.findUniqueOrThrow({ where: { id: s.registerId } }),
      tx.cashMovement.findMany({ where: { shiftId: s.id }, orderBy: { createdAt: 'asc' } }),
      full
        ? tx.paymentTransaction.groupBy({
            by: ['method', 'currency', 'direction'],
            where: { shiftId: s.id, status: 'confirmed', method: { not: 'cash' } },
            _sum: { amount: true },
          })
        : Promise.resolve([]),
      tx.cashClosureCorrection.findMany({
        where: { shiftId: s.id },
        orderBy: { createdAt: 'asc' },
      }),
      full
        ? tx.cashAudit.findMany({
            where: { shiftId: s.id },
            include: { lines: true },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      full
        ? tx.cashTransfer.findMany({
            where: { OR: [{ fromShiftId: s.id }, { toShiftId: s.id }] },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const [branches, members, payments, auditDtos, transferDtos] = await Promise.all([
      branchRefs(tx, [s.branchId]),
      memberRefs(tx, [
        s.openedBy,
        s.closedBy,
        s.differenceDecidedBy,
        ...movements.map((m) => m.createdBy),
        ...corrections.map((c) => c.createdBy),
      ]),
      full
        ? tx.paymentTransaction.findMany({
            where: {
              id: { in: movements.map((m) => m.paymentId).filter((x): x is string => !!x) },
            },
            select: { id: true, number: true },
          })
        : Promise.resolve([]),
      this.auditDtos(tx, ctx, audits),
      this.transferDtos(tx, ctx, transfers),
    ]);
    const paymentNumber = new Map(payments.map((p) => [p.id, p.number]));
    const counts = new Map(s.counts.map((c) => [c.currency, c]));
    const correctedBy = new Map(corrections.map((c) => [c.currency, new D(c.declared)]));
    const blank = (): Record<CashMovementKind, Dec> => ({
      opening: ZERO,
      sale: ZERO,
      refund: ZERO,
      account_payment: ZERO,
      income: ZERO,
      withdrawal: ZERO,
      expense: ZERO,
      deposit: ZERO,
      transfer_in: ZERO,
      transfer_out: ZERO,
      adjustment: ZERO,
      finance_payment: ZERO,
    });
    const byCurrency = new Map<string, Record<CashMovementKind, Dec>>();
    for (const m of movements) {
      const acc = byCurrency.get(m.currency) ?? blank();
      // Lo retirado al cerrar se informa aparte: el esperado es el de antes del retiro.
      if (m.sourceType !== CLOSE_SOURCE) acc[m.kind] = acc[m.kind].plus(m.amount);
      byCurrency.set(m.currency, acc);
    }
    for (const c of counts.keys()) if (!byCurrency.has(c)) byCurrency.set(c, blank());
    const balances: CashBalance[] = [...byCurrency.entries()].map(([currency, k]) => {
      const count = counts.get(currency);
      const expected = Object.values(k).reduce((a, v) => a.plus(v), ZERO);
      const out = {
        currency,
        expected: amount(count?.expected ?? expected, currency),
        declared: count ? amount(count.declared, currency) : null,
        difference: count ? amount(count.difference, currency) : null,
        withdrawn: count ? amount(count.withdrawn, currency) : null,
        remaining: count ? amount(count.remaining, currency) : null,
        corrected: correctedBy.has(currency) ? amount(correctedBy.get(currency)!, currency) : null,
      } as CashBalance;
      for (const [kind, key] of Object.entries(BREAKDOWN) as [
        CashMovementKind,
        keyof CashBalance,
      ][]) {
        (out as Record<string, unknown>)[key] = amount(k[kind], currency);
      }
      return out;
    });
    const otherMap = new Map<string, Dec>();
    for (const o of others) {
      const key = `${o.method}|${o.currency}`;
      const v = new D(o._sum.amount ?? 0).times(o.direction === 'refund' ? -1 : 1);
      otherMap.set(key, (otherMap.get(key) ?? ZERO).plus(v));
    }
    // Diferencia de apertura: contra lo que quedó al cerrar el turno anterior de la caja.
    let openingDifferences: CashShiftDto['openingDifferences'] = [];
    if (full) {
      const previous = await tx.cashShift.findFirst({
        where: { registerId: s.registerId, status: 'closed', closedAt: { lte: s.openedAt } },
        orderBy: { closedAt: 'desc' },
        include: { counts: true },
      });
      if (previous) {
        const left = await this.remainingOf(tx, previous);
        const opening = new Map<string, Dec>();
        for (const m of movements.filter((x) => x.kind === 'opening')) {
          opening.set(m.currency, (opening.get(m.currency) ?? ZERO).plus(m.amount));
        }
        openingDifferences = [...new Set([...left.keys(), ...opening.keys()])]
          .filter((c) => !(left.get(c) ?? ZERO).eq(opening.get(c) ?? ZERO))
          .map((c) => ({
            currency: c,
            previous: amount(left.get(c) ?? ZERO, c),
            opening: amount(opening.get(c) ?? ZERO, c),
          }));
      }
    }
    const owned = this.owned(s);
    const open = s.status === 'open';
    return {
      id: s.id,
      number: s.number,
      status: s.status,
      register: { id: register.id, name: register.name, code: register.code, kind: register.kind },
      branch: branches.get(s.branchId) ?? { id: s.branchId, name: '—' },
      openedAt: s.openedAt.toISOString(),
      openedBy: memberOf(members, s.openedBy),
      closedAt: s.closedAt?.toISOString() ?? null,
      closedBy: memberOf(members, s.closedBy),
      note: s.note,
      closeNote: s.closeNote,
      differenceStatus: s.differenceStatus,
      differenceReason: s.differenceReason,
      differenceDecidedAt: s.differenceDecidedAt?.toISOString() ?? null,
      differenceDecidedBy: memberOf(members, s.differenceDecidedBy),
      differenceNote: s.differenceNote,
      openingDifferences,
      balances,
      otherMethods: [...otherMap.entries()].map(([key, v]) => {
        const [method, currency] = key.split('|') as [string, string];
        return { method, currency, amount: amount(v, currency) };
      }),
      movements: full
        ? movements.map((m) => ({
            id: m.id,
            kind: m.kind,
            currency: m.currency,
            amount: amount(m.amount, m.currency),
            source:
              m.sourceType && m.sourceId
                ? { type: m.sourceType, id: m.sourceId, number: null }
                : null,
            payment: m.paymentId
              ? { id: m.paymentId, number: paymentNumber.get(m.paymentId) ?? '—' }
              : null,
            note: m.note,
            reference: m.reference,
            createdAt: m.createdAt.toISOString(),
            createdBy: memberOf(members, m.createdBy),
          }))
        : [],
      audits: auditDtos,
      transfers: transferDtos,
      corrections: corrections.map((c) => ({
        id: c.id,
        currency: c.currency,
        previousDeclared: amount(c.previousDeclared, c.currency),
        declared: amount(c.declared, c.currency),
        reason: c.reason,
        createdAt: c.createdAt.toISOString(),
        createdBy: memberOf(members, c.createdBy),
      })),
      can: {
        close: open && within(ctx, 'cash.operate', owned),
        operate: open && within(ctx, 'cash.operate', owned),
        approve: s.differenceStatus === 'pending' && within(ctx, 'cash.difference.approve', owned),
        correct: !open && this.access.has(ctx, 'cash.closure.correct'),
      },
      version: s.version,
    };
  }

  async auditDtos(tx: Tx, ctx: AccessContext, rows: AuditRow[]): Promise<CashAuditDto[]> {
    if (!rows.length) return [];
    const shifts = await tx.cashShift.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.shiftId))] } },
    });
    const registers = await tx.cashRegister.findMany({
      where: { id: { in: [...new Set(shifts.map((s) => s.registerId))] } },
    });
    const [branches, members] = await Promise.all([
      branchRefs(
        tx,
        rows.map((r) => r.branchId),
      ),
      memberRefs(
        tx,
        rows.flatMap((r) => [r.createdBy, r.decidedBy]),
      ),
    ]);
    const shiftOf = new Map(shifts.map((s) => [s.id, s]));
    const registerOf = new Map(registers.map((r) => [r.id, r]));
    return rows.map((a) => {
      const s = shiftOf.get(a.shiftId)!;
      const r = registerOf.get(s.registerId)!;
      return {
        id: a.id,
        number: a.number,
        status: a.status,
        shift: { id: s.id, number: s.number },
        register: { id: r.id, name: r.name, code: r.code },
        branch: branches.get(a.branchId) ?? { id: a.branchId, name: '—' },
        lines: a.lines.map((l) => ({
          currency: l.currency,
          expected: amount(l.expected, l.currency),
          declared: amount(l.declared, l.currency),
          difference: amount(l.difference, l.currency),
        })),
        reason: a.reason,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
        createdBy: memberOf(members, a.createdBy),
        decidedAt: a.decidedAt?.toISOString() ?? null,
        decidedBy: memberOf(members, a.decidedBy),
        decisionNote: a.decisionNote,
        can: {
          decide: a.status === 'pending' && within(ctx, 'cash.difference.approve', this.owned(s)),
        },
        version: a.version,
      };
    });
  }

  async transferDtos(tx: Tx, ctx: AccessContext, rows: TransferRow[]): Promise<CashTransferDto[]> {
    if (!rows.length) return [];
    const registerIds = [...new Set(rows.flatMap((r) => [r.fromRegisterId, r.toRegisterId]))];
    const shiftIds = [
      ...new Set(rows.flatMap((r) => [r.fromShiftId, r.toShiftId]).filter((x): x is string => !!x)),
    ];
    const [registers, shifts, members] = await Promise.all([
      tx.cashRegister.findMany({ where: { id: { in: registerIds } } }),
      tx.cashShift.findMany({ where: { id: { in: shiftIds } } }),
      memberRefs(
        tx,
        rows.flatMap((r) => [r.createdBy, r.receivedBy, r.cancelledBy]),
      ),
    ]);
    const branches = await branchRefs(
      tx,
      registers.map((r) => r.branchId),
    );
    const destinations = await tx.cashShift.findMany({
      where: { registerId: { in: rows.map((r) => r.toRegisterId) }, status: 'open' },
    });
    const registerOf = new Map(registers.map((r) => [r.id, r]));
    const shiftOf = new Map(shifts.map((s) => [s.id, s]));
    const openAt = new Map(destinations.map((s) => [s.registerId, s]));
    const ref = (id: string) => {
      const r = registerOf.get(id)!;
      return {
        id: r.id,
        name: r.name,
        code: r.code,
        kind: r.kind,
        branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
      };
    };
    return rows.map((t) => {
      const from = shiftOf.get(t.fromShiftId)!;
      const to = t.toShiftId ? shiftOf.get(t.toShiftId) : null;
      const destination = openAt.get(t.toRegisterId);
      const transit = t.status === 'in_transit';
      return {
        id: t.id,
        number: t.number,
        status: t.status,
        from: { register: ref(t.fromRegisterId), shift: { id: from.id, number: from.number } },
        to: { register: ref(t.toRegisterId), shift: to ? { id: to.id, number: to.number } : null },
        currency: t.currency,
        amount: amount(t.amount, t.currency),
        note: t.note,
        createdAt: t.createdAt.toISOString(),
        createdBy: memberOf(members, t.createdBy),
        receivedAt: t.receivedAt?.toISOString() ?? null,
        receivedBy: memberOf(members, t.receivedBy),
        cancelledAt: t.cancelledAt?.toISOString() ?? null,
        cancelledBy: memberOf(members, t.cancelledBy),
        cancelReason: t.cancelReason,
        can: {
          receive: transit && !!destination && within(ctx, 'cash.operate', this.owned(destination)),
          cancel:
            transit && from.status === 'open' && within(ctx, 'cash.operate', this.owned(from)),
        },
        version: t.version,
      };
    });
  }

  owned(s: { branchId: string; openedBy: string }) {
    return { branchId: s.branchId, ownerId: s.openedBy };
  }

  async load(tx: Tx, id: string): Promise<ShiftRow> {
    const s = await tx.cashShift.findUnique({ where: { id }, include: { counts: true } });
    if (!s) throw notFound();
    return s;
  }

  async event(
    tx: Tx,
    action: string,
    eventType: DomainEventType,
    e: { entityType: string; id: string; branchId: string | null; context: Prisma.InputJsonObject },
  ) {
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: e.entityType,
      entityId: e.id,
      branchId: e.branchId,
      context: e.context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: e.entityType,
      entityId: e.id,
      payload: e.context,
    });
  }
}
