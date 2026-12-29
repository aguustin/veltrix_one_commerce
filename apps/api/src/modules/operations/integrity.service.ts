import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@commerce/db';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import type { Tx } from '../../core/db/prisma.service';
import { ErrorReporter } from '../../core/errors/error-reporter';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';

/**
 * critical: un saldo derivado no coincide con su fuente; hay que investigar antes de operar.
 * warning: situación operativa a revisar (procesos demorados, saldos negativos permitidos).
 */
export type IntegritySeverity = 'critical' | 'warning';

export interface IntegrityFinding {
  check: string;
  severity: IntegritySeverity;
  count: number;
  /** Hasta 5 ids de ejemplo para investigar (nunca importes ni datos personales). */
  samples: string[];
}

interface Check {
  id: string;
  severity: IntegritySeverity;
  /** Devuelve los ids de las filas que no cumplen. RLS limita todo a la organización. */
  sql: Prisma.Sql;
}

/**
 * Invariantes económicas y de inventario (06 §12, 05 §14). Cada consulta recalcula un saldo
 * derivado desde su fuente inmutable y lista lo que no coincide.
 */
const CHECKS: Check[] = [
  {
    id: 'stock_balance_vs_ledger',
    severity: 'critical',
    sql: Prisma.sql`
      SELECT COALESCE(b.id, m.any_id)::text AS id FROM (
        SELECT warehouse_id, location_id, variant_id, lot_id, status,
               sum(quantity) AS q, (array_agg(id))[1] AS any_id
          FROM stock_movement GROUP BY 1, 2, 3, 4, 5) m
      FULL JOIN stock_balance b
        ON b.warehouse_id = m.warehouse_id AND b.variant_id = m.variant_id AND b.status = m.status
       AND b.location_id IS NOT DISTINCT FROM m.location_id
       AND b.lot_id IS NOT DISTINCT FROM m.lot_id
     WHERE COALESCE(m.q, 0) <> COALESCE(b.quantity, 0)`,
  },
  {
    id: 'stock_cost_quantity',
    severity: 'critical',
    sql: Prisma.sql`
      SELECT c.variant_id::text AS id FROM stock_cost c
      LEFT JOIN (SELECT variant_id, sum(quantity) AS q FROM stock_balance GROUP BY 1) b
        USING (variant_id)
     WHERE c.quantity <> COALESCE(b.q, 0)`,
  },
  {
    id: 'sale_lines_total',
    severity: 'critical',
    sql: Prisma.sql`
      SELECT s.id::text AS id FROM sale s
      JOIN (SELECT sale_id, sum(total) AS t FROM sale_line GROUP BY 1) l ON l.sale_id = s.id
     WHERE s.status <> 'draft' AND s.total <> l.t`,
  },
  {
    // Cobrado = pagos confirmados (menos lo revertido) − reembolsos de sus devoluciones
    //         + crédito de devoluciones usado como parte de pago en un cambio.
    id: 'sale_paid_vs_payments',
    severity: 'critical',
    sql: Prisma.sql`
      WITH inbound AS (
        SELECT source_id AS sale_id, sum(amount - reversed_amount) AS v FROM payment_transaction
         WHERE source_type = 'sale' AND direction = 'inbound' AND status = 'confirmed'
         GROUP BY 1),
      returns AS (
        SELECT r.sale_id, r.exchange_sale_id, r.amount,
               COALESCE((SELECT sum(p.amount) FROM payment_transaction p
                          WHERE p.source_type = 'sale_return' AND p.source_id = r.id
                            AND p.direction = 'refund' AND p.status = 'confirmed'), 0) AS refunded
          FROM sale_return r)
      SELECT s.id::text AS id FROM sale s LEFT JOIN inbound i ON i.sale_id = s.id
       WHERE s.paid_amount <> COALESCE(i.v, 0)
             - COALESCE((SELECT sum(refunded) FROM returns x WHERE x.sale_id = s.id), 0)
             + COALESCE((SELECT sum(amount - refunded) FROM returns x
                          WHERE x.exchange_sale_id = s.id), 0)`,
  },
  {
    id: 'customer_entry_open_amount',
    severity: 'critical',
    sql: Prisma.sql`
      SELECT e.id::text AS id FROM customer_account_entry e
      LEFT JOIN (
        SELECT id, sum(amount) AS a FROM (
          SELECT debit_entry_id AS id, amount FROM customer_account_allocation
          UNION ALL
          SELECT credit_entry_id, amount FROM customer_account_allocation) x
        GROUP BY 1) a USING (id)
     WHERE e.open_amount <> e.amount - COALESCE(a.a, 0) OR e.open_amount < 0`,
  },
  {
    id: 'obligation_paid_amount',
    severity: 'critical',
    sql: Prisma.sql`
      SELECT id::text AS id FROM finance_obligation
       WHERE paid_amount < 0 OR paid_amount > amount
          OR (status = 'paid' AND paid_amount <> amount)
          OR (status = 'open' AND paid_amount <> 0)`,
  },
  {
    id: 'stock_negative',
    severity: 'warning',
    sql: Prisma.sql`SELECT id::text AS id FROM stock_balance WHERE quantity < 0`,
  },
  {
    id: 'reservations_not_expired',
    severity: 'warning',
    sql: Prisma.sql`
      SELECT id::text AS id FROM stock_reservation
       WHERE status = 'active' AND expires_at < now() - interval '1 hour'`,
  },
  {
    id: 'outbox_stuck',
    severity: 'warning',
    sql: Prisma.sql`
      SELECT id::text AS id FROM domain_event
       WHERE dispatched_at IS NULL AND occurred_at < now() - interval '15 minutes'`,
  },
];

const DAILY_JOB = 'operations.integrity';
const ORG_JOB = 'operations.integrity.org';

@Injectable()
export class IntegrityService implements OnModuleInit {
  private readonly logger = new Logger(IntegrityService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly queues: QueueService,
    private readonly errors: ErrorReporter,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'operations-integrity',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: 24 * 60 * 60 * 1000,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, ORG_JOB, (job) => {
      const { organizationId } = job.data as { organizationId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        async () => {
          const findings = await this.check(organizationId);
          this.report(organizationId, findings);
          return { findings: findings.length };
        },
      );
    });
  }

  /** Corre todas las verificaciones de una organización. Sólo lee. */
  async check(organizationId: string): Promise<IntegrityFinding[]> {
    return this.tenantDb.run(
      async (tx) => {
        const findings: IntegrityFinding[] = [];
        for (const c of CHECKS) {
          const rows = await this.ids(tx, c.sql);
          if (rows.length)
            findings.push({
              check: c.id,
              severity: c.severity,
              count: rows.length,
              samples: rows.slice(0, 5),
            });
        }
        return findings;
      },
      { organizationId, timeoutMs: 120_000 },
    );
  }

  /** Todas las organizaciones (incluidas las suspendidas: sus datos también deben cerrar). */
  async checkAll(): Promise<{ organizationId: string; findings: IntegrityFinding[] }[]> {
    const out: { organizationId: string; findings: IntegrityFinding[] }[] = [];
    for (const o of await this.systemDb.listOrganizations()) {
      if (o.status === 'deleted') continue;
      out.push({ organizationId: o.id, findings: await this.check(o.id) });
    }
    return out;
  }

  private async ids(tx: Tx, sql: Prisma.Sql): Promise<string[]> {
    await tx.$executeRaw`SET LOCAL statement_timeout = '60s'`;
    const rows = await tx.$queryRaw<{ id: string }[]>(sql);
    return rows.map((r) => r.id);
  }

  private report(organizationId: string, findings: IntegrityFinding[]): void {
    if (!findings.length) return;
    const critical = findings.filter((f) => f.severity === 'critical');
    const payload = { organizationId, findings };
    if (critical.length) {
      this.errors.report(new Error('Integridad: saldos que no coinciden con su fuente'), payload);
    } else {
      this.logger.warn(payload, 'Integridad: situaciones a revisar');
    }
  }
}
