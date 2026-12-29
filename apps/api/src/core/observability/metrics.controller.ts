import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Header, Headers, Inject, NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Public } from '../auth/public.decorator';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { SystemDb } from '../db/system-db';
import { QueueService } from '../queue/queue.service';
import { QueueName } from '../queue/queues';
import { REDIS } from '../redis/redis.module';
import { WORKER_HEARTBEAT_KEY } from '../queue/worker-host';
import { Metrics } from './metrics';

type Gauge = { name: string; help: string; labels?: Record<string, string>; value: number };

const OPS_HELP: Record<string, string> = {
  outbox_pending: 'Eventos de dominio sin publicar',
  outbox_oldest_pending_seconds: 'Antigüedad del evento sin publicar más viejo',
  webhook_deliveries_pending: 'Entregas de webhooks pendientes',
  webhook_deliveries_failed_24h: 'Entregas de webhooks fallidas en 24 h',
  webhooks_disabled: 'Webhooks desactivados por fallas',
  platform_events_failed: 'Eventos de plataforma con error',
  organizations_active: 'Organizaciones activas',
};

/**
 * Métricas para Prometheus (05 §13). Fuera de /api/v1 y protegidas con METRICS_TOKEN: sin token
 * configurado no existen. Sólo exponen conteos y tiempos, nunca datos de una organización.
 */
@Public()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly metrics: Metrics,
    private readonly db: SystemDb,
    private readonly queues: QueueService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('cache-control', 'no-store')
  async scrape(@Headers('authorization') authorization?: string): Promise<string> {
    this.authorize(authorization);
    const gauges: Gauge[] = [];
    const settled = await Promise.allSettled([
      this.queueGauges(gauges),
      this.opsGauges(gauges),
      this.workerGauge(gauges),
    ]);
    gauges.push({
      name: 'commerce_metrics_collect_errors',
      help: 'Fuentes de métricas que no respondieron',
      value: settled.filter((s) => s.status === 'rejected').length,
    });
    return this.metrics.render(gauges);
  }

  private authorize(header?: string): void {
    const token = this.env.METRICS_TOKEN;
    if (!token) throw new NotFoundException();
    const given = Buffer.from(header?.replace(/^Bearer\s+/i, '') ?? '');
    const expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new NotFoundException();
  }

  private async queueGauges(out: Gauge[]): Promise<void> {
    for (const queue of Object.values(QueueName)) {
      const counts = await this.queues
        .get(queue)
        .getJobCounts('waiting', 'active', 'delayed', 'failed');
      for (const [state, value] of Object.entries(counts))
        out.push({
          name: 'commerce_queue_jobs',
          help: 'Trabajos por cola y estado',
          labels: { queue, state },
          value,
        });
    }
  }

  private async opsGauges(out: Gauge[]): Promise<void> {
    for (const { metric, value } of await this.db.opsSnapshot())
      out.push({
        name: `commerce_${metric}`,
        help: OPS_HELP[metric] ?? metric,
        value: Number(value),
      });
  }

  private async workerGauge(out: Gauge[]): Promise<void> {
    const beat = Number(await this.redis.get(WORKER_HEARTBEAT_KEY));
    out.push({
      name: 'commerce_worker_heartbeat_age_seconds',
      help: 'Segundos desde el último latido del worker (alto = worker caído)',
      value: beat ? (Date.now() - beat) / 1000 : 1e9,
    });
  }
}
