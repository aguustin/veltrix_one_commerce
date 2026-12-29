import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type CreateObligation,
  type ObligationDetailDto,
  type ObligationDirection,
  type ObligationDto,
  type ObligationPage,
  type ObligationQuery,
  type ObligationSummary,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import { localDate, newId, type Clock } from '@commerce/shared';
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
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  nextNumber,
  notFound,
  orgContext,
} from '../ops/ops-common';
import { ACTIVE_OBLIGATION, counterpartyOf, obligationStatus, supplierMap } from './finance-common';

type Row = Prisma.FinanceObligationGetPayload<object>;

/** Lo que otro módulo necesita para originar una obligación (contrato, P01). */
export interface ObligationInput {
  direction: ObligationDirection;
  supplierId: string | null;
  /** Contraparte sin proveedor registrado (alquiler, impuestos, servicios). */
  counterpartyName?: string | null;
  branchId: string | null;
  sourceType: string;
  sourceId: string;
  description: string;
  currency: string;
  amount: string;
  issuedOn: string;
  dueOn: string | null;
}

/**
 * Obligaciones de Finanzas (02 §9). Finanzas es su única dueña: los demás módulos las crean
 * y las anulan sólo a través de este servicio, que nunca reciben ni devuelven filas para editar.
 * Los pagos de Finanzas actualizan lo pagado y el estado con sus imputaciones.
 */
@Injectable()
export class ObligationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Contrato para otros módulos (dentro de su transacción) ───
  async createFromSource(tx: Tx, input: ObligationInput, actor: string | null, id = newId()) {
    const value = new D(input.amount);
    if (value.lte(0)) throw conflict('total', 'invalid_money');
    if (!input.supplierId && !input.counterpartyName) throw invalid('counterpartyName', 'required');
    const number = await nextNumber(tx, 'finance_obligation', 'OB');
    await tx.financeObligation.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        direction: input.direction,
        status: 'open',
        supplierId: input.supplierId,
        counterpartyName: input.supplierId ? null : (input.counterpartyName ?? null),
        branchId: input.branchId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        description: input.description.slice(0, 300),
        currency: input.currency,
        amount: value,
        issuedOn: asDate(input.issuedOn),
        dueOn: input.dueOn ? asDate(input.dueOn) : null,
        createdBy: actor,
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.obligationCreated,
      entityType: 'finance_obligation',
      entityId: id,
      payload: {
        number,
        direction: input.direction,
        supplierId: input.supplierId,
        currency: input.currency,
        amount: value.toFixed(),
        dueOn: input.dueOn,
        source: { type: input.sourceType, id: input.sourceId },
      },
    });
    await this.audit.record(tx, {
      category: 'operations',
      action: 'finance_obligation.created',
      entityType: 'finance_obligation',
      entityId: id,
      branchId: input.branchId,
      context: { number, direction: input.direction, sourceType: input.sourceType },
    });
    return { id, number };
  }

  /** Anula la obligación de un documento que se anuló. No se puede si ya tiene pagos. */
  async cancelFromSource(
    tx: Tx,
    sourceType: string,
    sourceId: string,
    reason: string,
    actor: string | null,
  ): Promise<void> {
    const row = await tx.financeObligation.findFirst({ where: { sourceType, sourceId } });
    if (!row || row.status === 'cancelled') return;
    await this.cancelRow(tx, row, reason, actor);
  }

  private async cancelRow(tx: Tx, row: Row, reason: string, actor: string | null) {
    await tx.$executeRaw`SELECT id FROM finance_obligation WHERE id = ${row.id}::uuid FOR UPDATE`;
    const fresh = await tx.financeObligation.findUnique({ where: { id: row.id } });
    if (fresh!.paidAmount.gt(0)) throw conflict('status', 'obligation_paid');
    await tx.financeObligation.update({
      where: { id: row.id },
      data: {
        status: 'cancelled',
        cancelledAt: this.clock.now(),
        cancelledBy: actor,
        cancelReason: reason.slice(0, 300),
        version: { increment: 1 },
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.obligationCancelled,
      entityType: 'finance_obligation',
      entityId: row.id,
      payload: { number: row.number, source: { type: row.sourceType, id: row.sourceId } },
    });
    await this.audit.record(tx, {
      category: 'operations',
      action: 'finance_obligation.cancelled',
      entityType: 'finance_obligation',
      entityId: row.id,
      branchId: row.branchId,
      context: { number: row.number, reason },
    });
  }

  /** Saldo pendiente con un proveedor, por moneda. */
  async balances(tx: Tx, supplierId: string) {
    const rows = await tx.financeObligation.groupBy({
      by: ['currency', 'direction'],
      where: { supplierId, status: { in: ACTIVE_OBLIGATION } },
      _sum: { amount: true, paidAmount: true },
    });
    const out = new Map<string, { currency: string; payable: string; receivable: string }>();
    for (const r of rows) {
      const acc = out.get(r.currency) ?? { currency: r.currency, payable: '0', receivable: '0' };
      const value = new D(r._sum.amount ?? 0).minus(r._sum.paidAmount ?? 0).toFixed();
      acc[r.direction] = value;
      out.set(r.currency, acc);
    }
    return [...out.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  }

  /** Estado y saldo de las obligaciones de varios documentos. */
  async bySource(tx: Tx, sourceType: string, sourceIds: string[]) {
    const rows = sourceIds.length
      ? await tx.financeObligation.findMany({ where: { sourceType, sourceId: { in: sourceIds } } })
      : [];
    return new Map(
      rows.map((r) => [
        r.sourceId,
        {
          id: r.id,
          number: r.number,
          status: r.status,
          outstanding: r.amount.minus(r.paidAmount).toFixed(),
        },
      ]),
    );
  }

  /**
   * Imputa (o desimputa, con importe negativo) a una obligación bloqueada. Valida dirección,
   * moneda, contraparte y saldo.
   */
  async allocate(
    tx: Tx,
    obligationId: string,
    value: Prisma.Decimal,
    expect: {
      direction: ObligationDirection;
      currency: string;
      supplierId: string | null;
      counterpartyName: string | null;
      field: string;
    } | null,
  ): Promise<Row> {
    await tx.$executeRaw`SELECT id FROM finance_obligation WHERE id = ${obligationId}::uuid FOR UPDATE`;
    const o = await tx.financeObligation.findUnique({ where: { id: obligationId } });
    if (!o) throw invalid(expect?.field ?? 'obligationId', 'not_found');
    if (expect) {
      const field = expect.field;
      if (!ACTIVE_OBLIGATION.includes(o.status)) throw conflict(field, 'not_open');
      if (o.direction !== expect.direction) throw invalid(field, 'direction_mismatch');
      if (o.currency !== expect.currency) throw invalid(field, 'currency_mismatch');
      const sameParty = expect.supplierId
        ? o.supplierId === expect.supplierId
        : !o.supplierId &&
          (o.counterpartyName ?? '').trim().toLowerCase() ===
            (expect.counterpartyName ?? '').trim().toLowerCase();
      if (!sameParty) throw invalid(field, 'counterparty_mismatch');
      if (value.gt(o.amount.minus(o.paidAmount))) throw invalid(field, 'exceeds_outstanding');
    }
    const paid = Prisma.Decimal.max(o.paidAmount.plus(value), 0);
    return tx.financeObligation.update({
      where: { id: o.id },
      data: {
        paidAmount: paid,
        status: o.status === 'cancelled' ? 'cancelled' : obligationStatus(o.amount, paid),
        version: { increment: 1 },
      },
    });
  }

  // ── Obligaciones manuales ────────────────────────────────────
  create(input: CreateObligation): Promise<ObligationDetailDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (input.supplierId) {
        const s = await tx.supplier.findUnique({ where: { id: input.supplierId } });
        if (!s) throw invalid('supplierId', 'not_found');
      }
      if (input.branchId) {
        const b = await tx.branch.findUnique({ where: { id: input.branchId } });
        if (!b) throw invalid('branchId', 'not_found');
      }
      const id = newId();
      await this.createFromSource(
        tx,
        {
          direction: input.direction,
          supplierId: input.supplierId,
          counterpartyName: input.counterpartyName,
          branchId: input.branchId,
          sourceType: 'manual',
          sourceId: id,
          description: input.description,
          currency: input.currency,
          amount: input.amount,
          issuedOn: input.issuedOn,
          dueOn: input.dueOn,
        },
        ctx.memberId,
        id,
      );
      return this.detailOf(tx, id);
    });
  }

  /** Sólo las manuales sin pagos: las demás se anulan desde el documento que las originó. */
  cancel(id: string, reason: string, version: number): Promise<ObligationDetailDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await tx.financeObligation.findUnique({ where: { id } });
      if (!o) throw notFound();
      assertVersion(o.version, version);
      if (o.sourceType !== 'manual') throw conflict('source', 'cancel_from_source');
      if (o.status === 'cancelled') throw conflict('status', 'not_open');
      await this.cancelRow(tx, o, reason, ctx.memberId);
      return this.detailOf(tx, id);
    });
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: ObligationQuery): Promise<ObligationPage> {
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const page = keyset(
        [
          { field: 'dueOn', dir: 'asc', nullable: true, date: true },
          { field: 'createdAt', dir: 'desc', date: true },
        ],
        query.cursor,
        query.limit,
      );
      const rows = await tx.financeObligation.findMany({
        where: {
          AND: [
            query.direction ? { direction: query.direction } : {},
            query.status ? { status: query.status } : {},
            query.supplierId ? { supplierId: query.supplierId } : {},
            query.currency ? { currency: query.currency } : {},
            query.outstanding === 'true' ? { status: { in: ACTIVE_OBLIGATION } } : {},
            query.overdue === 'true'
              ? { status: { in: ACTIVE_OBLIGATION }, dueOn: { lt: asDate(today) } }
              : {},
            query.q
              ? {
                  OR: [
                    { number: { contains: query.q, mode: 'insensitive' } },
                    { description: { contains: query.q, mode: 'insensitive' } },
                    { counterpartyName: { contains: query.q, mode: 'insensitive' } },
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
      return { items: await this.toDtos(tx, result.items, today), nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<ObligationDetailDto> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  private async detailOf(tx: Tx, id: string): Promise<ObligationDetailDto> {
    const o = await tx.financeObligation.findUnique({ where: { id } });
    if (!o) throw notFound();
    const [dto] = await this.toDtos(tx, [o], await this.today(tx));
    const allocations = await tx.financeAllocation.findMany({
      where: { obligationId: id },
      include: { payment: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...dto!,
      allocations: allocations.map((a) => ({
        id: a.id,
        amount: amount(a.amount, o.currency),
        createdAt: a.createdAt.toISOString(),
        payment: {
          id: a.payment.id,
          number: a.payment.number,
          method: a.payment.method,
          status: a.payment.status,
          occurredOn: day(a.payment.occurredOn)!,
        },
      })),
    };
  }

  summary(): Promise<ObligationSummary> {
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const settings = await tx.financeSettings.findFirst();
      const soon = new Date(asDate(today).getTime() + (settings?.dueSoonDays ?? 7) * 86_400_000);
      const rows = await tx.financeObligation.findMany({
        where: { status: { in: ACTIVE_OBLIGATION } },
        select: { currency: true, direction: true, amount: true, paidAmount: true, dueOn: true },
      });
      const out = new Map<
        string,
        Record<'payable' | 'receivable' | 'overdue' | 'dueSoon', Prisma.Decimal>
      >();
      for (const r of rows) {
        const acc = out.get(r.currency) ?? {
          payable: new D(0),
          receivable: new D(0),
          overdue: new D(0),
          dueSoon: new D(0),
        };
        const pending = r.amount.minus(r.paidAmount);
        acc[r.direction] = acc[r.direction].plus(pending);
        if (r.direction === 'payable' && r.dueOn) {
          if (r.dueOn < asDate(today)) acc.overdue = acc.overdue.plus(pending);
          else if (r.dueOn <= soon) acc.dueSoon = acc.dueSoon.plus(pending);
        }
        out.set(r.currency, acc);
      }
      return {
        items: [...out.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([currency, v]) => ({
            currency,
            payable: v.payable.toFixed(),
            receivable: v.receivable.toFixed(),
            overdue: v.overdue.toFixed(),
            dueSoon: v.dueSoon.toFixed(),
          })),
      };
    });
  }

  private async today(tx: Tx) {
    const { timezone } = await orgContext(tx);
    return localDate(this.clock.now(), timezone);
  }

  private async toDtos(tx: Tx, rows: Row[], today: string): Promise<ObligationDto[]> {
    const ctx = this.access.current();
    const branchIds = [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))];
    const of = (type: string) => rows.filter((r) => r.sourceType === type).map((r) => r.sourceId);
    const [suppliers, branches, invoices, expenses] = await Promise.all([
      supplierMap(
        tx,
        rows.map((r) => r.supplierId),
      ),
      branchRefs(tx, branchIds),
      tx.purchaseInvoice.findMany({
        where: { id: { in: of('purchase_invoice') } },
        select: { id: true, number: true },
      }),
      tx.financeExpense.findMany({
        where: { id: { in: of('finance_expense') } },
        select: { id: true, number: true },
      }),
    ]);
    const sourceNumber = new Map([
      ...invoices.map((i) => [i.id, i.number] as [string, string]),
      ...expenses.map((e) => [e.id, e.number] as [string, string]),
    ]);
    const pay = this.access.has(ctx, 'finance.pay');
    const manage = this.access.has(ctx, 'finance.manage');
    return rows.map((r) => {
      const outstanding = r.amount.minus(r.paidAmount);
      const active = ACTIVE_OBLIGATION.includes(r.status);
      return {
        id: r.id,
        number: r.number,
        direction: r.direction,
        status: r.status,
        counterparty: counterpartyOf(r, suppliers),
        branch: r.branchId ? (branches.get(r.branchId) ?? { id: r.branchId, name: '—' }) : null,
        source: {
          type: r.sourceType,
          id: r.sourceId,
          number: sourceNumber.get(r.sourceId) ?? null,
        },
        description: r.description,
        currency: r.currency,
        amount: amount(r.amount, r.currency),
        paidAmount: amount(r.paidAmount, r.currency),
        outstanding: amount(outstanding, r.currency),
        issuedOn: day(r.issuedOn)!,
        dueOn: day(r.dueOn),
        overdue: active && !!r.dueOn && day(r.dueOn)! < today && outstanding.gt(0),
        createdAt: r.createdAt.toISOString(),
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        cancelReason: r.cancelReason,
        can: {
          pay: pay && active && outstanding.gt(0),
          cancel: manage && active && r.sourceType === 'manual' && r.paidAmount.isZero(),
        },
        version: r.version,
      };
    });
  }
}
