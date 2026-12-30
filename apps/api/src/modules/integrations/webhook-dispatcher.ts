import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  CORRELATION_HEADER,
  INTEGRATION_EVENTS,
  WEBHOOK_MAX_FAILURES,
  WEBHOOK_PING,
  WEBHOOK_SIGNATURE_HEADER,
  type IntegrationEnvelope,
  type IntegrationEvent,
  type PermissionKey,
} from '@commerce/contracts';
import type { DomainEvent, Prisma } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import type { RecordAccess } from '../access/evaluate';
import { AuditService } from '../audit/audit.service';
import { SecretBox } from '../../core/security/secret-box';
import { Notifier } from '../notifications/notifier';
import { postJson } from './safe-http';

export const DELIVER_JOB = 'webhooks.deliver';
const MAINTENANCE_JOB = 'webhooks.maintenance';
/** Espera antes de cada reintento: hasta 8 intentos en algo más de un día y medio. */
const RETRY_DELAYS_MS = [60, 300, 1800, 7200, 21600, 43200, 86400].map((s) => s * 1000);
const TIMEOUT_MS = 10_000;
const RETENTION_DAYS = 30;

interface DeliverJob {
  organizationId: string;
  deliveryId: string;
}

/** Evento interno → nombres públicos que lo publican. */
const PUBLIC_BY_INTERNAL = new Map<string, IntegrationEvent[]>();
for (const [pub, def] of Object.entries(INTEGRATION_EVENTS) as [
  IntegrationEvent,
  { internal: readonly string[] },
][]) {
  for (const internal of def.internal) {
    PUBLIC_BY_INTERNAL.set(internal, [...(PUBLIC_BY_INTERNAL.get(internal) ?? []), pub]);
  }
}
export const PUBLISHED_INTERNAL_EVENTS = [...PUBLIC_BY_INTERNAL.keys()];

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** Firma `t=<unix>,v1=<hex>`: HMAC-SHA256 con el secreto sobre `<t>.<cuerpo>`. */
export function signWebhook(secret: string, timestamp: number, body: string): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/** Datos mínimos del evento y registro contra el que se evalúa la visibilidad del cliente. */
interface Published {
  data: IntegrationEnvelope['data'];
  /** Tipo de entidad para buscar el vínculo externo (`external_link.entity_type`). */
  linkType: 'sale' | 'customer' | 'product' | null;
  permission: PermissionKey;
  record: (tx: Tx) => Promise<RecordAccess | null>;
}

const s = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Webhooks (E9, 03 §10): por cada evento de dominio del catálogo público se crea una entrega por
 * suscripción activa, sólo si el cliente tiene el alcance de lectura del evento y su rol ve el
 * registro. El envío corre fuera de la transacción, con reintentos propios; el consumidor debe
 * tolerar duplicados y desorden (el `id` del sobre es el del evento).
 */
@Injectable()
export class WebhookDispatcher implements OnModuleInit {
  private readonly logger = new Logger(WebhookDispatcher.name);
  readonly secrets: SecretBox;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly notifier: Notifier,
    private readonly audit: AuditService,
  ) {
    this.secrets = new SecretBox(env.INTEGRATIONS_SECRET_KEY, env.INTEGRATIONS_SECRET_KEY_PREVIOUS);
  }

  onModuleInit(): void {
    this.consumers.register({
      name: 'integrations.webhooks',
      eventTypes: PUBLISHED_INTERNAL_EVENTS,
      handle: async (event, tx) => {
        await this.fanOut(event, tx);
      },
    });
    this.jobs.register(QueueName.webhooks, DELIVER_JOB, (job: Job) => {
      const { organizationId, deliveryId } = job.data as DeliverJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.deliver(organizationId, deliveryId),
      );
    });
    this.scheduler.register({
      id: 'webhooks-maintenance',
      queue: QueueName.maintenance,
      jobName: MAINTENANCE_JOB,
      everyMs: 5 * 60_000,
    });
    this.jobs.register(QueueName.maintenance, MAINTENANCE_JOB, () => this.maintenance());
  }

  /** Traduce el evento interno al público. null = no se publica (p. ej. reintegro de otra cosa). */
  private publish(event: DomainEvent): Published | null {
    const p = (event.payload ?? {}) as Record<string, unknown>;
    const id = event.entityId;
    const saleRecord = (saleId: string) => async (tx: Tx) => {
      const sale = await tx.sale.findFirst({
        where: { id: saleId },
        select: { branchId: true, createdBy: true },
      });
      return sale ? { branchId: sale.branchId, ownerId: sale.createdBy } : null;
    };
    const org = async () => ({ branchId: null, ownerId: null });
    switch (event.eventType) {
      case 'sale.confirmed':
      case 'sale.cancelled':
      case 'sale.delivered':
        return {
          data: { object: 'sale', id, number: s(p.number) },
          linkType: 'sale',
          permission: 'sales.view',
          record: saleRecord(id),
        };
      case 'sale.returned': {
        const saleId = s(p.saleId);
        if (!saleId) return null;
        return {
          data: { object: 'sale', id: saleId, returnId: id, number: s(p.number) },
          linkType: 'sale',
          permission: 'sales.view',
          record: saleRecord(saleId),
        };
      }
      case 'payment.refunded': {
        const saleId = p.sourceType === 'sale' ? s(p.sourceId) : null;
        if (!saleId) return null;
        return {
          data: { object: 'sale', id: saleId, paymentId: id },
          linkType: 'sale',
          permission: 'sales.view',
          record: saleRecord(saleId),
        };
      }
      case 'customer.created':
      case 'customer.updated':
        return {
          data: {
            object: 'customer',
            id,
            ...(Array.isArray(p.fields) ? { fields: p.fields as string[] } : {}),
          },
          linkType: 'customer',
          permission: 'customers.view',
          record: org,
        };
      case 'customer.merged':
        return {
          data: { object: 'customer', id, mergedInto: s(p.targetId) },
          linkType: 'customer',
          permission: 'customers.view',
          record: org,
        };
      case 'inventory.low_stock': {
        const warehouseId = s(p.warehouseId);
        const variantId = s(p.variantId);
        if (!warehouseId || !variantId) return null;
        return {
          data: {
            object: 'variant',
            id: variantId,
            warehouseId,
            available: s(p.available),
            minimum: s(p.minQuantity),
          },
          linkType: null,
          permission: 'inventory.view',
          record: async (tx) => {
            const w = await tx.warehouse.findFirst({
              where: { id: warehouseId },
              select: { branchId: true },
            });
            return w ? { branchId: w.branchId, ownerId: null } : null;
          },
        };
      }
      case 'purchase.received':
        return {
          data: { object: 'purchase_receipt', id, orderId: s(p.orderId) },
          linkType: null,
          permission: 'purchasing.view',
          record: async (tx) => {
            const r = await tx.purchaseReceipt.findFirst({
              where: { id },
              select: { branchId: true, createdBy: true },
            });
            return r ? { branchId: r.branchId, ownerId: r.createdBy } : null;
          },
        };
      case 'product.created':
      case 'product.updated':
      case 'product.status_changed':
      case 'product.variants_changed':
        return {
          data: {
            object: 'product',
            id: s(p.productId) ?? id,
            ...(Array.isArray(p.fields) ? { fields: p.fields as string[] } : {}),
          },
          linkType: 'product',
          permission: 'catalog.view',
          record: org,
        };
      case 'price_list.prices_changed':
      case 'price_list.updated':
        return {
          data: { object: 'price_list', id },
          linkType: null,
          permission: 'catalog.view',
          record: org,
        };
      default:
        return null;
    }
  }

  /** Crea las entregas de un evento. Corre en la transacción del recibo del consumidor. */
  async fanOut(event: DomainEvent, tx: Tx, onlySubscriptionId?: string): Promise<string[]> {
    const types = PUBLIC_BY_INTERNAL.get(event.eventType);
    if (!types) return [];
    const subs = await tx.webhookSubscription.findMany({
      where: {
        status: 'active',
        events: { hasSome: types },
        client: { status: 'active' },
        ...(onlySubscriptionId ? { id: onlySubscriptionId } : {}),
      },
      select: {
        id: true,
        events: true,
        client: { select: { memberId: true, scopes: true, product: true } },
      },
    });
    if (subs.length === 0) return [];
    const published = this.publish(event);
    if (!published) return [];
    const record = await published.record(tx);
    if (!record) return [];
    const org = await tx.organizationRef.findFirstOrThrow({ select: { platformOrgId: true } });

    const created: string[] = [];
    for (const sub of subs) {
      const type = types.find((t) => sub.events.includes(t))!;
      if (!sub.client.scopes.includes(INTEGRATION_EVENTS[type].scope)) continue;
      const ctx = await this.access.load(tx, sub.client.memberId).catch(() => null);
      if (!ctx || !this.access.allows(ctx, published.permission, record)) continue;
      const link = published.linkType
        ? await tx.externalLink.findFirst({
            where: {
              product: sub.client.product,
              entityType: published.linkType,
              localId: published.data.id,
            },
            select: { externalId: true, externalType: true },
            orderBy: { createdAt: 'asc' },
          })
        : null;
      const payload: IntegrationEnvelope = {
        id: event.id,
        type,
        specVersion: '1',
        occurredAt: event.occurredAt.toISOString(),
        organizationId: org.platformOrgId,
        source: 'commerce',
        correlationId: event.correlationId,
        data: {
          ...published.data,
          ...(link ? { externalId: link.externalId, externalType: link.externalType } : {}),
        },
      };
      const existing = await tx.webhookDelivery.findFirst({
        where: { subscriptionId: sub.id, eventId: event.id },
        select: { id: true, status: true },
      });
      if (existing) {
        // Reenvío desde una fecha: la entrega existente vuelve a intentarse.
        if (onlySubscriptionId && existing.status !== 'pending') {
          await tx.webhookDelivery.update({
            where: { id: existing.id },
            data: {
              status: 'pending',
              attempts: 0,
              error: null,
              nextAttemptAt: this.clock.now(),
              payload: payload as unknown as Prisma.InputJsonObject,
            },
          });
          created.push(existing.id);
        }
        continue;
      }
      const id = newId();
      await tx.webhookDelivery.create({
        data: {
          id,
          organizationId: event.organizationId,
          subscriptionId: sub.id,
          eventId: event.id,
          eventType: type,
          payload: payload as unknown as Prisma.InputJsonObject,
          nextAttemptAt: this.clock.now(),
        },
      });
      created.push(id);
    }
    const organizationId = event.organizationId;
    const round = onlySubscriptionId ? `replay${this.clock.now().getTime()}` : '0';
    onCommit(() => {
      for (const deliveryId of created) void this.enqueue(organizationId, deliveryId, round, 0);
    });
    return created;
  }

  async enqueue(
    organizationId: string,
    deliveryId: string,
    attempt: number | string,
    delay: number,
  ): Promise<void> {
    await this.queues
      .get(QueueName.webhooks)
      .add(DELIVER_JOB, { organizationId, deliveryId } satisfies DeliverJob, {
        jobId: jobId('webhook', deliveryId, String(attempt)),
        delay,
        // Los reintentos los programa `deliver`; BullMQ sólo reintenta errores propios.
        attempts: 3,
        removeOnComplete: true,
        removeOnFail: 100,
      })
      .catch((err: unknown) =>
        this.logger.warn(
          { err, deliveryId },
          'No se pudo encolar la entrega (la retoma el mantenimiento)',
        ),
      );
  }

  /** Un intento de entrega. */
  async deliver(organizationId: string, deliveryId: string): Promise<{ status: string }> {
    const d = await this.tenantDb.run(
      async (tx) => {
        const row = await tx.webhookDelivery.findFirst({
          where: { id: deliveryId },
          include: { subscription: { include: { client: { select: { status: true } } } } },
        });
        return row && row.status === 'pending' ? row : null;
      },
      { organizationId },
    );
    if (!d) return { status: 'skipped' };
    const sub = d.subscription;
    const ping = d.eventType === WEBHOOK_PING;
    if (sub.client.status !== 'active' || (!ping && sub.status !== 'active')) {
      await this.tenantDb.run(
        (tx) =>
          tx.webhookDelivery.update({
            where: { id: d.id },
            data: { status: 'failed', error: 'subscription_inactive', nextAttemptAt: null },
          }),
        { organizationId },
      );
      return { status: 'failed' };
    }

    const body = JSON.stringify(d.payload);
    const timestamp = Math.floor(this.clock.now().getTime() / 1000);
    const correlationId = (d.payload as { correlationId?: string | null }).correlationId;
    const result = await postJson(
      sub.url,
      body,
      {
        'user-agent': 'Veltrix-Commerce-Webhooks/1',
        'veltrix-event-id': d.eventId,
        'veltrix-event-type': d.eventType,
        'veltrix-delivery-id': d.id,
        [WEBHOOK_SIGNATURE_HEADER]: signWebhook(
          this.secrets.open(sub.secretCiphertext),
          timestamp,
          body,
        ),
        ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}),
      },
      { allowPrivate: this.env.WEBHOOK_ALLOW_PRIVATE_URLS, timeoutMs: TIMEOUT_MS },
    );
    const ok = result.status !== null && result.status >= 200 && result.status < 300;
    const attempts = d.attempts + 1;
    const now = this.clock.now();
    const retryIn =
      !ok && !ping && attempts < this.env.WEBHOOK_MAX_ATTEMPTS
        ? RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)]
        : undefined;

    await this.tenantDb.run(
      async (tx) => {
        await tx.webhookDelivery.update({
          where: { id: d.id },
          data: {
            attempts,
            responseStatus: result.status,
            error: ok ? null : (result.error ?? `http_${result.status}`).slice(0, 500),
            durationMs: result.durationMs,
            status: ok ? 'succeeded' : retryIn === undefined ? 'failed' : 'pending',
            deliveredAt: ok ? now : null,
            nextAttemptAt: retryIn === undefined ? null : new Date(now.getTime() + retryIn),
          },
        });
        if (ping) return;
        if (ok) {
          await tx.webhookSubscription.update({
            where: { id: sub.id },
            data: { consecutiveFailures: 0, lastDeliveryAt: now },
          });
          return;
        }
        const updated = await tx.webhookSubscription.update({
          where: { id: sub.id },
          data: { consecutiveFailures: { increment: 1 }, lastDeliveryAt: now },
        });
        if (updated.status === 'active' && updated.consecutiveFailures >= WEBHOOK_MAX_FAILURES) {
          await this.disable(tx, sub.id, sub.url);
        }
      },
      { organizationId },
    );
    if (retryIn !== undefined) await this.enqueue(organizationId, d.id, attempts, retryIn);
    return { status: ok ? 'succeeded' : 'failed' };
  }

  private async disable(tx: Tx, id: string, url: string): Promise<void> {
    await tx.webhookSubscription.update({
      where: { id },
      data: { status: 'disabled', disabledAt: this.clock.now(), version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'webhook.disabled',
      entityType: 'webhook',
      entityId: id,
      changes: { status: { from: 'active', to: 'disabled' } },
      context: { reason: 'consecutive_failures', failures: WEBHOOK_MAX_FAILURES },
    });
    let host: string | null = null;
    try {
      host = new URL(url).host;
    } catch {
      host = null;
    }
    await this.notifier.notifyPermission(tx, 'settings.organization.manage', null, {
      type: 'webhook_disabled',
      params: { host, failures: WEBHOOK_MAX_FAILURES },
      href: '/settings/integrations?tab=webhooks',
      dedupeKey: `webhook_disabled:${id}:${this.clock.now().toISOString().slice(0, 10)}`,
    });
  }

  /** Reencola entregas que la cola perdió y borra las de más de 30 días. */
  private async maintenance(): Promise<{ resumed: number; purged: number }> {
    let resumed = 0;
    let purged = 0;
    const now = this.clock.now();
    const stale = new Date(now.getTime() - 2 * 60_000);
    const old = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
    const orgs = (await this.systemDb.listOrganizations()).filter((x) => x.status === 'active');
    for (const o of orgs) {
      await requestContext.run(
        { requestId: `job:${MAINTENANCE_JOB}`, actorType: 'system', organizationId: o.id },
        async () => {
          const { rows, removed } = await this.tenantDb.run(
            async (tx) => {
              const pending = await tx.webhookDelivery.findMany({
                where: { status: 'pending', nextAttemptAt: { lt: stale } },
                select: { id: true, attempts: true },
                take: 500,
              });
              const del = await tx.webhookDelivery.deleteMany({
                where: { createdAt: { lt: old } },
              });
              return { rows: pending, removed: del.count };
            },
            { organizationId: o.id },
          );
          purged += removed;
          for (const r of rows) {
            // Id nuevo por vuelta: el job perdido puede seguir registrado como fallido.
            await this.enqueue(
              o.id,
              r.id,
              `${r.attempts}r${Math.floor(now.getTime() / 300_000)}`,
              0,
            );
            resumed += 1;
          }
        },
      );
    }
    if (resumed > 0) this.logger.log({ resumed, purged }, 'Entregas de webhooks reencoladas');
    return { resumed, purged };
  }
}
