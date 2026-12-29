import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { JobRegistry } from './job-registry';
import type { QueueName } from './queues';

/** Latido del worker en Redis: /metrics informa su antigüedad. */
export const WORKER_HEARTBEAT_KEY = 'commerce:worker:heartbeat';

const CONCURRENCY: Partial<Record<QueueName, number>> = {
  'domain-events': 10,
  'platform-events': 5,
  maintenance: 2,
  scheduled: 4,
  email: 5,
  exchange: 2,
  webhooks: 10,
  files: 2,
};

/** Sólo en el proceso worker: consume las colas con manejadores registrados. */
@Injectable()
export class WorkerHost implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerHost.name);
  private readonly workers: Worker[] = [];
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly registry: JobRegistry,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    for (const queue of this.registry.queues()) {
      const worker = new Worker(
        queue,
        async (job) => {
          const handler = this.registry.resolve(queue, job.name);
          if (!handler) throw new Error(`Sin manejador para ${queue}/${job.name}`);
          return handler(job);
        },
        { connection: this.redis.duplicate(), concurrency: CONCURRENCY[queue] ?? 1 },
      );
      worker.on('failed', (job, err) =>
        this.logger.warn(
          { err, queue, job: job?.name, jobId: job?.id, attempt: job?.attemptsMade },
          'Job falló',
        ),
      );
      this.workers.push(worker);
    }
    this.logger.log(`Worker escuchando: ${this.registry.queues().join(', ')}`);
    const beat = () =>
      void this.redis.set(WORKER_HEARTBEAT_KEY, String(Date.now()), 'EX', 300).catch(() => {});
    beat();
    this.heartbeat = setInterval(beat, 15_000);
    this.heartbeat.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.heartbeat);
    await Promise.all(this.workers.map((w) => w.close()));
  }
}
