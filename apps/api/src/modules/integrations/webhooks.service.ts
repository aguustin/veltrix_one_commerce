import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  INTEGRATION_EVENTS,
  MAX_WEBHOOKS,
  WEBHOOK_PING,
  type CreateWebhook,
  type IntegrationEvent,
  type UpdateWebhook,
  type WebhookDeliveryDto,
  type WebhookDto,
} from '@commerce/contracts';
import type { Prisma, WebhookDelivery } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AuditService } from '../audit/audit.service';
import { assertWebhookUrl, UnsafeUrlError } from './safe-http';
import {
  newWebhookSecret,
  PUBLISHED_INTERNAL_EVENTS,
  WebhookDispatcher,
} from './webhook-dispatcher';

const INCLUDE = {
  client: { select: { id: true, name: true, status: true, scopes: true } },
} as const;
type Row = Prisma.WebhookSubscriptionGetPayload<{ include: typeof INCLUDE }>;

const PAGE = 50;
/** Eventos por pedido de reenvío: para recuperar más, se repite desde la última fecha. */
const MAX_REPLAY = 1000;

/** Suscripciones de webhooks de los clientes de integración (03 §10). */
@Injectable()
export class WebhooksService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly dispatcher: WebhookDispatcher,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  list(): Promise<{ items: WebhookDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.webhookSubscription.findMany({
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map(toDto) };
    });
  }

  /** El secreto se devuelve sólo acá y al rotarlo: después no se puede volver a leer. */
  create(input: CreateWebhook): Promise<WebhookDto & { secret: string }> {
    const url = this.checkUrl(input.url);
    const actor = requestContext.require().memberId ?? null;
    return this.tenantDb.run(async (tx) => {
      if ((await tx.webhookSubscription.count()) >= MAX_WEBHOOKS) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'url', code: 'too_many' }]);
      }
      const client = await tx.integrationClient.findFirst({ where: { id: input.clientId } });
      if (!client || client.status !== 'active') {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'clientId', code: 'invalid' },
        ]);
      }
      this.assertEventsInScope(input.events, client.scopes);
      const secret = newWebhookSecret();
      const id = newId();
      await tx.webhookSubscription.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          clientId: client.id,
          url,
          description: input.description ?? null,
          events: [...new Set(input.events)],
          secretCiphertext: this.dispatcher.secrets.seal(secret),
          secretHint: secret.slice(-4),
          createdBy: actor,
        },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.created',
        entityType: 'webhook',
        entityId: id,
        changes: {
          url: { from: null, to: url },
          events: { from: null, to: input.events.join(',') },
          clientId: { from: null, to: client.id },
        },
      });
      return { ...toDto(await this.find(tx, id)), secret };
    });
  }

  update(id: string, { version, ...input }: UpdateWebhook): Promise<WebhookDto> {
    const url = input.url === undefined ? undefined : this.checkUrl(input.url);
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (input.events) this.assertEventsInScope(input.events, before.client.scopes);
      const reactivates = input.status === 'active' && before.status !== 'active';
      if (reactivates && before.client.status !== 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: 'client_revoked' },
        ]);
      }
      await tx.webhookSubscription.update({
        where: { id },
        data: {
          ...(url !== undefined ? { url } : {}),
          ...(input.events ? { events: [...new Set(input.events)] } : {}),
          ...(input.description !== undefined ? { description: input.description ?? null } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(reactivates ? { consecutiveFailures: 0, disabledAt: null } : {}),
          version: { increment: 1 },
        },
      });
      const changes: Record<string, { from: string | null; to: string | null }> = {};
      if (url !== undefined && url !== before.url) changes.url = { from: before.url, to: url };
      if (input.events) {
        changes.events = { from: before.events.join(','), to: input.events.join(',') };
      }
      if (input.status && input.status !== before.status) {
        changes.status = { from: before.status, to: input.status };
      }
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.updated',
        entityType: 'webhook',
        entityId: id,
        changes,
      });
      return toDto(await this.find(tx, id));
    });
  }

  /** Secreto nuevo: el anterior deja de valer en el acto. Se muestra una sola vez. */
  rotateSecret(id: string): Promise<WebhookDto & { secret: string }> {
    return this.tenantDb.run(async (tx) => {
      await this.find(tx, id);
      const secret = newWebhookSecret();
      await tx.webhookSubscription.update({
        where: { id },
        data: {
          secretCiphertext: this.dispatcher.secrets.seal(secret),
          secretHint: secret.slice(-4),
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'security',
        action: 'webhook.secret_rotated',
        entityType: 'webhook',
        entityId: id,
      });
      return { ...toDto(await this.find(tx, id)), secret };
    });
  }

  remove(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      await tx.webhookSubscription.delete({ where: { id } });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.deleted',
        entityType: 'webhook',
        entityId: id,
        changes: { url: { from: before.url, to: null } },
      });
    });
  }

  deliveries(
    id: string,
    query: { cursor?: string | undefined; status?: 'pending' | 'succeeded' | 'failed' | undefined },
  ): Promise<{ items: WebhookDeliveryDto[]; nextCursor: string | null }> {
    return this.tenantDb.run(async (tx) => {
      await this.find(tx, id);
      const rows = await tx.webhookDelivery.findMany({
        where: {
          subscriptionId: id,
          ...(query.status ? { status: query.status } : {}),
          ...(query.cursor ? { id: { lt: query.cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: PAGE + 1,
      });
      const page = rows.slice(0, PAGE);
      return {
        items: page.map(toDelivery),
        nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** Vuelve a enviar una entrega (con el mismo id de evento) y reinicia sus reintentos. */
  redeliver(id: string, deliveryId: string): Promise<WebhookDeliveryDto> {
    return this.tenantDb.run(async (tx) => {
      const sub = await this.find(tx, id);
      if (sub.status !== 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: 'webhook_inactive' },
        ]);
      }
      const d = await tx.webhookDelivery.findFirst({
        where: { id: deliveryId, subscriptionId: id },
      });
      if (!d) throw new AppError(ErrorCode.notFound);
      if (d.status === 'pending') return toDelivery(d);
      const now = this.clock.now();
      const updated = await tx.webhookDelivery.update({
        where: { id: d.id },
        data: { status: 'pending', attempts: 0, nextAttemptAt: now, error: null },
      });
      const organizationId = currentOrganizationId();
      onCommit(
        () => void this.dispatcher.enqueue(organizationId, d.id, `manual${now.getTime()}`, 0),
      );
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.redelivered',
        entityType: 'webhook',
        entityId: id,
        context: { deliveryId, eventId: d.eventId },
      });
      return toDelivery(updated);
    });
  }

  /**
   * Recuperación (03 §14): vuelve a publicar a esta suscripción los eventos desde una fecha. Las
   * entregas ya hechas se repiten con el mismo id de evento; el receptor las reconoce.
   */
  replay(id: string, from: Date): Promise<{ queued: number; until: string | null }> {
    return this.tenantDb.run(async (tx) => {
      const sub = await this.find(tx, id);
      if (sub.status !== 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: 'webhook_inactive' },
        ]);
      }
      const internal = [
        ...new Set(
          (sub.events as IntegrationEvent[]).flatMap((e) => INTEGRATION_EVENTS[e]?.internal ?? []),
        ),
      ].filter((t) => PUBLISHED_INTERNAL_EVENTS.includes(t));
      const events = await tx.domainEvent.findMany({
        where: { eventType: { in: internal }, occurredAt: { gte: from, lte: this.clock.now() } },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: MAX_REPLAY,
      });
      let queued = 0;
      for (const event of events) {
        queued += (await this.dispatcher.fanOut(event, tx, id)).length;
      }
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.replayed',
        entityType: 'webhook',
        entityId: id,
        context: { from: from.toISOString(), events: events.length, queued },
      });
      return {
        queued,
        until:
          events.length === MAX_REPLAY ? (events.at(-1)?.occurredAt.toISOString() ?? null) : null,
      };
    });
  }

  /** Envía un `webhook.ping` para probar la dirección y la firma. Sin reintentos. */
  ping(id: string): Promise<WebhookDeliveryDto> {
    return this.tenantDb.run(async (tx) => {
      const sub = await this.find(tx, id);
      if (sub.client.status !== 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: 'client_revoked' },
        ]);
      }
      const organizationId = currentOrganizationId();
      const org = await tx.organizationRef.findFirstOrThrow({ select: { platformOrgId: true } });
      const eventId = newId();
      const now = this.clock.now();
      const row = await tx.webhookDelivery.create({
        data: {
          id: newId(),
          organizationId,
          subscriptionId: id,
          eventId,
          eventType: WEBHOOK_PING,
          payload: {
            id: eventId,
            type: WEBHOOK_PING,
            specVersion: '1',
            occurredAt: now.toISOString(),
            organizationId: org.platformOrgId,
            source: 'commerce',
            correlationId: requestContext.get()?.correlationId ?? null,
            data: { object: 'webhook', id },
          },
          nextAttemptAt: now,
        },
      });
      onCommit(() => void this.dispatcher.enqueue(organizationId, row.id, 0, 0));
      return toDelivery(row);
    });
  }

  private checkUrl(raw: string): string {
    try {
      return assertWebhookUrl(raw, this.env.WEBHOOK_ALLOW_PRIVATE_URLS).toString();
    } catch (e) {
      if (e instanceof UnsafeUrlError) {
        throw new AppError(ErrorCode.webhookUrlNotAllowed, e.message, [
          { path: 'url', code: e.message },
        ]);
      }
      throw e;
    }
  }

  /** Un evento sólo se puede pedir si el cliente tiene el alcance de lectura que exige. */
  private assertEventsInScope(events: IntegrationEvent[], scopes: readonly string[]): void {
    const out = events.filter((e) => !scopes.includes(INTEGRATION_EVENTS[e].scope));
    if (out.length > 0) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'events', code: 'out_of_scope', message: out.join(',') },
      ]);
    }
  }

  private async find(tx: Tx, id: string): Promise<Row> {
    const row = await tx.webhookSubscription.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }
}

function toDto(r: Row): WebhookDto {
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    events: r.events as IntegrationEvent[],
    client: { id: r.client.id, name: r.client.name, status: r.client.status },
    status: r.status,
    consecutiveFailures: r.consecutiveFailures,
    lastDeliveryAt: r.lastDeliveryAt?.toISOString() ?? null,
    disabledAt: r.disabledAt?.toISOString() ?? null,
    secretHint: r.secretHint,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

function toDelivery(d: WebhookDelivery): WebhookDeliveryDto {
  return {
    id: d.id,
    eventId: d.eventId,
    eventType: d.eventType,
    status: d.status,
    attempts: d.attempts,
    responseStatus: d.responseStatus,
    error: d.error,
    durationMs: d.durationMs,
    createdAt: d.createdAt.toISOString(),
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
    nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
  };
}
