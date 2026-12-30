import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, IntegrationScope } from '@commerce/contracts';
import type { Clock } from '@commerce/shared';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { TtlCache } from '../../../core/cache/ttl-cache';
import { CLOCK } from '../../../core/clock/clock';
import { requestContext } from '../../../core/context/request-context';
import { TenantDb } from '../../../core/db/tenant-db';
import { AppError } from '../../../core/errors/app-error';
import { IntegrationClientChanges } from '../../../core/security/integration-client-changes';
import { REDIS } from '../../../core/redis/redis.module';

/** Pedidos por minuto y por cliente. Protege a Commerce de un integrador en bucle. */
export const INTEGRATION_BURST_PER_MINUTE = 600;

interface ClientEntry {
  id: string;
  memberId: string;
  product: string;
  scopes: string[];
}

const SCOPES = new Set<string>(IntegrationScope.options);

/**
 * Autenticación de un token de servicio (C09). El token ya lo validó el verificador OIDC; acá se
 * resuelve el cliente registrado en Commerce y su cuenta técnica. Los alcances efectivos son sólo
 * los del registro en Commerce: el `scope` del token no se usa hasta validar su significado (C09).
 */
@Injectable()
export class IntegrationClientAuth {
  /** Revocar un cliente tarda hasta 30 s en verse en otros procesos. */
  private readonly cache = new TtlCache<ClientEntry | null>(30_000);

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(CLOCK) private readonly clock: Clock,
    changes: IntegrationClientChanges,
  ) {
    changes.onChange((organizationId, clientId) => this.invalidate(organizationId, clientId));
  }

  async authenticate(
    organizationId: string,
    platformOrgId: string,
    clientId: string,
    reply?: FastifyReply,
  ): Promise<void> {
    const client = await this.resolve(organizationId, clientId);
    if (!client) throw new AppError(ErrorCode.integrationClientRequired);
    await this.limit(client.id, reply);
    const ctx = requestContext.require();
    ctx.organizationId = organizationId;
    ctx.platformOrgId = platformOrgId;
    ctx.memberId = client.memberId;
    ctx.platformUserId = `client:${clientId}`;
    ctx.actorType = 'api';
    ctx.actorId = client.memberId;
    ctx.integrationClient = { id: client.id, product: client.product, scopes: client.scopes };
    await this.markUsed(organizationId, client.id);
  }

  invalidate(organizationId: string, clientId: string): void {
    this.cache.delete(`${organizationId}:${clientId}`);
  }

  private async resolve(organizationId: string, clientId: string): Promise<ClientEntry | null> {
    const key = `${organizationId}:${clientId}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const entry = await this.tenantDb.run(
      async (tx) => {
        const row = await tx.integrationClient.findFirst({
          where: { clientId, status: 'active' },
          select: { id: true, memberId: true, product: true, scopes: true },
        });
        return row ? { ...row, scopes: row.scopes.filter((s) => SCOPES.has(s)) } : null;
      },
      { organizationId },
    );
    this.cache.set(key, entry);
    return entry;
  }

  private async limit(id: string, reply: FastifyReply | undefined): Promise<void> {
    const now = this.clock.now();
    const key = `commerce:integration:min:${id}:${Math.floor(now.getTime() / 60_000)}`;
    const res = (await this.redis.multi().incr(key).expire(key, 90).exec()) as
      [unknown, number][] | null;
    const used = Number(res?.[0]?.[1] ?? 0);
    const reset = 60 - Math.floor((now.getTime() % 60_000) / 1000);
    reply?.header('RateLimit-Limit', String(INTEGRATION_BURST_PER_MINUTE));
    reply?.header('RateLimit-Remaining', String(Math.max(0, INTEGRATION_BURST_PER_MINUTE - used)));
    reply?.header('RateLimit-Reset', String(reset));
    if (used > INTEGRATION_BURST_PER_MINUTE) {
      reply?.header('Retry-After', String(reset));
      throw new AppError(ErrorCode.rateLimited, 'Too many requests per minute');
    }
  }

  /** Último uso con precisión de un minuto: no se escribe en cada pedido. */
  private async markUsed(organizationId: string, id: string): Promise<void> {
    const fresh = await this.redis.set(`commerce:integration:seen:${id}`, '1', 'EX', 60, 'NX');
    if (fresh !== 'OK') return;
    await this.tenantDb.run(
      (tx) =>
        tx.integrationClient.update({ where: { id }, data: { lastUsedAt: this.clock.now() } }),
      { organizationId },
    );
  }
}
