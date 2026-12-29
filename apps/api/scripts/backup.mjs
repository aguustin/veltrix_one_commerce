// Backup lógico de Commerce (docs/09 §4): base de datos (pg_dump, formato custom) y, con --files,
// los archivos adjuntos del bucket. Complementa —no reemplaza— el backup continuo con
// recuperación a un punto en el tiempo del servicio administrado de PostgreSQL.
//
//   node scripts/backup.mjs [--files] [--out <directorio>]
//
// Variables: DATABASE_MIGRATION_URL (rol dueño del esquema; debe poder leer sin RLS: superusuario
// o BYPASSRLS), S3_* para los archivos, BACKUP_DIR (por defecto ./backups), PG_TOOLS_CONTAINER.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { config } from 'dotenv';
import { lastMigration, parseUrl, rowCounts, run } from './pg-tools.mjs';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = process.env.DATABASE_MIGRATION_URL;
if (!url) throw new Error('Falta DATABASE_MIGRATION_URL');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = resolve(option('--out') ?? process.env.BACKUP_DIR ?? 'backups', stamp);
await mkdir(dir, { recursive: true });

const sha256 = async (file) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
};

console.log(`Backup en ${dir}`);
const started = Date.now();
const migration = await lastMigration(url);
const counts = await rowCounts(url);

// --format=custom: comprimido y restaurable por partes. Incluye dueños y permisos: las funciones
// SECURITY DEFINER y las políticas de RLS deben volver con su dueño (commerce_system).
const dumpFile = join(dir, 'database.dump');
await run('pg_dump', url, ['-d', parseUrl(url).database, '--format=custom', '--compress=6'], {
  stdout: createWriteStream(dumpFile),
});
const dump = {
  file: 'database.dump',
  bytes: (await stat(dumpFile)).size,
  sha256: await sha256(dumpFile),
};
console.log(`  base: ${(dump.bytes / 1024).toFixed(0)} KB, migración ${migration}`);

let files = null;
if (flag('--files')) {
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
  files = { bucket: Bucket, objects: 0, bytes: 0 };
  let ContinuationToken;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
    for (const o of page.Contents ?? []) {
      const target = join(dir, 'files', ...o.Key.split('/'));
      if (!target.startsWith(join(dir, 'files'))) throw new Error(`Clave inválida: ${o.Key}`);
      await mkdir(dirname(target), { recursive: true });
      const obj = await s3.send(new GetObjectCommand({ Bucket, Key: o.Key }));
      await pipeline(obj.Body, createWriteStream(target));
      files.objects += 1;
      files.bytes += o.Size ?? 0;
    }
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  console.log(`  archivos: ${files.objects} (${(files.bytes / 1024).toFixed(0)} KB)`);
}

const manifest = {
  createdAt: new Date().toISOString(),
  database: parseUrl(url).database,
  migration,
  dump,
  rowCounts: counts,
  files,
  seconds: Math.round((Date.now() - started) / 1000),
};
await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Listo en ${manifest.seconds} s. Manifiesto: ${join(dir, 'manifest.json')}`);
