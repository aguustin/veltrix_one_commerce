import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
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
import { AuditService } from '../audit/audit.service';
import { conflict, orgContext } from '../catalog/catalog-common';
import { nextNumber } from '../inventory/inventory-common';

const D = Prisma.Decimal;
type Row = Prisma.FinanceObligationGetPayload<object>;

/** Lo que otro módulo necesita para originar una obligación (contrato, P01). */
export interface ObligationInput {
  direction: ObligationDirection;
  supplierId: string;
  branchId: string | null;
  sourceType: string;
  sourceId: string;
  description: string;
  currency: string;
  amount: string;
  issuedOn: string;
  dueOn: string | null;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * Obligaciones de Finanzas (02 §9, P01). Finanzas es su única dueña: los demás módulos las crean
 * y las anulan sólo a través de este servicio, que nunca reciben ni devuelven filas para editar.
 * Los pagos (Etapa 6 en adelante) actualizan `paidAmount` y el estado.
 */
@Injectable()
export class ObligationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Contrato para otros módulos (dentro de su transacción) ───
  async createFromSource(tx: Tx, input: ObligationInput, actor: string | null) {
    const amount = new D(input.amount);
    if (amount.lte(0)) throw conflict('total', 'invalid_money');
    const id = newId();
    const number = await nextNumber(tx, 'finance_obligation', 'OB');
    await tx.financeObligation.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        number,
        direction: input.direction,
        status: 'open',
        supplierId: input.supplierId,
        branchId: input.branchId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        description: input.description.slice(0, 300),
        currency: input.currency,
        amount,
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
        amount: amount.toFixed(),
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
    if (row.paidAmount.gt(0)) throw conflict('status', 'obligation_paid');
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
      payload: { number: row.number, source: { type: sourceType, id: sourceId } },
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
      where: { supplierId, status: { in: ['open', 'partially_paid'] } },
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
            query.overdue === 'true'
              ? { status: { in: ['open', 'partially_paid'] }, dueOn: { lt: asDate(today) } }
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

  summary(): Promise<ObligationSummary> {
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const soon = new Date(asDate(today).getTime() + 7 * 86_400_000);
      const rows = await tx.financeObligation.findMany({
        where: { status: { in: ['open', 'partially_paid'] } },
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
    const supplierIds = [...new Set(rows.map((r) => r.supplierId))];
    const branchIds = [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))];
    const invoiceIds = rows
      .filter((r) => r.sourceType === 'purchase_invoice')
      .map((r) => r.sourceId);
    const [suppliers, branches, invoices] = await Promise.all([
      tx.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, name: true },
      }),
      tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }),
      tx.purchaseInvoice.findMany({
        where: { id: { in: invoiceIds } },
        select: { id: true, number: true },
      }),
    ]);
    const sup = new Map(suppliers.map((s) => [s.id, s.name]));
    const br = new Map(branches.map((b) => [b.id, b]));
    const inv = new Map(invoices.map((i) => [i.id, i.number]));
    return rows.map((r) => {
      const outstanding = r.amount.minus(r.paidAmount);
      const active = r.status === 'open' || r.status === 'partially_paid';
      return {
        id: r.id,
        number: r.number,
        direction: r.direction,
        status: r.status,
        counterparty: {
          type: 'supplier' as const,
          id: r.supplierId,
          name: sup.get(r.supplierId) ?? '—',
        },
        branch: r.branchId ? (br.get(r.branchId) ?? { id: r.branchId, name: '—' }) : null,
        source: { type: r.sourceType, id: r.sourceId, number: inv.get(r.sourceId) ?? null },
        description: r.description,
        currency: r.currency,
        amount: r.amount.toFixed(),
        paidAmount: r.paidAmount.toFixed(),
        outstanding: outstanding.toFixed(),
        issuedOn: day(r.issuedOn)!,
        dueOn: day(r.dueOn),
        overdue: active && !!r.dueOn && day(r.dueOn)! < today && outstanding.gt(0),
        createdAt: r.createdAt.toISOString(),
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        cancelReason: r.cancelReason,
        version: r.version,
      };
    });
  }
}
