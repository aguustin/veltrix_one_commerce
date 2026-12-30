import 'reflect-metadata';
import { loadDotenv } from '../core/config/load-dotenv';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Prisma } from '@commerce/db';
import { ENV } from '../core/config/config.module';
import type { Env } from '../core/config/env';
import { CoreModule } from '../core/core.module';
import type { Tx } from '../core/db/prisma.service';
import { SystemDb } from '../core/db/system-db';
import { TenantDb } from '../core/db/tenant-db';
import { SecretBox } from '../core/security/secret-box';

@Module({ imports: [CoreModule] })
class ResealCliModule {}

/**
 * Recifrado de los secretos guardados con la clave actual de cada llavero (docs/09 §7).
 *
 *   node dist/ops/reseal.js            → informe: qué está sellado con qué clave (no cambia nada)
 *   node dist/ops/reseal.js --apply    → vuelve a sellar con la clave actual lo que no lo esté
 *
 * Requiere la clave anterior en `*_SECRET_KEY_PREVIOUS` para abrir lo sellado con ella. Cada valor
 * se reemplaza sólo si sigue igual al leído: si la aplicación lo cambió mientras tanto, ya quedó
 * con la clave actual y no se pisa. No toca `updated_at` ni imprime secretos.
 *
 * Código de salida: 0 si todo queda con la clave actual; 1 si queda algo pendiente (en el informe)
 * o ilegible con las claves configuradas; 2 ante un error.
 */

type BoxName = 'fiscal' | 'payments' | 'integrations';

interface Target {
  box: BoxName;
  table: string;
  key: string;
  columns: string[];
}

/** Toda columna sellada con un SecretBox. Agregar acá cualquier columna nueva. */
const TARGETS: Target[] = [
  {
    box: 'fiscal',
    table: 'fiscal_settings',
    key: 'organization_id',
    columns: ['certificate', 'private_key', 'access_ticket'],
  },
  { box: 'payments', table: 'payment_provider', key: 'id', columns: ['credentials'] },
  { box: 'integrations', table: 'webhook_subscription', key: 'id', columns: ['secret_ciphertext'] },
];

interface Tally {
  keyId: string;
  values: number;
  current: number;
  previous: number;
  legacy: number;
  resealed: number;
  changedMeanwhile: number;
  unreadable: { organizationId: string; table: string; column: string; row: string }[];
}

function boxes(env: Env): Record<BoxName, SecretBox> {
  return {
    fiscal: new SecretBox(env.FISCAL_SECRET_KEY, env.FISCAL_SECRET_KEY_PREVIOUS),
    payments: new SecretBox(env.PAYMENTS_SECRET_KEY, env.PAYMENTS_SECRET_KEY_PREVIOUS),
    integrations: new SecretBox(env.INTEGRATIONS_SECRET_KEY, env.INTEGRATIONS_SECRET_KEY_PREVIOUS),
  };
}

async function processTarget(
  tx: Tx,
  organizationId: string,
  target: Target,
  box: SecretBox,
  tally: Tally,
  apply: boolean,
): Promise<void> {
  const table = Prisma.raw(`"${target.table}"`);
  const key = Prisma.raw(`"${target.key}"`);
  for (const name of target.columns) {
    const column = Prisma.raw(`"${name}"`);
    const rows = await tx.$queryRaw<{ row: string; value: string }[]>(
      Prisma.sql`SELECT ${key}::text AS row, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`,
    );
    for (const { row, value } of rows) {
      tally.values += 1;
      const state = box.state(value);
      tally[state] += 1;
      // Se abre todo, también lo que ya está con la clave actual: así el informe confirma que
      // cada valor es legible, no sólo con qué clave figura.
      let next: string;
      try {
        next = state === 'current' ? (box.open(value), value) : box.reseal(value);
      } catch {
        tally.unreadable.push({ organizationId, table: target.table, column: name, row });
        continue;
      }
      if (state === 'current' || !apply) continue;
      const updated = await tx.$executeRaw(
        Prisma.sql`UPDATE ${table} SET ${column} = ${next} WHERE ${key}::text = ${row} AND ${column} = ${value}`,
      );
      if (updated === 1) tally.resealed += 1;
      else tally.changedMeanwhile += 1;
    }
  }
}

async function main() {
  loadDotenv();
  const apply = process.argv.includes('--apply');
  const app = await NestFactory.createApplicationContext(ResealCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const ring = boxes(app.get<Env>(ENV));
    const tally = (box: SecretBox): Tally => ({
      keyId: box.currentKeyId,
      values: 0,
      current: 0,
      previous: 0,
      legacy: 0,
      resealed: 0,
      changedMeanwhile: 0,
      unreadable: [],
    });
    const tallies: Record<BoxName, Tally> = {
      fiscal: tally(ring.fiscal),
      payments: tally(ring.payments),
      integrations: tally(ring.integrations),
    };

    const tenantDb = app.get(TenantDb);
    // Todas las organizaciones, también suspendidas o dadas de baja: sus secretos deben quedar
    // legibles con la clave actual antes de retirar la anterior.
    const organizations = await app.get(SystemDb).listOrganizations();
    for (const org of organizations) {
      await tenantDb.run(
        async (tx) => {
          for (const target of TARGETS)
            await processTarget(tx, org.id, target, ring[target.box], tallies[target.box], apply);
        },
        { organizationId: org.id, timeoutMs: 60_000 },
      );
    }

    const pending = Object.values(tallies).some((t) =>
      apply ? t.unreadable.length > 0 : t.previous + t.legacy > 0 || t.unreadable.length > 0,
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          mode: apply ? 'apply' : 'check',
          organizations: organizations.length,
          pending,
          boxes: tallies,
        },
        null,
        2,
      )}\n`,
    );
    process.exitCode = pending ? 1 : 0;
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${String(err)}\n`);
  process.exitCode = 2;
});
