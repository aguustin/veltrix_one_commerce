import 'server-only';
import { Redis } from 'ioredis';
import { env } from '@/env';

const globalForRedis = globalThis as unknown as { commerceRedis?: Redis };

/** Conexión única por proceso (sobrevive a recargas en desarrollo). */
export function redis(): Redis {
  globalForRedis.commerceRedis ??= new Redis(env().REDIS_URL, { maxRetriesPerRequest: 2 });
  return globalForRedis.commerceRedis;
}
