// Restauración de un backup de backup.mjs en una base NUEVA y verificación (docs/09 §4).
//
//   node scripts/restore.mjs <directorio-del-backup> --database <nombre> [--files] [--integrity]
//
// - Nunca escribe sobre una base existente: crea <nombre> y falla si ya existe.
// - Los roles (commerce_app, commerce_app_user, commerce_system) son del clúster y deben existir
//   antes de restaurar (docker/postgres/init/01-roles.sql o el equipo de operación).
// - Verifica: suma de control del volcado, última migración y filas por tabla contra el manifiesto.
// - --integrity corre la verificación de integridad (dist/ops/integrity.js) contra la base
//   restaurada con el rol de la aplicación, como lo haría la API.
// - --files sube los archivos del backup al bucket S3_BUCKET (por defecto, no se tocan).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from 'dotenv';
import { lastMigration, parseUrl, rowCounts, run, withDatabase } from './pg-tools.mjs';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const source = args[0] && !args[0].startsWith('--') ? resolve(args[0]) : null;
const database = option('--database');
if (!source || !database) {
  console.error(
    'Uso: node scripts/restore.mjs <backup> --database <nombre-nuevo> [--files] [--integrity]',
  );
  process.exit(2);
}
if (!/^[a-z][a-z0-9_]{2,62}$/.test(database)) throw new Error('Nombre de base inválido');
const adminUrl = process.env.DATABASE_MIGRATION_URL;
if (!adminUrl) throw new Error('Falta DATABASE_MIGRATION_URL');

const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
const dumpFile = join(source, manifest.dump.file);
const hash = createHash('sha256');
await pipeline(createReadStream(dumpFile), hash);
if (hash.digest('hex') !== manifest.dump.sha256)
  throw new Error('El volcado no coincide con su suma de control');
console.log(
  `Backup del ${manifest.createdAt} (migración ${manifest.migration}): suma de control correcta`,
);

const started = Date.now();
const maintenance = withDatabase(adminUrl, 'postgres');
const exists = await run(
  'psql',
  maintenance,
  ['-d', 'postgres', '-At', '-c', `SELECT 1 FROM pg_database WHERE datname = '${database}'`],
  { capture: true },
);
if (exists.trim()) throw new Error(`La base ${database} ya existe: elegí otro nombre`);
await run('psql', maintenance, [
  '-d',
  'postgres',
  '-v',
  'ON_ERROR_STOP=1',
  '-c',
  `CREATE DATABASE ${database}`,
]);
await run('psql', maintenance, [
  '-d',
  'postgres',
  '-c',
  `GRANT CONNECT ON DATABASE ${database} TO commerce_app`,
]);

const targetUrl = withDatabase(adminUrl, database);
await run('pg_restore', targetUrl, ['-d', database, '--exit-on-error', '--single-transaction'], {
  stdin: createReadStream(dumpFile),
});
console.log(`  base restaurada en ${Math.round((Date.now() - started) / 1000)} s`);

let ok = true;
const migration = await lastMigration(targetUrl);
if (migration !== manifest.migration) {
  ok = false;
  console.error(`  migración: ${migration} ≠ ${manifest.migration}`);
}
const counts = await rowCounts(targetUrl);
const diffs = Object.entries(manifest.rowCounts).filter(([t, n]) => counts[t] !== n);
for (const [t, n] of diffs) console.error(`  ${t}: ${counts[t]} filas, el manifiesto dice ${n}`);
if (diffs.length) {
  ok = false;
  console.error(
    '  (si hubo escrituras durante el backup, el manifiesto puede diferir del volcado)',
  );
}
const tables = Object.keys(manifest.rowCounts).length;
const rows = Object.values(counts).reduce((a, n) => a + n, 0);
console.log(
  `  ${tables} tablas, ${rows} filas${diffs.length ? '' : ': coinciden con el manifiesto'}`,
);

if (flag('--files') && manifest.files) {
  const env = (name, fallback) => process.env[name] || fallback;
  const Bucket = env('S3_BUCKET', 'commerce-files');
  const s3 = new S3Client({
    endpoint: env('S3_ENDPOINT', 'http://localhost:8334'),
    region: env('S3_REGION', 'us-east-1'),
    forcePathStyle: true,
    credentials: {
      accessKeyId: env('S3_ACCESS_KEY', 'commerce-dev'),
      secretAccessKey: env('S3_SECRET_KEY', 'commerce-dev-secret'),
    },
  });
  const root = join(source, 'files');
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const filesToUpload = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  let n = 0;
  for (const file of filesToUpload) {
    const Key = relative(root, file).split(sep).join('/');
    await s3.send(
      new PutObjectCommand({
        Bucket,
        Key,
        Body: createReadStream(file),
        ContentLength: (await stat(file)).size,
      }),
    );
    n += 1;
  }
  console.log(`  archivos: ${n} subidos a ${Bucket}`);
  if (n !== manifest.files.objects) ok = false;
}

if (flag('--integrity')) {
  const appUrl = withDatabase(process.env.DATABASE_URL, database);
  const code = await new Promise((done) => {
    const child = spawn(
      process.execPath,
      [resolve(import.meta.dirname, '../dist/ops/integrity.js')],
      {
        env: { ...process.env, DATABASE_URL: appUrl },
        stdio: 'inherit',
      },
    );
    child.on('close', done);
  });
  console.log(
    `  integridad: ${code === 0 ? 'sin hallazgos críticos' : 'con hallazgos (ver arriba)'}`,
  );
  if (code === 2) ok = false;
}

console.log(
  ok ? 'Restauración verificada.' : 'Restauración con diferencias: revisar antes de usarla.',
);
process.exitCode = ok ? 0 : 1;
