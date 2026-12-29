import { Prisma, PrismaClient } from './generated/client';

export { Prisma, PrismaClient };
export * from './generated/client';
export * from './tenant-tables';

export interface CreatePrismaClientOptions {
  url: string;
  /** Activa el log de consultas (sólo desarrollo). */
  logQueries?: boolean;
  /** Avisa de las consultas que tardan más de `slowQueryMs` (sin parámetros: pueden tener datos). */
  slowQueryMs?: number;
  onSlowQuery?: (event: { durationMs: number; query: string }) => void;
}

/**
 * Cliente de aplicación. Debe usar el rol `commerce_app` (sin BYPASSRLS): ver docs/05-arquitectura-tecnica.md
 */
export function createPrismaClient(options: CreatePrismaClientOptions): PrismaClient {
  const watchSlow = Boolean(options.slowQueryMs && options.onSlowQuery);
  const client = new PrismaClient({
    datasources: { db: { url: options.url } },
    log: [
      ...(options.logQueries ? (['query'] as const) : []),
      ...(watchSlow ? [{ emit: 'event' as const, level: 'query' as const }] : []),
      'warn' as const,
      'error' as const,
    ],
  });
  if (watchSlow) {
    (
      client as unknown as {
        $on(e: 'query', cb: (q: { duration: number; query: string }) => void): void;
      }
    ).$on('query', (q) => {
      if (q.duration >= options.slowQueryMs!)
        options.onSlowQuery!({ durationMs: q.duration, query: q.query.slice(0, 2000) });
    });
  }
  return client;
}
