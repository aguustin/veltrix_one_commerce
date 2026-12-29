import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type CashFlowDto,
  type FinanceAlertsDto,
  type FinanceSettingsDto,
  type UpdateFinanceSettings,
} from '@commerce/contracts';
import { localDate, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  addDays,
  amount,
  asDate,
  assertVersion,
  D,
  day,
  orgContext,
  ZERO,
  type Dec,
} from '../ops/ops-common';
import { ACTIVE_OBLIGATION, FinanceBridge } from './finance-common';

const ALERTS_ALL_JOB = 'finance-due-alerts';
const ALERTS_ORG_JOB = 'finance-due-alerts-org';
const BUCKET_DAYS = 7;

type FlowKey = 'settlements' | 'receivables' | 'customers' | 'payables';
interface Item {
  currency: string;
  key: FlowKey;
  /** Fecha esperada; antes de hoy cuenta como vencido. */
  on: string;
  value: Dec;
}

/**
 * Flujo de fondos, vencimientos y alertas de Finanzas (02 §9). Todo se calcula al leer, a partir de
 * lo que registran Finanzas, Pagos, Clientes y Caja, sin copiar sus datos. La tarea programada sólo
 * emite eventos de vencimiento (una vez por obligación y estado): nunca ejecuta operaciones.
 */
@Injectable()
export class CashFlowService implements OnModuleInit {
  private readonly logger = new Logger(CashFlowService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly bridge: FinanceBridge,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly queues: QueueService,
    private readonly systemDb: SystemDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: ALERTS_ALL_JOB,
      queue: QueueName.scheduled,
      jobName: ALERTS_ALL_JOB,
      everyMs: 3_600_000,
    });
    this.jobs.register(QueueName.scheduled, ALERTS_ALL_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.scheduled)
        .addBulk(orgs.map((o) => ({ name: ALERTS_ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.scheduled, ALERTS_ORG_JOB, (job) => {
      const { organizationId } = job.data as { organizationId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.notifyDue(organizationId),
      );
    });
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<FinanceSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const s = await tx.financeSettings.findFirst();
      return { dueSoonDays: s?.dueSoonDays ?? 7, version: s?.version ?? 1 };
    });
  }

  updateSettings(input: UpdateFinanceSettings): Promise<FinanceSettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await tx.financeSettings.findFirst();
      assertVersion(s?.version ?? 1, input.version);
      const row = s
        ? await tx.financeSettings.update({
            where: { organizationId: s.organizationId },
            data: {
              dueSoonDays: input.dueSoonDays,
              version: { increment: 1 },
              updatedAt: this.clock.now(),
              updatedBy: ctx.memberId,
            },
          })
        : await tx.financeSettings.create({
            data: {
              organizationId: currentOrganizationId(),
              dueSoonDays: input.dueSoonDays,
              updatedBy: ctx.memberId,
              version: 2,
            },
          });
      const context = { dueSoonDays: row.dueSoonDays };
      await this.audit.record(tx, {
        category: 'administration',
        action: 'finance.settings_updated',
        entityType: 'finance_settings',
        entityId: row.organizationId,
        context,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.financeSettingsUpdated,
        entityType: 'finance_settings',
        entityId: row.organizationId,
        payload: context,
      });
      return { dueSoonDays: row.dueSoonDays, version: row.version };
    });
  }

  // ── Flujo de fondos ──────────────────────────────────────────
  cashFlow(days: number): Promise<CashFlowDto> {
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const until = addDays(today, days - 1);
      const [accounts, cash, items] = await Promise.all([
        tx.financeMovement.groupBy({ by: ['currency'], _sum: { amount: true } }),
        this.bridge.cash.available(tx).catch(() => new Map<string, Dec>()),
        this.expected(tx, until),
      ]);
      const accountsOf = new Map(accounts.map((a) => [a.currency, new D(a._sum.amount ?? 0)]));
      const currencies = [
        ...new Set([...accountsOf.keys(), ...cash.keys(), ...items.map((i) => i.currency)]),
      ].sort();
      // Períodos: lo vencido y semanas desde hoy hasta el horizonte.
      const periods: { from: string | null; to: string }[] = [
        { from: null, to: addDays(today, -1) },
      ];
      for (let start = today; start <= until; start = addDays(start, BUCKET_DAYS)) {
        const end = addDays(start, BUCKET_DAYS - 1);
        periods.push({ from: start, to: end < until ? end : until });
      }
      return {
        today,
        until,
        currencies: currencies.map((currency) => {
          const a = accountsOf.get(currency) ?? ZERO;
          const c = cash.get(currency) ?? ZERO;
          let projected = a.plus(c);
          const mine = items.filter((i) => i.currency === currency);
          const buckets = periods.map((p) => {
            const inPeriod = mine.filter(
              (i) => (p.from === null || i.on >= p.from) && i.on <= p.to,
            );
            const sum = (key: FlowKey) =>
              inPeriod.filter((i) => i.key === key).reduce((acc, i) => acc.plus(i.value), ZERO);
            const settlements = sum('settlements');
            const receivables = sum('receivables');
            const customers = sum('customers');
            const payables = sum('payables');
            const inflows = settlements.plus(receivables).plus(customers);
            const net = inflows.minus(payables);
            projected = projected.plus(net);
            return {
              from: p.from,
              to: p.to,
              settlements: amount(settlements, currency),
              receivables: amount(receivables, currency),
              customers: amount(customers, currency),
              payables: amount(payables, currency),
              inflows: amount(inflows, currency),
              outflows: amount(payables, currency),
              net: amount(net, currency),
              projected: amount(projected, currency),
            };
          });
          return {
            currency,
            available: {
              accounts: amount(a, currency),
              cash: amount(c, currency),
              total: amount(a.plus(c), currency),
            },
            buckets,
          };
        }),
      };
    });
  }

  /** Cobros y pagos esperados hasta `until` (lo vencido incluido). */
  private async expected(tx: Tx, until: string): Promise<Item[]> {
    const limit = asDate(until);
    const [pendingPayments, settlements, obligations, charges] = await Promise.all([
      // Cobros con proveedor confirmados y todavía sin liquidar.
      tx.paymentTransaction.findMany({
        where: {
          status: 'confirmed',
          providerId: { not: null },
          settlementId: null,
          method: { not: 'cash' },
        },
        select: {
          currency: true,
          amount: true,
          netExpected: true,
          reversedAmount: true,
          settlementExpectedOn: true,
          createdAt: true,
        },
      }),
      // Liquidaciones con saldo por acreditar.
      tx.paymentSettlement.findMany({
        where: { status: { in: ['open', 'partially_credited'] } },
        select: { currency: true, net: true, creditedAmount: true, settledOn: true },
      }),
      tx.financeObligation.findMany({
        where: {
          status: { in: ACTIVE_OBLIGATION },
          OR: [{ dueOn: { lte: limit } }, { dueOn: null, issuedOn: { lte: limit } }],
        },
        select: {
          currency: true,
          direction: true,
          amount: true,
          paidAmount: true,
          dueOn: true,
          issuedOn: true,
        },
      }),
      // Cuenta corriente de clientes: cargos con saldo.
      tx.customerAccountEntry.findMany({
        where: {
          side: 'debit',
          openAmount: { gt: 0 },
          OR: [{ dueOn: { lte: limit } }, { dueOn: null, issuedOn: { lte: limit } }],
        },
        select: { currency: true, openAmount: true, dueOn: true, issuedOn: true },
      }),
    ]);
    const items: Item[] = [];
    for (const p of pendingPayments) {
      const on = day(p.settlementExpectedOn) ?? p.createdAt.toISOString().slice(0, 10);
      if (on > until) continue;
      const net = new D(p.netExpected ?? p.amount);
      // Lo revertido baja el neto en proporción a lo cobrado.
      const share = new D(p.amount).isZero()
        ? ZERO
        : net.mul(new D(p.amount).minus(p.reversedAmount)).div(p.amount);
      if (!share.isZero())
        items.push({ currency: p.currency, key: 'settlements', on, value: share });
    }
    for (const s of settlements) {
      const on = day(s.settledOn)!;
      const value = new D(s.net).minus(s.creditedAmount);
      if (on <= until && value.gt(0)) {
        items.push({ currency: s.currency, key: 'settlements', on, value });
      }
    }
    for (const o of obligations) {
      const value = new D(o.amount).minus(o.paidAmount);
      if (value.lte(0)) continue;
      items.push({
        currency: o.currency,
        key: o.direction === 'payable' ? 'payables' : 'receivables',
        on: day(o.dueOn ?? o.issuedOn)!,
        value,
      });
    }
    for (const c of charges) {
      items.push({
        currency: c.currency,
        key: 'customers',
        on: day(c.dueOn ?? c.issuedOn)!,
        value: new D(c.openAmount),
      });
    }
    return items;
  }

  // ── Alertas ──────────────────────────────────────────────────
  alerts(): Promise<FinanceAlertsDto> {
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const settings = await tx.financeSettings.findFirst();
      const dueSoonDays = settings?.dueSoonDays ?? 7;
      const soon = asDate(addDays(today, dueSoonDays));
      const now = asDate(today);
      const [payOverdue, paySoon, recOverdue, late, balances, unmatched] = await Promise.all([
        tx.financeObligation.findMany({
          where: { status: { in: ACTIVE_OBLIGATION }, direction: 'payable', dueOn: { lt: now } },
          select: { currency: true, amount: true, paidAmount: true },
        }),
        tx.financeObligation.findMany({
          where: {
            status: { in: ACTIVE_OBLIGATION },
            direction: 'payable',
            dueOn: { gte: now, lte: soon },
          },
          select: { currency: true, amount: true, paidAmount: true },
        }),
        tx.financeObligation.findMany({
          where: { status: { in: ACTIVE_OBLIGATION }, direction: 'receivable', dueOn: { lt: now } },
          select: { currency: true, amount: true, paidAmount: true },
        }),
        tx.paymentTransaction.findMany({
          where: {
            status: 'confirmed',
            providerId: { not: null },
            settlementId: null,
            method: { not: 'cash' },
            settlementExpectedOn: { lt: now },
          },
          select: { currency: true, amount: true, netExpected: true },
        }),
        tx.financeMovement.groupBy({ by: ['accountId', 'currency'], _sum: { amount: true } }),
        tx.financeStatementLine.findMany({
          where: { status: 'unmatched' },
          select: { amount: true, statement: { select: { accountId: true } } },
        }),
      ]);
      const outstanding = (r: { amount: Dec; paidAmount: Dec }) =>
        new D(r.amount).minus(r.paidAmount);
      const group = <T>(rows: T[], currency: (r: T) => string, value: (r: T) => Dec) => {
        const map = new Map<string, Dec>();
        for (const r of rows) map.set(currency(r), (map.get(currency(r)) ?? ZERO).plus(value(r)));
        return [...map.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([c, v]) => ({ currency: c, amount: amount(v, c) }));
      };
      const negative = balances.filter((b) => new D(b._sum.amount ?? 0).lt(0));
      const accounts = await tx.financeAccount.findMany({
        where: { id: { in: [...new Set(unmatched.map((u) => u.statement.accountId))] } },
        select: { id: true, currency: true },
      });
      const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
      const items: FinanceAlertsDto['items'] = [];
      const push = (
        type: FinanceAlertsDto['items'][number]['type'],
        severity: 'danger' | 'warn' | 'info',
        count: number,
        amounts: { currency: string; amount: string }[],
      ) => {
        if (count > 0) items.push({ type, severity, count, amounts });
      };
      push(
        'payable_overdue',
        'danger',
        payOverdue.length,
        group(payOverdue, (r) => r.currency, outstanding),
      );
      push(
        'account_negative',
        'danger',
        negative.length,
        group(
          negative,
          (r) => r.currency,
          (r) => new D(r._sum.amount ?? 0),
        ),
      );
      push(
        'payable_due_soon',
        'warn',
        paySoon.length,
        group(paySoon, (r) => r.currency, outstanding),
      );
      push(
        'receivable_overdue',
        'warn',
        recOverdue.length,
        group(recOverdue, (r) => r.currency, outstanding),
      );
      push(
        'settlement_late',
        'warn',
        late.length,
        group(
          late,
          (r) => r.currency,
          (r) => new D(r.netExpected ?? r.amount),
        ),
      );
      push(
        'statement_unmatched',
        'info',
        unmatched.length,
        group(
          unmatched,
          (r) => currencyOf.get(r.statement.accountId) ?? '—',
          (r) => new D(r.amount).abs(),
        ),
      );
      return { dueSoonDays, items };
    });
  }

  /** Emite los eventos de vencimiento pendientes de una organización (para notificar). */
  private async notifyDue(organizationId: string) {
    return this.tenantDb.run(
      async (tx) => {
        const today = await this.today(tx);
        const settings = await tx.financeSettings.findFirst();
        const soon = asDate(addDays(today, settings?.dueSoonDays ?? 7));
        const now = asDate(today);
        const [dueSoon, overdue] = await Promise.all([
          tx.financeObligation.findMany({
            where: {
              status: { in: ACTIVE_OBLIGATION },
              dueOn: { gte: now, lte: soon },
              dueSoonNotifiedAt: null,
            },
            take: 500,
          }),
          tx.financeObligation.findMany({
            where: {
              status: { in: ACTIVE_OBLIGATION },
              dueOn: { lt: now },
              overdueNotifiedAt: null,
            },
            take: 500,
          }),
        ]);
        const stamp = this.clock.now();
        for (const [rows, eventType, field] of [
          [dueSoon, DomainEventType.obligationDueSoon, 'dueSoonNotifiedAt'],
          [overdue, DomainEventType.obligationOverdue, 'overdueNotifiedAt'],
        ] as const) {
          for (const o of rows) {
            await this.outbox.record(tx, {
              eventType,
              entityType: 'finance_obligation',
              entityId: o.id,
              payload: {
                number: o.number,
                direction: o.direction,
                currency: o.currency,
                outstanding: new D(o.amount).minus(o.paidAmount).toFixed(),
                dueOn: day(o.dueOn),
              },
            });
          }
          if (rows.length) {
            await tx.financeObligation.updateMany({
              where: { id: { in: rows.map((r) => r.id) } },
              data: { [field]: stamp },
            });
          }
        }
        if (dueSoon.length || overdue.length) {
          this.logger.log(
            { organizationId, dueSoon: dueSoon.length, overdue: overdue.length },
            'Vencimientos',
          );
        }
        return { dueSoon: dueSoon.length, overdue: overdue.length };
      },
      { organizationId },
    );
  }

  private async today(tx: Tx) {
    const { timezone } = await orgContext(tx);
    return localDate(this.clock.now(), timezone);
  }
}
