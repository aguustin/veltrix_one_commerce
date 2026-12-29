// Utilidades compartidas por backup.mjs y restore.mjs: ejecutan pg_dump, pg_restore y psql desde
// el PATH o, si PG_TOOLS_CONTAINER está definido, dentro de ese contenedor de Docker (desarrollo:
// la imagen de PostgreSQL trae las herramientas de la misma versión que el servidor).
import { spawn } from 'node:child_process';

const container = process.env.PG_TOOLS_CONTAINER;

/** Datos de conexión de una URL postgresql://usuario:clave@host:puerto/base. */
export function parseUrl(url) {
  const u = new URL(url);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: u.port || '5432',
    database: u.pathname.replace(/^\//, ''),
  };
}

export function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/**
 * Ejecuta una herramienta. Dentro del contenedor la base se alcanza por localhost:5432.
 * `stdin`/`stdout` pueden ser streams (para volcar o leer el backup sin cargarlo en memoria).
 */
export function run(tool, url, args, { stdin, stdout, capture = false } = {}) {
  const c = parseUrl(url);
  const conn = container
    ? ['-h', 'localhost', '-p', '5432', '-U', c.user]
    : ['-h', c.host, '-p', c.port, '-U', c.user];
  const [cmd, argv] = container
    ? [
        'docker',
        ['exec', '-i', '-e', `PGPASSWORD=${c.password}`, container, tool, ...conn, ...args],
      ]
    : [tool, [...conn, ...args]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, {
      env: { ...process.env, PGPASSWORD: c.password },
      stdio: [stdin ? 'pipe' : 'ignore', stdout || capture ? 'pipe' : 'inherit', 'pipe'],
    });
    let out = '';
    let err = '';
    if (stdin) stdin.pipe(child.stdin);
    if (stdout) child.stdout.pipe(stdout);
    else if (capture) child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${tool} terminó con ${code}: ${err.trim()}`)),
    );
  });
}

/** Cantidad exacta de filas por tabla de negocio (requiere un rol que no esté sujeto a RLS). */
export async function rowCounts(url) {
  const sql = `SELECT table_name || '=' || (xpath('/row/c/text()', query_to_xml(
      format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
    FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
   ORDER BY table_name`;
  const out = await run('psql', url, ['-d', parseUrl(url).database, '-At', '-c', sql], {
    capture: true,
  });
  return Object.fromEntries(
    out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [t, n] = l.split('=');
        return [t, Number(n)];
      }),
  );
}

export async function lastMigration(url) {
  const out = await run(
    'psql',
    url,
    [
      '-d',
      parseUrl(url).database,
      '-At',
      '-c',
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1',
    ],
    { capture: true },
  );
  return out.trim();
}
