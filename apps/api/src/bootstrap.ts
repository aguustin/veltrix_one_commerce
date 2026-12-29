import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { genRequestId } from './core/logging/logging';
import { metrics } from './core/observability/metrics';
import { HttpModule } from './http.module';
import { WorkerModule } from './worker.module';

export async function createHttpApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    HttpModule,
    new FastifyAdapter({ genReqId: genRequestId, bodyLimit: 1024 * 1024, trustProxy: true }),
    { bufferLogs: true, rawBody: true },
  );
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready', 'metrics'] });
  // Duración y estado por plantilla de ruta (nunca la URL con ids: cardinalidad acotada).
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onResponse', (req, reply, done) => {
      const route = req.routeOptions?.url ?? 'unmatched';
      if (route !== '/metrics' && !route.startsWith('/health'))
        metrics.request(req.method, route, reply.statusCode, reply.elapsedTime / 1000);
      done();
    });
  app.enableShutdownHooks();
  return app;
}

export async function startHttp(port: number): Promise<NestFastifyApplication> {
  const app = await createHttpApp();
  await app.listen({ port, host: '0.0.0.0' });
  return app;
}

export async function startWorker() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  await app.init();
  return app;
}
