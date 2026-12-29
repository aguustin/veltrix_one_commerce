import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type EventsConsoleDto } from '@commerce/contracts';
import type { Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import type { ConsumeJobData } from '../../core/outbox/outbox-dispatcher';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { AuditService } from '../audit/audit.service';

/** Cuántos trabajos fallidos se revisan: la cola es compartida entre organizaciones. */
const FAILED_SCAN = 500;
const RECENT = 50;

/**
 * Consola de eventos (03 §13–14): trazabilidad por correlación y recuperación manual. Muestra sólo
 * lo de la organización actual, aunque las colas sean compartidas.
 */
@Injectable()
export class EventsConsoleService {
  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly queues: QueueService,
    private readonly audit: AuditService,
  ) {}

  async overview(correlationId?: string): Promise<EventsConsoleDto> {
    const organizationId = requestContext.require().organizationId!;
    const platformOrgId = requestContext.require().platformOrgId!;
    const failed = (await this.queues.get(QueueName.domainEvents).getFailed(0, FAILED_SCAN - 1))
      .filter((j) => (j.data as ConsumeJobData | undefined)?.organizationId === organizationId)
      .slice(0, 50);

    const base = await this.tenantDb.run(async (tx) => {
      const since = new Date(this.clock.now().getTime() - 30 * 86_400_000);
      const [pending, oldest, wPending, wFailed, wDisabled, recent, types] = await Promise.all([
        tx.domainEvent.count({ where: { dispatchedAt: null } }),
        tx.domainEvent.findFirst({
          where: { dispatchedAt: null },
          orderBy: { occurredAt: 'asc' },
          select: { occurredAt: true },
        }),
        tx.webhookDelivery.count({ where: { status: 'pending' } }),
        tx.webhookDelivery.count({ where: { status: 'failed', createdAt: { gte: since } } }),
        tx.webhookSubscription.count({ where: { status: 'disabled' } }),
        tx.domainEvent.findMany({
          where: {
            occurredAt: { gte: since },
            ...(correlationId ? { correlationId } : {}),
          },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: RECENT,
        }),
        failed.length
          ? tx.domainEvent.findMany({
              where: { id: { in: failed.map((j) => (j.data as ConsumeJobData).eventId) } },
              select: { id: true, eventType: true },
            })
          : Promise.resolve([]),
      ]);
      return { pending, oldest, wPending, wFailed, wDisabled, recent, types };
    });
    const typeOf = new Map(base.types.map((t) => [t.id, t.eventType]));
    const platform = await this.systemDb.platformEventReceipts.findMany({
      where: { platformOrgId, status: 'failed' },
      orderBy: { receivedAt: 'desc' },
      take: 50,
    });
    return {
      outbox: {
        pending: base.pending,
        oldestPendingAt: base.oldest?.occurredAt.toISOString() ?? null,
      },
      failedJobs: failed.map((j) => {
        const data = j.data as ConsumeJobData;
        return {
          jobId: String(j.id),
          consumer: data.consumer,
          eventId: data.eventId,
          eventType: typeOf.get(data.eventId) ?? null,
          error: j.failedReason?.slice(0, 500) ?? null,
          attempts: j.attemptsMade,
          failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
        };
      }),
      webhooks: { pending: base.wPending, failed: base.wFailed, disabled: base.wDisabled },
      platformEvents: platform.map((p) => ({
        id: p.eventId,
        type: p.eventType,
        receivedAt: p.receivedAt.toISOString(),
        status: p.status,
        attempts: p.attempts,
        error: p.error?.slice(0, 500) ?? null,
      })),
      recent: base.recent.map((e) => ({
        id: e.id,
        type: e.eventType,
        entityType: e.entityType,
        entityId: e.entityId,
        occurredAt: e.occurredAt.toISOString(),
        correlationId: e.correlationId,
        actorType: e.actorType,
        dispatched: e.dispatchedAt !== null,
      })),
    };
  }

  /** Reintenta un consumidor interno que agotó sus intentos. El recibo evita efectos dobles. */
  async retryJob(id: string): Promise<void> {
    const job = await this.queues.get(QueueName.domainEvents).getJob(id);
    const data = job?.data as ConsumeJobData | undefined;
    if (!job || !data || data.organizationId !== requestContext.require().organizationId) {
      throw new AppError(ErrorCode.notFound);
    }
    if (!(await job.isFailed())) return;
    await job.retry('failed');
    await this.tenantDb.run((tx) =>
      this.audit.record(tx, {
        category: 'administration',
        action: 'event.retried',
        entityType: 'domain_event',
        entityId: data.eventId,
        context: { consumer: data.consumer },
      }),
    );
  }

  /** Vuelve a procesar un evento recibido de la plataforma que falló (C08). */
  async retryPlatformEvent(eventId: string): Promise<void> {
    const platformOrgId = requestContext.require().platformOrgId!;
    const receipt = await this.systemDb.platformEventReceipts.findFirst({
      where: { eventId, platformOrgId },
    });
    if (!receipt) throw new AppError(ErrorCode.notFound);
    if (receipt.status !== 'failed') return;
    const hash = createHash('sha256').update(eventId).digest('hex');
    const job = await this.queues.get(QueueName.platformEvents).getJob(jobId('pe', hash));
    if (!job) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'event', code: 'job_expired' }]);
    }
    if (await job.isFailed()) await job.retry('failed');
    await this.tenantDb.run((tx) =>
      this.audit.record(tx, {
        category: 'administration',
        action: 'platform_event.retried',
        entityType: 'platform_event',
        entityId: eventId,
        context: { type: receipt.eventType },
      }),
    );
  }
}
