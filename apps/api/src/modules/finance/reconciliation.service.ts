import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  type ImportStatement,
  type LineCandidates,
  type StatementDto,
  type StatementPage,
  type StatementQuery,
  type StatementRowDto,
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
  conflict,
  D,
  day,
  invalid,
  memberOf,
  memberRefs,
  nextNumber,
  notFound,
} from '../ops/ops-common';
import { linkStatementLine } from './finance-common';

type StatementRow = Prisma.FinanceStatementGetPayload<object>;
type MovementRow = Prisma.FinanceMovementGetPayload<object>;

/** Días de diferencia admitidos entre la fecha del extracto y la del movimiento al cruzar solo. */
const AUTO_MATCH_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Conciliación bancaria (02 §9). Se importa el extracto de una cuenta; cada línea se cruza sola con
 * un movimiento sin conciliar del mismo importe (primero por referencia, después por la fecha más
 * cercana) y el resto se cruza a mano, se convierte en un movimiento nuevo o se ignora.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  import(input: ImportStatement): Promise<StatementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const account = await tx.financeAccount.findUnique({ where: { id: input.accountId } });
      if (!account) throw invalid('accountId', 'not_found');
      if (input.periodFrom && input.periodTo && input.periodFrom > input.periodTo) {
        throw invalid('periodTo', 'invalid_range');
      }
      // Un extracto por cuenta a la vez: el cruce automático no debe competir consigo mismo.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('finance_statement'), hashtext(${account.id}))`;
      const id = newId();
      const number = await nextNumber(tx, 'finance_statement', 'EB');
      await tx.financeStatement.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          accountId: account.id,
          reference: input.reference,
          periodFrom: input.periodFrom ? asDate(input.periodFrom) : null,
          periodTo: input.periodTo ? asDate(input.periodTo) : null,
          closingBalance: input.closingBalance,
          note: input.note,
          createdBy: ctx.memberId,
          lines: {
            create: input.rows.map((r, position) => ({
              id: newId(),
              position,
              occurredOn: asDate(r.date),
              description: r.description,
              reference: r.reference,
              amount: r.amount,
            })),
          },
        },
      });
      const matched = await this.autoMatch(tx, id, account.id, ctx.memberId);
      const context = {
        number,
        account: account.name,
        lines: input.rows.length,
        matched,
      };
      await this.audit.record(tx, {
        category: 'operations',
        action: 'finance_statement.imported',
        entityType: 'finance_statement',
        entityId: id,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financeStatementImported,
        entityType: 'finance_statement',
        entityId: id,
        payload: context,
      });
      return this.detailOf(tx, id);
    });
  }

  /** Cruce automático, uno a uno. Devuelve cuántas líneas quedaron conciliadas. */
  private async autoMatch(tx: Tx, statementId: string, accountId: string, actor: string | null) {
    const lines = await tx.financeStatementLine.findMany({
      where: { statementId, status: 'unmatched' },
      orderBy: { position: 'asc' },
    });
    if (!lines.length) return 0;
    const pool = await tx.financeMovement.findMany({
      where: {
        accountId,
        reconciledAt: null,
        amount: { in: [...new Set(lines.map((l) => l.amount.toFixed()))].map((v) => new D(v)) },
      },
      orderBy: { occurredOn: 'asc' },
    });
    const used = new Set<string>();
    let matched = 0;
    for (const line of lines) {
      const candidates = pool.filter(
        (m) =>
          !used.has(m.id) &&
          new D(m.amount).eq(line.amount) &&
          Math.abs(m.occurredOn.getTime() - line.occurredOn.getTime()) <= AUTO_MATCH_DAYS * DAY_MS,
      );
      const byReference = line.reference
        ? candidates.find(
            (m) => m.reference && m.reference.toLowerCase() === line.reference!.toLowerCase(),
          )
        : undefined;
      const pick = byReference ?? this.nearest(candidates, line.occurredOn);
      if (!pick) continue;
      used.add(pick.id);
      await linkStatementLine(tx, line.id, pick.id, actor, this.clock.now());
      matched++;
    }
    return matched;
  }

  private nearest(candidates: MovementRow[], date: Date) {
    return candidates
      .slice()
      .sort(
        (a, b) =>
          Math.abs(a.occurredOn.getTime() - date.getTime()) -
          Math.abs(b.occurredOn.getTime() - date.getTime()),
      )[0];
  }

  list(query: StatementQuery): Promise<StatementPage> {
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.financeStatement.findMany({
        where: { AND: [query.accountId ? { accountId: query.accountId } : {}, page.where ?? {}] },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.rowDtos(tx, result.items), nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<StatementDto> {
    return this.tenantDb.run((tx) => this.detailOf(tx, id));
  }

  /** Movimientos sin conciliar de la cuenta con el mismo importe, del más cercano en fecha. */
  candidates(lineId: string): Promise<LineCandidates> {
    return this.tenantDb.run(async (tx) => {
      const line = await tx.financeStatementLine.findUnique({
        where: { id: lineId },
        include: { statement: { select: { accountId: true } } },
      });
      if (!line) throw notFound();
      const rows = await tx.financeMovement.findMany({
        where: { accountId: line.statement.accountId, reconciledAt: null, amount: line.amount },
        take: 50,
      });
      return {
        items: rows
          .sort(
            (a, b) =>
              Math.abs(a.occurredOn.getTime() - line.occurredOn.getTime()) -
              Math.abs(b.occurredOn.getTime() - line.occurredOn.getTime()),
          )
          .slice(0, 20)
          .map(brief),
      };
    });
  }

  match(lineId: string, movementId: string): Promise<StatementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const line = await tx.financeStatementLine.findUnique({ where: { id: lineId } });
      if (!line) throw notFound();
      await linkStatementLine(tx, lineId, movementId, ctx.memberId, this.clock.now());
      await this.lineEvent(tx, line.statementId, 'finance_statement.line_matched', {
        position: line.position + 1,
        movementId,
      });
      return this.detailOf(tx, line.statementId);
    });
  }

  unmatch(lineId: string): Promise<StatementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM finance_statement_line WHERE id = ${lineId}::uuid FOR UPDATE`;
      const line = await tx.financeStatementLine.findUnique({ where: { id: lineId } });
      if (!line) throw notFound();
      if (line.status !== 'matched' || !line.movementId) throw conflict('status', 'not_matched');
      await tx.financeMovement.update({
        where: { id: line.movementId },
        data: { reconciledAt: null, reconciledBy: null, statementLineId: null },
      });
      await tx.financeStatementLine.update({
        where: { id: lineId },
        data: {
          status: 'unmatched',
          movementId: null,
          decidedAt: this.clock.now(),
          decidedBy: ctx.memberId,
        },
      });
      await this.lineEvent(tx, line.statementId, 'finance_statement.line_unmatched', {
        position: line.position + 1,
      });
      return this.detailOf(tx, line.statementId);
    });
  }

  /** Una línea ignorada no espera conciliación (por ejemplo, un movimiento que no es del comercio). */
  ignore(lineId: string, ignored: boolean): Promise<StatementDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM finance_statement_line WHERE id = ${lineId}::uuid FOR UPDATE`;
      const line = await tx.financeStatementLine.findUnique({ where: { id: lineId } });
      if (!line) throw notFound();
      const expected = ignored ? 'unmatched' : 'ignored';
      if (line.status !== expected) throw conflict('status', 'unchanged');
      await tx.financeStatementLine.update({
        where: { id: lineId },
        data: {
          status: ignored ? 'ignored' : 'unmatched',
          decidedAt: this.clock.now(),
          decidedBy: ctx.memberId,
        },
      });
      await this.lineEvent(
        tx,
        line.statementId,
        ignored ? 'finance_statement.line_ignored' : 'finance_statement.line_restored',
        { position: line.position + 1 },
      );
      return this.detailOf(tx, line.statementId);
    });
  }

  private async lineEvent(
    tx: Tx,
    statementId: string,
    action: string,
    extra: Prisma.InputJsonObject,
  ) {
    const s = await tx.financeStatement.findUnique({ where: { id: statementId } });
    await this.audit.record(tx, {
      category: 'operations',
      action,
      entityType: 'finance_statement',
      entityId: statementId,
      context: { number: s?.number ?? null, ...extra },
    });
  }

  private async detailOf(tx: Tx, id: string): Promise<StatementDto> {
    const ctx = this.access.current();
    const s = await tx.financeStatement.findUnique({
      where: { id },
      include: { lines: { orderBy: { position: 'asc' } } },
    });
    if (!s) throw notFound();
    const [row] = await this.rowDtos(tx, [s]);
    const movements = await tx.financeMovement.findMany({
      where: { id: { in: s.lines.map((l) => l.movementId).filter((x): x is string => !!x) } },
    });
    const movement = new Map(movements.map((m) => [m.id, m]));
    const currency = row!.account.currency;
    return {
      ...row!,
      note: s.note,
      lines: s.lines.map((l) => {
        const m = l.movementId ? movement.get(l.movementId) : undefined;
        return {
          id: l.id,
          position: l.position,
          occurredOn: day(l.occurredOn)!,
          description: l.description,
          reference: l.reference,
          amount: amount(l.amount, currency),
          status: l.status,
          movement: m ? brief(m) : null,
        };
      }),
      can: { reconcile: this.access.has(ctx, 'finance.reconcile') },
    };
  }

  private async rowDtos(tx: Tx, rows: StatementRow[]): Promise<StatementRowDto[]> {
    const ids = rows.map((r) => r.id);
    const [accounts, counts, members] = await Promise.all([
      tx.financeAccount.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.accountId))] } },
        select: { id: true, name: true, currency: true },
      }),
      tx.financeStatementLine.groupBy({
        by: ['statementId', 'status'],
        where: { statementId: { in: ids } },
        _count: { _all: true },
      }),
      memberRefs(
        tx,
        rows.map((r) => r.createdBy),
      ),
    ]);
    const account = new Map(accounts.map((a) => [a.id, a]));
    const out: StatementRowDto[] = [];
    for (const r of rows) {
      const a = account.get(r.accountId) ?? { id: r.accountId, name: '—', currency: 'ARS' };
      const c = (status: string) =>
        counts.find((x) => x.statementId === r.id && x.status === status)?._count._all ?? 0;
      const reconciled = await tx.financeMovement.aggregate({
        where: {
          accountId: r.accountId,
          reconciledAt: { not: null },
          ...(r.periodTo ? { occurredOn: { lte: r.periodTo } } : {}),
        },
        _sum: { amount: true },
      });
      const matched = c('matched');
      const unmatched = c('unmatched');
      const ignored = c('ignored');
      out.push({
        id: r.id,
        number: r.number,
        account: a,
        reference: r.reference,
        periodFrom: day(r.periodFrom),
        periodTo: day(r.periodTo),
        closingBalance: r.closingBalance ? amount(r.closingBalance, a.currency) : null,
        reconciledBalance: amount(new D(reconciled._sum.amount ?? 0), a.currency),
        counts: { total: matched + unmatched + ignored, matched, unmatched, ignored },
        createdAt: r.createdAt.toISOString(),
        createdBy: memberOf(members, r.createdBy),
      });
    }
    return out;
  }
}

const brief = (m: MovementRow) => ({
  id: m.id,
  number: m.number,
  kind: m.kind,
  description: m.description,
  occurredOn: day(m.occurredOn)!,
  amount: amount(m.amount, m.currency),
  reference: m.reference,
});
