import 'reflect-metadata';
import { loadDotenv } from '../core/config/load-dotenv';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CoreModule } from '../core/core.module';
import { IntegrityModule } from '../modules/operations/integrity.module';
import { IntegrityService } from '../modules/operations/integrity.service';

@Module({ imports: [CoreModule, IntegrityModule] })
class IntegrityCliModule {}

/**
 * Verificación de integridad de todas las organizaciones (docs/09 §5). Uso típico: después de
 * restaurar un backup o ante una sospecha.
 *   node dist/ops/integrity.js          → JSON por salida estándar
 * Sale con código 1 si hay hallazgos críticos, 0 si no.
 */
async function main() {
  loadDotenv();
  const app = await NestFactory.createApplicationContext(IntegrityCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const results = await app.get(IntegrityService).checkAll();
    const withFindings = results.filter((r) => r.findings.length);
    const critical = withFindings.some((r) => r.findings.some((f) => f.severity === 'critical'));
    process.stdout.write(
      `${JSON.stringify({ organizations: results.length, critical, results: withFindings }, null, 2)}\n`,
    );
    process.exitCode = critical ? 1 : 0;
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 2;
});
