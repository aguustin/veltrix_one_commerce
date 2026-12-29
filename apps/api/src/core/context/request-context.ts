import { AsyncLocalStorage } from 'node:async_hooks';
import type { ActorType } from '@commerce/contracts';

/**
 * Contexto del request (o del job). Es un objeto mutable: el middleware lo crea y el guard de
 * autenticación lo completa con la organización y el miembro.
 */
export interface RequestContext {
  requestId: string;
  organizationId?: string;
  platformOrgId?: string;
  memberId?: string;
  platformUserId?: string;
  actorType: ActorType;
  actorId?: string;
  ip?: string;
  userAgent?: string;
  /** Correlación entre productos (03 §13): `x-correlation-id` recibido o el id del request. */
  correlationId?: string;
  /** Cliente de integración que hace el pedido (E9). Sólo puede usar la API de integración. */
  integrationClient?: { id: string; product: string; scopes: string[] };
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run<T>(ctx: RequestContext, fn: () => T): T {
    return storage.run(ctx, fn);
  },
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  require(): RequestContext {
    const ctx = storage.getStore();
    if (!ctx) throw new Error('No hay contexto de request activo');
    return ctx;
  },
};

/**
 * Ejecuta `fn` con otro actor (p. ej. la plataforma al aprovisionar), conservando el requestId.
 * No modifica el contexto del request en curso.
 */
export function withActor<T>(actorType: ActorType, fn: () => T, actorId?: string): T {
  const parent = requestContext.get();
  return requestContext.run(
    {
      requestId: parent?.requestId ?? 'system',
      ip: parent?.ip,
      userAgent: parent?.userAgent,
      correlationId: parent?.correlationId,
      actorType,
      actorId,
    },
    fn,
  );
}
