# Veltrix One · Commerce

SaaS de gestión para comercios minoristas pequeños y medianos: catálogo, inventario, compras, ventas y POS, caja, pagos, finanzas y reportes. Forma parte del ecosistema Veltrix y delega identidad, organizaciones y suscripciones en Veltrix Platform.

La documentación del producto está en [`docs/`](docs/): del 01 (documento maestro) al 07 (prompt maestro), más el diagnóstico de la Etapa 0 y las decisiones tomadas ([08](docs/08-diagnostico-etapa-0.md)), la guía de operación: despliegue, monitoreo, backups y recuperación ([09](docs/09-operacion.md)), y la validación de los contratos con Veltrix Platform ([10](docs/10-validacion-contratos.md)).

## Requisitos

- Node.js 20.17 o superior (`.nvmrc` fija la versión de las imágenes) y pnpm 10.
- Docker Desktop en ejecución.

## Arranque

```bash
pnpm install
pnpm dev
```

`pnpm dev` crea `.env` desde `.env.example` si no existe, levanta la infraestructura con Docker Compose, aplica las migraciones, prepara el almacenamiento y arranca la plataforma simulada, la API (con su worker) y la web con recarga.

Para entrar, abrí http://localhost:3100 y elegí un usuario y una organización en la plataforma simulada. Por ejemplo, **Ana** (dueña de "Moda Norte (demo)") queda como administradora de Commerce automáticamente. Desde http://localhost:4100/admin se habilita o deshabilita Commerce, se dan o quitan accesos y se emiten eventos de plataforma.

## Puertos de desarrollo

Son distintos de los del CRM para que los dos productos corran a la vez.

| Servicio                                | Puerto                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Web (Next.js, BFF)                      | 3100 (salud en `/healthz`)                                                                        |
| API (NestJS)                            | 3101 (`/api/v1`, OpenAPI en `/api/v1/openapi.json`, salud en `/health/*`, métricas en `/metrics`) |
| Plataforma simulada (OIDC + directorio) | 4100                                                                                              |
| PostgreSQL 16 (base `commerce`)         | 55433                                                                                             |
| Redis 7                                 | 6380                                                                                              |
| Almacenamiento S3 de desarrollo         | 8334                                                                                              |
| ClamAV                                  | 3311                                                                                              |
| Mailpit (SMTP / interfaz)               | 1026 / 8026                                                                                       |

## Comandos

| Comando                                                                     | Qué hace                                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                                                  | Entorno completo con recarga                                                                                             |
| `pnpm db:migrate`                                                           | Aplica las migraciones pendientes                                                                                        |
| `pnpm typecheck`                                                            | Verificación de tipos de todo el monorepo                                                                                |
| `pnpm lint`                                                                 | ESLint de todo el monorepo                                                                                               |
| `pnpm --filter @commerce/api test`                                          | Pruebas unitarias de la API (permisos y alcances)                                                                        |
| `pnpm --filter @commerce/api test:integration`                              | Aislamiento multi-tenant contra PostgreSQL real (Testcontainers)                                                         |
| `node tools/dev-platform/scripts/login.mjs <usuario> <org>`                 | Tokens de prueba sin navegador (p. ej. `usr_ana org_acme`)                                                               |
| `pnpm run ci`                                                               | Pipeline completo: formato, lint, tipos, pruebas, build, límites, integración e imágenes                                 |
| `pnpm --filter @commerce/api ops:integrity`                                 | Verificación de integridad de saldos (requiere `build`)                                                                  |
| `pnpm --filter @commerce/api ops:platform-check`                            | Verificador de contratos contra la plataforma configurada (requiere `build`, docs/10 §5)                                 |
| `pnpm --filter @commerce/api ops:reseal [--apply]`                          | Informe y recifrado de secretos al rotar claves (requiere `build`, docs/09 §7)                                           |
| `node apps/api/scripts/backup.mjs --files`                                  | Backup lógico de la base y los archivos (`PG_TOOLS_CONTAINER=veltrix-commerce-dev-postgres-1` si no hay `pg_dump` local) |
| `node apps/api/scripts/restore.mjs <backup> --database <nueva> --integrity` | Restauración verificada en una base nueva                                                                                |

Las pruebas automáticas cubren solo las zonas de riesgo muy alto (aislamiento entre organizaciones y autorización por sucursal). Lo demás se verifica levantando el entorno y recorriendo los flujos.

## Estructura

```
apps/
  api/            NestJS + Fastify: monolito modular (HTTP y worker)
  web/            Next.js App Router: panel administrativo, POS y BFF
packages/
  contracts/      Contratos Zod compartidos (API, eventos, permisos)
  db/             Prisma, migraciones, RLS y roles de base de datos
  ui/             Componentes y tokens visuales de Commerce
  i18n/           Textos es / en
  shared/, config/
tools/dev-platform/  Simulador local de Veltrix Platform
docker/              Compose de desarrollo e imágenes
```

## Principios técnicos

- **Multi-tenant:** toda tabla de negocio lleva `organization_id`, con RLS forzado en PostgreSQL y claves foráneas compuestas. El rol de la aplicación no puede saltarse RLS.
- **Permisos:** catálogo propio de Commerce, con alcances `ninguno / propios / sucursal / organización` y denegación por defecto. Los permisos de excepción se otorgan solo de forma explícita.
- **Auditoría y eventos:** auditoría de solo inserción y outbox transaccional con consumidores idempotentes.
- **Plataforma:** puertos y adaptadores. Commerce no inventa contratos de Veltrix Platform: lo que todavía no está definido queda detrás de un adaptador nulo o del simulador.
