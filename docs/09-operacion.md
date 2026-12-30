# Documento 09 — Operación de Commerce

Guía para desplegar, monitorear, respaldar y recuperar Veltrix One · Commerce. Las decisiones que la originan están en [08 §30](08-diagnostico-etapa-0.md). Lo que todavía falta para producción está en §9.

## 1. Componentes

| Proceso | Imagen | Qué hace | Salud |
|---|---|---|---|
| **web** | `docker/web.Dockerfile` | Interfaz y BFF (Next.js). Guarda las sesiones en Redis. | `GET /healthz` (Redis) |
| **api** | `docker/api.Dockerfile` | API HTTP (`/api/v1`). | `GET /health/live` (proceso) y `GET /health/ready` (PostgreSQL y Redis) |
| **worker** | la misma imagen que api, comando `node dist/main.worker.js` | Colas, outbox, tareas programadas. Sin HTTP. | Latido en Redis, que se ve en `/metrics` (§6) |
| **migrate** | `docker/api.Dockerfile --target migrate` | Aplica las migraciones pendientes y termina. | Código de salida |

Servicios externos, administrados en staging y producción (05 §12):
- PostgreSQL 16 con backup continuo y recuperación a un punto en el tiempo (PITR);
- Redis 7 persistente (AOF) con `maxmemory-policy noeviction`;
- almacenamiento S3 privado con versionado;
- SMTP;
- ClamAV (`clamd`);
- opcional: un colector OpenTelemetry y un Prometheus.

Se puede correr más de una api y más de un worker:
- las colas reparten el trabajo;
- el outbox se reclama con `FOR UPDATE SKIP LOCKED`;
- las tareas programadas se registran una sola vez en Redis.

La web no guarda estado en el proceso.

## 2. Configuración

Todas las variables y su formato están en [`docker/commerce.env.example`](../docker/commerce.env.example). La API las valida al iniciar y **no arranca** si encuentra un valor de desarrollo. Con `NODE_ENV=production` exige:
- `DEPLOY_ENV`, con el valor `staging` o `production`;
- claves de cifrado propias (`FISCAL_SECRET_KEY`, `PAYMENTS_SECRET_KEY`, `INTEGRATIONS_SECRET_KEY`), de 32 caracteres o más;
- análisis antivirus (`FILE_SCANNER=clamav`), un SMTP real y credenciales de S3 propias;
- que `WEBHOOK_ALLOW_PRIVATE_URLS` no esté activa.

Con `DEPLOY_ENV=production` exige además:
- el adaptador real de la plataforma (`PLATFORM_ADAPTER=veltrix`);
- secretos de plataforma propios;
- `METRICS_TOKEN`.

Staging puede usar la plataforma simulada.

Roles de base de datos. Los crea el equipo de operación; en desarrollo los crea `docker/postgres/init/01-roles.sql`.

| Rol | Uso | Requisitos |
|---|---|---|
| dueño del esquema (p. ej. `commerce_owner`) | Migraciones y backups lógicos | Dueño de las tablas. Para `pg_dump` necesita `BYPASSRLS` o ser superusuario: si no, RLS le oculta filas. |
| `commerce_app` | Rol de grupo de la aplicación | `NOBYPASSRLS`, no es dueño de ninguna tabla |
| `commerce_app_user` | Conexión de la api y el worker (`DATABASE_URL`) | Miembro de `commerce_app` |
| `commerce_system` | Dueño de las funciones `SECURITY DEFINER` de sistema | `NOLOGIN`, `NOBYPASSRLS` |

## 3. Despliegue

Ejemplo con contenedores: [`docker/compose.production.example.yml`](../docker/compose.production.example.yml).

Orden de cada versión:
1. **Construir y publicar** `commerce-api`, `commerce-web` y `commerce-migrate` con la misma `VERSION`. `pnpm run ci` hace las verificaciones y construye las imágenes.
2. **Backup previo:** marcar el punto de PITR, o correr `backup.mjs` (§4).
3. **Migrar:** `docker compose ... run --rm migrate`. Si falla, el despliegue se detiene. Prisma registra cada migración en `_prisma_migrations`; una migración a medias queda marcada como fallida y hay que resolverla a mano antes de reintentar.
4. **api y worker:** reemplazo gradual. La api termina los requests en curso con `SIGTERM` (30 s) y el worker termina sus trabajos activos (60 s).
5. **web**.
6. **Verificar:**
   - `/health/ready`;
   - en `/metrics`, que `commerce_worker_heartbeat_age_seconds` esté por debajo de 60 y no haya un aumento de `commerce_http_requests_total{status=~"5.."}`;
   - una venta de prueba en staging.

**Migraciones hacia adelante.** No hay migraciones de reversa. Un cambio incompatible se hace en dos versiones: primero se agrega lo nuevo (expandir), después se quita lo viejo (contraer). Así, volver a la imagen anterior es seguro mientras la migración haya sido aditiva. Si no lo fue, se recupera con PITR (§4).

## 4. Backups y recuperación

**Objetivo propuesto** (a confirmar con el proveedor elegido):
- RPO de 5 minutos, con PITR del servicio administrado;
- RTO de 1 hora;
- retención de PITR de 14 días y backups lógicos mensuales por 12 meses.

| Qué | Cómo | Pérdida aceptable |
|---|---|---|
| PostgreSQL | PITR del proveedor (principal) y `backup.mjs` (copia lógica, portable entre proveedores) | Ninguna fuera del RPO |
| Archivos (S3) | Versionado del bucket y replicación, o copia con `backup.mjs --files` | Ninguna |
| Redis | AOF del servicio | Tolerable (ver abajo) |

**Si se pierde Redis:**
- se cierran las sesiones abiertas y las personas vuelven a iniciar sesión;
- se pierden los trabajos en cola. Los eventos ya despachados se pueden volver a despachar sin duplicar efectos, porque cada consumidor usa un id de trabajo fijo por evento (03 §14):
  ```sql
  -- como dueño del esquema, desde el momento de la pérdida
  UPDATE domain_event SET dispatched_at = NULL, claimed_until = NULL WHERE occurred_at >= '<desde>';
  ```
- las tareas programadas se registran solas al reiniciar el worker. Los webhooks pendientes se reprograman en el mantenimiento de 5 minutos.

**Backup lógico.** Se corre desde `apps/api`, con `DATABASE_MIGRATION_URL` y las variables `S3_*`:
```bash
node scripts/backup.mjs --files --out /backups
```
Genera `database.dump` (formato custom, con dueños y permisos), `files/` y `manifest.json`. El manifiesto tiene la suma SHA-256, la última migración y las filas por tabla. Si no hay `pg_dump` en el equipo, `PG_TOOLS_CONTAINER=<contenedor>` usa el de un contenedor de PostgreSQL 16.

**Restaurar** (siempre en una base nueva; el script se niega a escribir sobre una existente):
```bash
node scripts/restore.mjs /backups/<fecha> --database commerce_restore --integrity [--files]
```
El script:
- verifica la suma de control;
- restaura en una sola transacción;
- compara la última migración y las filas de cada tabla con el manifiesto;
- con `--integrity`, corre la verificación de §5 con el rol de la aplicación.

Para pasar a usarla, se apunta `DATABASE_URL` a la base nueva o se la renombra con el servicio detenido.

**Simulacro mensual.** Restaurar el último backup en una base descartable, revisar la salida y borrarla. El 2026-12-29, en desarrollo, la restauración tardó 4 s. Coincidieron 109 tablas y 4005 filas, las 111 políticas de RLS, las 107 tablas con RLS forzada y los dueños de las funciones de sistema. El rol de aplicación sin organización no vio ninguna fila.

## 5. Verificación de integridad

Recalcula los saldos derivados desde su fuente inmutable, organización por organización y con RLS. Corre todos los días en el worker y a pedido:

```bash
node dist/ops/integrity.js     # en la imagen de la api; código 1 si hay hallazgos críticos
```

| Verificación | Severidad | Qué compara |
|---|---|---|
| `stock_balance_vs_ledger` | crítica | Saldo de stock contra la suma del libro de movimientos |
| `stock_cost_quantity` | crítica | Existencia del costo promedio contra la suma de saldos |
| `sale_lines_total` | crítica | Total de la venta contra la suma de sus renglones |
| `sale_paid_vs_payments` | crítica | Lo cobrado contra los pagos confirmados, reembolsos de devoluciones y crédito de cambios |
| `customer_entry_open_amount` | crítica | Saldo abierto de cada movimiento de cuenta corriente contra sus imputaciones |
| `obligation_paid_amount` | crítica | Lo pagado de cada obligación contra su importe y estado |
| `stock_negative` | advertencia | Saldos negativos (sólo posibles con permiso de excepción) |
| `reservations_not_expired` | advertencia | Reservas vencidas hace más de 1 h que siguen activas |
| `outbox_stuck` | advertencia | Eventos sin publicar desde hace más de 15 minutos |

Los hallazgos críticos llegan al reportador de errores con hasta 5 ids de ejemplo, sin importes ni datos personales. **No se corrigen a mano:** el libro es inmutable y la corrección es una operación de negocio (ajuste, reversión), con su auditoría.

La base de desarrollo tiene un hallazgo conocido: un saldo de stock del 2026-12-22, anterior al motor de stock definitivo. Ningún flujo actual lo reproduce.

## 6. Monitoreo y alertas

**Logs.** JSON en la salida estándar (pino). Cada request lleva:
- `requestId`, que viaja en `x-request-id` del BFF a la API;
- `correlationId` cuando viene de otra app;
- `organizationId` y `memberId`, o `integrationClient`.

Se ocultan `authorization`, `cookie`, `x-csrf-token` y las firmas. Las consultas más lentas que `DATABASE_SLOW_QUERY_MS` (500 ms) se registran sin parámetros, como advertencia `Consulta lenta`. Los errores no esperados pasan por `ErrorReporter`: hoy van al log; Sentry u otro se conecta ahí.

**Métricas.** `GET /metrics` en la api, con `Authorization: Bearer $METRICS_TOKEN`. Sin token configurado responde 404. Ninguna serie lleva ids ni datos de una organización.

| Métrica | Alerta sugerida |
|---|---|
| `commerce_http_requests_total{method,route,status}` | Tasa de 5xx > 2 % en 5 min |
| `commerce_http_request_duration_seconds` (histograma por ruta) | p95 > 1 s en 10 min |
| `commerce_worker_heartbeat_age_seconds` | > 120 (worker caído) |
| `commerce_queue_jobs{queue,state}` | `waiting` de `domain-events` > 500 por 10 min; `failed` en aumento |
| `commerce_outbox_pending`, `commerce_outbox_oldest_pending_seconds` | Antigüedad > 300 |
| `commerce_webhook_deliveries_pending`, `commerce_webhook_deliveries_failed_24h`, `commerce_webhooks_disabled` | Webhooks desactivados > 0 (aviso) |
| `commerce_platform_events_failed` | > 0 |
| `commerce_db_slow_queries_total` | Aumento sostenido |
| `commerce_errors_total` | Cualquier aumento |
| `process_resident_memory_bytes`, `nodejs_eventloop_lag_p99_seconds` | Demora > 0,5 s |

Con `OTEL_EXPORTER_OTLP_ENDPOINT` se envían trazas HTTP. Los health checks no se trazan.

## 7. Seguridad operativa

- **Claves de cifrado.** Hay tres llaveros:
  - `FISCAL_SECRET_KEY`: certificado, clave privada y ticket de acceso de ARCA;
  - `PAYMENTS_SECRET_KEY`: credenciales de los proveedores de pago;
  - `INTEGRATIONS_SECRET_KEY`: secretos de firma de los webhooks.

  Cada valor sellado lleva la huella de su clave (`v2:<huella>:…`; los anteriores a la rotación son `v1`). Se sella siempre con la clave actual. `*_SECRET_KEY_PREVIOUS` agrega una clave anterior, que sólo se usa para leer. Las claves viven en el gestor de secretos y sólo las usan la API y el worker.
- **Rotar una clave sin cortar el servicio.** Ejemplo con `FISCAL_SECRET_KEY`; las otras son iguales y se pueden rotar juntas:
  1. Generar la clave nueva, de 32 caracteres aleatorios o más (por ejemplo, `openssl rand -base64 36`).
  2. **Fase A.** Desplegar la API y el worker con la clave actual sin cambios y la nueva en `FISCAL_SECRET_KEY_PREVIOUS`. Todas las instancias aprenden a leer la nueva y siguen sellando con la vieja. Con una sola instancia se puede saltear.
  3. **Fase B.** Cuando no queda ninguna instancia sin la clave nueva, desplegar con `FISCAL_SECRET_KEY=<nueva>` y `FISCAL_SECRET_KEY_PREVIOUS=<anterior>`. Desde ahí se sella con la nueva.
  4. Correr `pnpm --filter @commerce/api ops:reseal --apply` en un contenedor de la API, con las mismas variables. Vuelve a sellar con la clave nueva todo lo que no lo esté, en todas las organizaciones. Si la aplicación cambió un valor mientras tanto, no lo pisa. No toca `updated_at` y no imprime secretos.
  5. Correr `ops:reseal` sin `--apply`. Tiene que salir con 0, con `pending: false` y sin `unreadable`: abre cada valor, así que confirma que todos son legibles.
  6. **Fase C.** Desplegar sin `FISCAL_SECRET_KEY_PREVIOUS`. Recién ahí se destruye la clave anterior en el gestor de secretos.

  Si algo falla, se vuelve a la fase anterior: mientras la clave anterior siga configurada, todo se puede leer. Un backup tomado antes de la rotación conserva valores sellados con la clave anterior. Para restaurarlo hace falta esa clave, así que se guarda en el gestor de secretos, marcada como retirada, hasta que venza la retención de backups (§4).
- **Si una clave se filtra:** se rota igual. Además, conviene volver a cargar los certificados de ARCA y las credenciales de pago, y rotar los secretos de webhooks desde Integraciones, porque el valor en claro pudo quedar expuesto junto con la clave.
- `METRICS_TOKEN`, `PLATFORM_*` y `OIDC_CLIENT_SECRET` se pueden rotar reiniciando los procesos.
- La web envía `Strict-Transport-Security` en producción, `X-Frame-Options: DENY`, `X-Content-Type-Options` y `Permissions-Policy`.
- **Content Security Policy** (`apps/web/src/lib/csp.ts`). Cada página la recibe del middleware con un nonce nuevo:
  - **Scripts:** sólo los que llevan el nonce, más los que esos scripts cargan (`'strict-dynamic'`). Los manejadores inline (`onerror=…`) y las URL `javascript:` quedan bloqueados, que es la defensa ante un XSS.
  - **Conexiones:** la propia web y el origen de `S3_PUBLIC_ENDPOINT` (o `S3_ENDPOINT`), porque el navegador sube los adjuntos directo con la URL firmada.
  - **Formularios:** la propia web y el origen de `OIDC_ISSUER`, porque el cierre de sesión redirige a la plataforma.
  - **Estilos:** admiten `'unsafe-inline'` por los atributos `style` de React; no ejecutan código.
  - **Imágenes:** admiten cualquier `https:`, porque el origen de los avatares de la plataforma no está definido (C03).
  - **`upgrade-insecure-requests`:** se agrega cuando `WEB_BASE_URL` es HTTPS.
  - **En desarrollo** se suman `'unsafe-eval'` y `ws:`, que usa la recarga en caliente.
  - **Sin HTML:** `/api`, `/auth` y `/healthz` reciben una política que no permite cargar nada.
- **Requisito de la política:** la web lee `S3_PUBLIC_ENDPOINT`, `S3_ENDPOINT`, `OIDC_ISSUER` y `WEB_BASE_URL` del mismo `commerce.env`. Si se cambia el almacenamiento o el emisor, hay que reiniciar la web.
- **Si una pantalla falla con la política:** la consola del navegador muestra «violates the following Content Security Policy directive». Se agrega el origen que falta en `csp.ts`, nunca `'unsafe-inline'` en `script-src`.
- El acceso entre organizaciones lo impide RLS en la base, con políticas forzadas en cada tabla con `organization_id`. Las pruebas de integración lo verifican y las rutas sin regla de acceso se rechazan por defecto.
- La auditoría se conserva sin límite y no hay purga automática (`P08`). Hay que contemplar su crecimiento al dimensionar la base y los backups.

## 8. Alta de una organización

1. La plataforma habilita Commerce para la organización. Commerce la registra al recibir el evento o con el primer ingreso, y crea la estructura inicial: sucursal y depósito.
2. Quien tenga un rol global de dueño (`PLATFORM_OWNER_ROLES`) recibe «Administrador de Commerce». Si no hay un dueño, un administrador global puede recuperar la administración desde la pantalla de acceso. Las dos reglas vienen del CRM: en el código figuran como `D38` y `D37`, ids del CRM (ver [10 §4, C05](10-validacion-contratos.md#c05--roles-globales)).
3. En Inicio, quien administra ve **Primeros pasos**: datos del comercio, sucursales, productos, precios, stock inicial, cajas y primera venta. Medios de cobro, facturación electrónica y equipo son opcionales. Cada paso se marca solo con los datos reales y ninguno bloquea nada (01 §6).
4. Si la organización opera en otras monedas, carga sus cotizaciones en **Finanzas › Cotizaciones** (permiso `finance.rates.manage`). No hay un proveedor automático (`D108`): sin cotizaciones, los reportes convertidos dejan fuera esas monedas y lo avisan, y los documentos usan la tasa que se ingresa en cada uno.

## 9. Pendiente antes de producción

- **Contratos de la plataforma** `C01`–`C10`: validarlos contra Veltrix Platform real e implementar el adaptador `veltrix`, siguiendo el [doc 10](10-validacion-contratos.md), que incluye el verificador `ops:platform-check`. Sin eso, `DEPLOY_ENV=production` no arranca.
- **ARCA:** homologar el adaptador oficial (`D45`) con un certificado real.
- **Proveedor de nube y servicios administrados** (05 §16): con eso se cierran los objetivos de RPO y RTO, las alertas y el gestor de secretos.
- Prueba de carga con volumen real para confirmar los índices (§10).

## 10. Índices y rendimiento

En la Etapa 10 se agregaron 26 índices para claves foráneas consultadas por el código que no tenían uno propio: movimientos, renglones, pagos, imputaciones, lotes y reservas (migración `20270101000000_e10_operations`). Las claves de tablas de configuración chicas quedaron sin índice a propósito.

Para buscar faltantes con datos reales:
- habilitar `pg_stat_statements`;
- revisar las consultas de `commerce_db_slow_queries_total`;
- revisar `pg_stat_user_tables.seq_scan` de las tablas grandes.
