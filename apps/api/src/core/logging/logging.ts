import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Env } from '../config/env';
import { requestContext } from '../context/request-context';

const REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

/** Usa el x-request-id entrante si es válido (para correlación con el BFF) o genera uno. */
export function genRequestId(req: { headers: IncomingHttpHeaders }): string {
  const header = req.headers['x-request-id'];
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID();
}

export function loggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV === 'development'
          ? { target: 'pino-pretty', options: { singleLine: true } }
          : undefined,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-veltrix-signature"]',
          'req.headers["veltrix-signature"]',
          'req.headers["x-csrf-token"]',
        ],
        censor: '[redacted]',
      },
      autoLogging: { ignore: (req) => (req.url ?? '').startsWith('/health') },
      customProps: () => {
        const ctx = requestContext.get();
        if (!ctx) return {};
        return {
          ...(ctx.correlationId && ctx.correlationId !== ctx.requestId
            ? { correlationId: ctx.correlationId }
            : {}),
          ...(ctx.organizationId
            ? { organizationId: ctx.organizationId, memberId: ctx.memberId }
            : {}),
          ...(ctx.integrationClient ? { integrationClient: ctx.integrationClient.id } : {}),
        };
      },
    },
  };
}
