import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CORRELATION_HEADER } from '@commerce/contracts';
import { requestContext } from './request-context';

/** Ids de correlación aceptados: se guardan y se reenvían, así que se limita su forma. */
const CORRELATION = /^[\w.:-]{1,100}$/;

type RawRequest = IncomingMessage & { id?: string };

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: RawRequest, res: ServerResponse, next: () => void): void {
    const requestId = String(req.id ?? req.headers['x-request-id'] ?? '');
    res.setHeader('x-request-id', requestId);
    const raw = req.headers[CORRELATION_HEADER];
    const received = typeof raw === 'string' && CORRELATION.test(raw) ? raw : undefined;
    const correlationId = received ?? requestId;
    res.setHeader(CORRELATION_HEADER, correlationId);
    const ua = req.headers['user-agent'];
    requestContext.run(
      {
        requestId,
        correlationId,
        actorType: 'member',
        ip: req.socket.remoteAddress,
        userAgent: typeof ua === 'string' ? ua.slice(0, 500) : undefined,
      },
      next,
    );
  }
}
