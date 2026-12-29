import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CancelCashTransfer,
  type CashAuditDto,
  type CashSettingsDto,
  type CashShiftDto,
  type CashTransferDto,
  type CashTransferPage,
  type CashTransferQuery,
  type CorrectClosure,
  type CreateCashAudit,
  type CreateCashTransfer,
  type DecideCashDifference,
  type ReceiveCashTransfer,
  type TreasuryDto,
  type UpdateCashSettings,
} from '@commerce/contracts';
import { newId } from '@commerce/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { branchesWith, branchFilter } from '../inventory/inventory-common';
import {
  amount,
  assertCan,
  assertVersion,
  branchRefs,
  conflict,
  D,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
  within,
  ZERO,
  type Dec,
} from '../ops/ops-common';
import { CashService } from './cash.service';

/**
 * Control del efectivo (02 §7): entregas entre cajas (movimientos internos, ni ingreso ni gasto),
 * arqueos con aprobación de diferencias, aprobación de diferencias de cierre, corrección
 * excepcional de cierres confirmados y la vista de tesorería.
 */
@Injectable()
export class TreasuryService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly cash: CashService,
  ) {}

  // ── Entregas entre cajas ─────────────────────────────────────
  send(input: CreateCashTransfer): Promise<CashTransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const shift = await this.cash.lockOpen(tx, ctx, input.fromShiftId);
      const target = await this.cash.transferTarget(tx, shift, input.toRegisterId);
      const value = new D(input.amount);
      const available = (await this.cash.expected(tx, shift.id)).get(input.currency);
      if (!available) throw invalid('currency', 'not_in_shift');
      if (available.lt(value)) throw conflict('amount', 'insufficient_cash');
      const id = await this.cash.createTransfer(
        tx,
        ctx,
        shift,
        target,
        input.currency,
        value,
        input.note,
        false,
      );
      return this.transferOf(tx, ctx, id);
    });
  }

  /** La entrega entra al turno abierto de la caja destino. */
  receive(id: string, input: ReceiveCashTransfer): Promise<CashTransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.lockTransfer(tx, id, input.version);
      const destination = await tx.cashShift.findFirst({
        where: { registerId: t.toRegisterId, status: 'open' },
      });
      if (!destination) throw conflict('toRegisterId', 'no_open_shift');
      const shift = await this.cash.lockOpen(tx, ctx, destination.id);
      await this.cash.recordMovement(
        tx,
        {
          shiftId: shift.id,
          kind: 'transfer_in',
          currency: t.currency,
          amount: t.amount,
          sourceType: 'cash_transfer',
          sourceId: t.id,
          note: t.note,
        },
        ctx.memberId,
      );
      await tx.cashTransfer.update({
        where: { id },
        data: {
          status: 'received',
          toShiftId: shift.id,
          receivedAt: new Date(),
          receivedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.cash.event(tx, 'cash_transfer.received', DomainEventType.cashTransferReceived, {
        entityType: 'cash_transfer',
        id,
        branchId: shift.branchId,
        context: {
          number: t.number,
          toShift: shift.number,
          currency: t.currency,
          amount: amount(t.amount, t.currency),
        },
      });
      return this.transferOf(tx, ctx, id);
    });
  }

  /** Sólo en tránsito y con el turno de origen abierto: el efectivo vuelve a ese turno. */
  cancel(id: string, input: CancelCashTransfer): Promise<CashTransferDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.lockTransfer(tx, id, input.version);
      const from = await this.cash.load(tx, t.fromShiftId);
      if (from.status !== 'open') throw conflict('status', 'shift_closed');
      await this.cash.lockOpen(tx, ctx, from.id);
      await this.cash.recordMovement(
        tx,
        {
          shiftId: from.id,
          kind: 'transfer_out',
          currency: t.currency,
          amount: t.amount,
          sourceType: 'cash_transfer',
          sourceId: t.id,
          note: input.reason,
        },
        ctx.memberId,
      );
      await tx.cashTransfer.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: ctx.memberId,
          cancelReason: input.reason,
          version: { increment: 1 },
        },
      });
      await this.cash.event(tx, 'cash_transfer.cancelled', DomainEventType.cashTransferCancelled, {
        entityType: 'cash_transfer',
        id,
        branchId: from.branchId,
        context: { number: t.number, reason: input.reason },
      });
      return this.transferOf(tx, ctx, id);
    });
  }

  transfers(query: CashTransferQuery): Promise<CashTransferPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const registers = await this.visibleRegisters(tx, ctx);
      const ids = query.registerId ? registers.filter((r) => r === query.registerId) : registers;
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.cashTransfer.findMany({
        where: {
          AND: [
            { OR: [{ fromRegisterId: { in: ids } }, { toRegisterId: { in: ids } }] },
            query.status ? { status: query.status } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return {
        items: await this.cash.transferDtos(tx, ctx, result.items),
        nextCursor: result.nextCursor,
      };
    });
  }

  private async lockTransfer(tx: Tx, id: string, version: number) {
    await tx.$executeRaw`SELECT id FROM cash_transfer WHERE id = ${id}::uuid FOR UPDATE`;
    const t = await tx.cashTransfer.findUnique({ where: { id } });
    if (!t) throw notFound();
    const visible = await this.visibleRegisters(tx, this.access.current());
    if (!visible.includes(t.fromRegisterId) && !visible.includes(t.toRegisterId)) {
      throw notFound();
    }
    assertVersion(t.version, version);
    if (t.status !== 'in_transit') throw conflict('status', 'not_in_transit');
    return t;
  }

  private async transferOf(tx: Tx, ctx: AccessContext, id: string) {
    const row = await tx.cashTransfer.findUniqueOrThrow({ where: { id } });
    return (await this.cash.transferDtos(tx, ctx, [row]))[0]!;
  }

  private async visibleRegisters(tx: Tx, ctx: AccessContext): Promise<string[]> {
    const rows = await tx.cashRegister.findMany({
      where: branchFilter(branchesWith(ctx, 'cash.view')),
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  // ── Arqueos ──────────────────────────────────────────────────
  /**
   * Conteo dentro de un turno abierto. Dentro de la tolerancia, o si quien cuenta puede aprobar,
   * la diferencia se aprueba y se ajusta el esperado; si no, queda pendiente de aprobación.
   */
  createAudit(shiftId: string, input: CreateCashAudit): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const shift = await this.cash.lockOpen(tx, ctx, shiftId);
      const expected = await this.cash.expected(tx, shiftId);
      const counted = new Map(input.counts.map((c) => [c.currency, new D(c.amount)]));
      for (const currency of expected.keys()) {
        if (!counted.has(currency)) throw invalid('counts', 'missing_currency');
      }
      const lines = [...counted.entries()].map(([currency, declared]) => {
        const e = expected.get(currency) ?? ZERO;
        return { currency, expected: e, declared, difference: declared.minus(e) };
      });
      const tolerance = await this.cash.tolerance(tx);
      const exceeds = lines.some((l) => l.difference.abs().gt(tolerance));
      if (exceeds && !input.reason) throw invalid('reason', 'required');
      const hasDifference = lines.some((l) => !l.difference.isZero());
      const approver = within(ctx, 'cash.difference.approve', this.cash.owned(shift));
      const status = !hasDifference ? 'none' : !exceeds || approver ? 'approved' : 'pending';
      const id = newId();
      const number = await nextNumber(tx, 'cash_audit', 'AQ');
      const now = new Date();
      await tx.cashAudit.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          shiftId,
          branchId: shift.branchId,
          status,
          reason: input.reason,
          note: input.note,
          createdBy: ctx.memberId,
          ...(status === 'approved' ? { decidedAt: now, decidedBy: ctx.memberId } : {}),
          lines: {
            create: lines.map((l) => ({
              id: newId(),
              currency: l.currency,
              expected: l.expected,
              declared: l.declared,
              difference: l.difference,
            })),
          },
        },
      });
      if (status === 'approved') await this.adjust(tx, ctx, shiftId, id, number, lines);
      await this.cash.event(tx, 'cash_audit.recorded', DomainEventType.cashAuditRecorded, {
        entityType: 'cash_shift',
        id: shiftId,
        branchId: shift.branchId,
        context: {
          number,
          shift: shift.number,
          status,
          lines: lines.map((l) => ({
            currency: l.currency,
            expected: amount(l.expected, l.currency),
            declared: amount(l.declared, l.currency),
            difference: amount(l.difference, l.currency),
          })),
          ...(input.reason ? { reason: input.reason } : {}),
        },
      });
      return this.cash.detailOf(tx, ctx, shiftId);
    });
  }

  decideAudit(
    id: string,
    input: DecideCashDifference,
    outcome: 'approved' | 'rejected',
  ): Promise<CashAuditDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM cash_audit WHERE id = ${id}::uuid FOR UPDATE`;
      const a = await tx.cashAudit.findUnique({ where: { id }, include: { lines: true } });
      if (!a) throw notFound();
      await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${a.shiftId}::uuid FOR UPDATE`;
      const shift = await this.cash.load(tx, a.shiftId);
      assertCan(ctx, 'cash.view', 'cash.difference.approve', this.cash.owned(shift));
      assertVersion(a.version, input.version);
      if (a.status !== 'pending') throw conflict('status', 'not_pending');
      await tx.cashAudit.update({
        where: { id },
        data: {
          status: outcome,
          decidedAt: new Date(),
          decidedBy: ctx.memberId,
          decisionNote: input.note,
          version: { increment: 1 },
        },
      });
      // Aprobada con el turno abierto: el esperado se ajusta a lo contado. Con el turno ya
      // cerrado, la diferencia quedó reflejada en el cierre.
      if (outcome === 'approved' && shift.status === 'open') {
        await this.adjust(tx, ctx, shift.id, a.id, a.number, a.lines);
      }
      await this.cash.event(tx, `cash_audit.${outcome}`, DomainEventType.cashDifferenceDecided, {
        entityType: 'cash_shift',
        id: shift.id,
        branchId: shift.branchId,
        context: {
          number: a.number,
          shift: shift.number,
          outcome,
          ...(input.note ? { note: input.note } : {}),
        },
      });
      const row = await tx.cashAudit.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      return (await this.cash.auditDtos(tx, ctx, [row]))[0]!;
    });
  }

  private async adjust(
    tx: Tx,
    ctx: AccessContext,
    shiftId: string,
    auditId: string,
    number: string,
    lines: { currency: string; difference: Dec }[],
  ) {
    for (const l of lines.filter((x) => !new D(x.difference).isZero())) {
      await this.cash.recordMovement(
        tx,
        {
          shiftId,
          kind: 'adjustment',
          currency: l.currency,
          amount: l.difference,
          sourceType: 'cash_audit',
          sourceId: auditId,
          note: number,
        },
        ctx.memberId,
      );
    }
  }

  /** Aprobación o rechazo de la diferencia de un cierre. */
  decideShift(
    id: string,
    input: DecideCashDifference,
    outcome: 'approved' | 'rejected',
  ): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${id}::uuid FOR UPDATE`;
      const shift = await this.cash.load(tx, id);
      assertCan(ctx, 'cash.view', 'cash.difference.approve', this.cash.owned(shift));
      assertVersion(shift.version, input.version);
      if (shift.differenceStatus !== 'pending') throw conflict('status', 'not_pending');
      await tx.cashShift.update({
        where: { id },
        data: {
          differenceStatus: outcome,
          differenceDecidedAt: new Date(),
          differenceDecidedBy: ctx.memberId,
          differenceNote: input.note,
          version: { increment: 1 },
        },
      });
      await this.cash.event(
        tx,
        `cash_shift.difference_${outcome}`,
        DomainEventType.cashDifferenceDecided,
        {
          entityType: 'cash_shift',
          id,
          branchId: shift.branchId,
          context: { number: shift.number, outcome, ...(input.note ? { note: input.note } : {}) },
        },
      );
      return this.cash.detailOf(tx, ctx, id);
    });
  }

  // ── Corrección excepcional de un cierre ──────────────────────
  correct(id: string, input: CorrectClosure): Promise<CashShiftDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'cash.closure.correct')) {
        throw new AppError(ErrorCode.forbidden, 'cash.closure.correct');
      }
      await tx.$executeRaw`SELECT id FROM cash_shift WHERE id = ${id}::uuid FOR UPDATE`;
      const shift = await this.cash.load(tx, id);
      if (!within(ctx, 'cash.view', this.cash.owned(shift))) throw notFound();
      if (shift.status !== 'closed') throw conflict('status', 'not_closed');
      const count = shift.counts.find((c) => c.currency === input.currency);
      if (!count) throw invalid('currency', 'not_in_shift');
      const previous = (await this.cash.corrected(tx, id)).get(input.currency) ?? count.declared;
      const declared = new D(input.declared);
      if (declared.eq(previous)) throw invalid('declared', 'unchanged');
      if (declared.lt(count.withdrawn)) throw invalid('declared', 'below_withdrawn');
      await tx.cashClosureCorrection.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          shiftId: id,
          currency: input.currency,
          previousDeclared: previous,
          declared,
          reason: input.reason,
          createdBy: ctx.memberId,
        },
      });
      await tx.cashShift.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.cash.event(
        tx,
        'cash_shift.closure_corrected',
        DomainEventType.cashClosureCorrected,
        {
          entityType: 'cash_shift',
          id,
          branchId: shift.branchId,
          context: {
            number: shift.number,
            currency: input.currency,
            previousDeclared: amount(previous, input.currency),
            declared: amount(declared, input.currency),
            reason: input.reason,
            exception: 'cash.closure.correct',
          },
        },
      );
      return this.cash.detailOf(tx, ctx, id);
    });
  }

  // ── Ajustes ──────────────────────────────────────────────────
  settings(): Promise<CashSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const s = await tx.cashSettings.findFirst();
      return {
        differenceTolerance: new D(s?.differenceTolerance ?? 0).toFixed(2),
        version: s?.version ?? 1,
      };
    });
  }

  updateSettings(input: UpdateCashSettings): Promise<CashSettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await tx.cashSettings.findFirst();
      assertVersion(s?.version ?? 1, input.version);
      const row = s
        ? await tx.cashSettings.update({
            where: { organizationId: s.organizationId },
            data: {
              differenceTolerance: input.differenceTolerance,
              updatedBy: ctx.memberId,
              version: { increment: 1 },
            },
          })
        : await tx.cashSettings.create({
            data: {
              organizationId: currentOrganizationId(),
              differenceTolerance: input.differenceTolerance,
              updatedBy: ctx.memberId,
              version: 2,
            },
          });
      const context = { differenceTolerance: input.differenceTolerance };
      await this.cash.event(tx, 'cash.settings_updated', DomainEventType.cashSettingsUpdated, {
        entityType: 'cash_settings',
        id: currentOrganizationId(),
        branchId: null,
        context,
      });
      return {
        differenceTolerance: new D(row.differenceTolerance).toFixed(2),
        version: row.version,
      };
    });
  }

  // ── Tesorería ────────────────────────────────────────────────
  treasury(): Promise<TreasuryDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const registers = await tx.cashRegister.findMany({
        where: branchFilter(branchesWith(ctx, 'cash.view')),
        orderBy: [{ kind: 'desc' }, { code: 'asc' }],
      });
      const ids = registers.map((r) => r.id);
      const [openShifts, branches, transferRows, pendingAudits, pendingShifts] = await Promise.all([
        tx.cashShift.findMany({ where: { registerId: { in: ids }, status: 'open' } }),
        branchRefs(
          tx,
          registers.map((r) => r.branchId),
        ),
        tx.cashTransfer.findMany({
          where: {
            status: 'in_transit',
            OR: [{ fromRegisterId: { in: ids } }, { toRegisterId: { in: ids } }],
          },
          orderBy: { createdAt: 'asc' },
        }),
        tx.cashAudit.findMany({
          where: { status: 'pending', branchId: { in: registers.map((r) => r.branchId) } },
          include: { lines: true },
          orderBy: { createdAt: 'asc' },
        }),
        tx.cashShift.findMany({
          where: { registerId: { in: ids }, differenceStatus: 'pending' },
          include: { counts: true },
          orderBy: { closedAt: 'asc' },
        }),
      ]);
      const openOf = new Map(openShifts.map((s) => [s.registerId, s]));
      const members = await memberRefs(tx, [
        ...openShifts.map((s) => s.openedBy),
        ...pendingAudits.map((a) => a.createdBy),
        ...pendingShifts.map((s) => s.closedBy),
      ]);
      const totals = new Map<string, { amount: Dec; inTransit: Dec }>();
      const total = (currency: string) => {
        const t = totals.get(currency) ?? { amount: ZERO, inTransit: ZERO };
        totals.set(currency, t);
        return t;
      };
      const rows: TreasuryDto['registers'] = [];
      for (const r of registers) {
        const open = openOf.get(r.id);
        const last = open ? null : await this.cash.lastClosed(tx, r.id);
        const balances = open
          ? await this.cash.expected(tx, open.id)
          : last
            ? await this.cash.remainingOf(tx, last)
            : new Map<string, Dec>();
        for (const [currency, v] of balances)
          total(currency).amount = total(currency).amount.plus(v);
        rows.push({
          register: {
            id: r.id,
            name: r.name,
            code: r.code,
            kind: r.kind,
            branch: branches.get(r.branchId) ?? { id: r.branchId, name: '—' },
          },
          isActive: r.isActive,
          openShift: open
            ? {
                id: open.id,
                number: open.number,
                openedAt: open.openedAt.toISOString(),
                openedBy: memberOf(members, open.openedBy),
              }
            : null,
          balances: [...balances.entries()].map(([currency, v]) => ({
            currency,
            amount: amount(v, currency),
          })),
          lastClosedAt: last?.closedAt?.toISOString() ?? null,
        });
      }
      for (const t of transferRows) {
        total(t.currency).inTransit = total(t.currency).inTransit.plus(t.amount);
      }
      const registerOf = new Map(registers.map((r) => [r.id, r]));
      const auditShifts = await tx.cashShift.findMany({
        where: { id: { in: pendingAudits.map((a) => a.shiftId) } },
      });
      const shiftOf = new Map(auditShifts.map((s) => [s.id, s]));
      const visible = (s: { branchId: string; openedBy: string }) =>
        within(ctx, 'cash.view', this.cash.owned(s));
      const regRef = (id: string) => {
        const r = registerOf.get(id)!;
        return { id: r.id, name: r.name, code: r.code };
      };
      const pending: TreasuryDto['pending'] = [
        ...pendingAudits
          .filter(
            (a) => shiftOf.has(a.shiftId) && registerOf.has(shiftOf.get(a.shiftId)!.registerId),
          )
          .filter((a) => visible(shiftOf.get(a.shiftId)!))
          .map((a) => {
            const s = shiftOf.get(a.shiftId)!;
            return {
              type: 'audit' as const,
              id: a.id,
              number: a.number,
              shiftId: s.id,
              register: regRef(s.registerId),
              branch: branches.get(a.branchId) ?? { id: a.branchId, name: '—' },
              lines: a.lines.map((l) => ({
                currency: l.currency,
                expected: amount(l.expected, l.currency),
                declared: amount(l.declared, l.currency),
                difference: amount(l.difference, l.currency),
              })),
              reason: a.reason,
              createdAt: a.createdAt.toISOString(),
              createdBy: memberOf(members, a.createdBy),
              version: a.version,
            };
          }),
        ...pendingShifts.filter(visible).map((s) => ({
          type: 'shift' as const,
          id: s.id,
          number: s.number,
          shiftId: s.id,
          register: regRef(s.registerId),
          branch: branches.get(s.branchId) ?? { id: s.branchId, name: '—' },
          lines: s.counts.map((c) => ({
            currency: c.currency,
            expected: amount(c.expected, c.currency),
            declared: amount(c.declared, c.currency),
            difference: amount(c.difference, c.currency),
          })),
          reason: s.differenceReason,
          createdAt: (s.closedAt ?? s.openedAt).toISOString(),
          createdBy: memberOf(members, s.closedBy),
          version: s.version,
        })),
      ];
      return {
        registers: rows,
        totals: [...totals.entries()].map(([currency, t]) => ({
          currency,
          amount: amount(t.amount, currency),
          inTransit: amount(t.inTransit, currency),
        })),
        inTransit: await this.cash.transferDtos(tx, ctx, transferRows),
        pending,
      };
    });
  }
}
