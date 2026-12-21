# Documento 08 — Diagnóstico de la Etapa 0
**Producto:** Veltrix One · Commerce  
**Fecha:** 2026-12-21  
**Estado:** Entregable de la Etapa 0, pendiente de aprobación

Este documento registra el relevamiento previo a la implementación ([06 §2](06-plan-implementacion.md), [07 §7–8](07-prompt-maestro.md)). No repite la especificación: la referencia sigue siendo 01–06. Las decisiones se identifican como `D##` (tomadas), `P##` (pendientes) y `R##` (riesgos) para poder citarlas desde otros documentos.

---

## 1. Estado actual del proyecto

| Aspecto | Hallazgo |
|---|---|
| Repositorio | `c:\Veltrix One Commerce` contiene solo `docs/` (documentos 01–07). **No hay código, dependencias, migraciones, componentes ni configuración.** |
| Control de versiones | No hay repositorio propio. Git sube hasta `C:/` y lo rechaza por *dubious ownership* (igual que en el CRM). Se resuelve con `git init` dentro de la carpeta. |
| Funcionalidades existentes | Ninguna. El proyecto es *greenfield*. |
| Documentación | 01–07 consolidados. Se renombraron dos archivos para que coincidan con los nombres que cita 07 §2: `01-documento-maestro.md` y `03-integracion-veltrix.md`. |

## 2. Entorno local

| Herramienta | Estado |
|---|---|
| Node.js | 26.15.0 |
| pnpm | 10.22.0 |
| Git | 2.46.0 |
| Docker | 28.3.2 instalado; **Docker Desktop no estaba en ejecución** al relevar. Hay que iniciarlo antes de la Etapa 1. |
| PostgreSQL nativo | Servicio de Windows escuchando en **5432** (instalaciones 17 y 18). El contenedor de Commerce no puede usar ese puerto. |
| Puertos del CRM | El entorno del CRM usa 55432 (PostgreSQL), 6379 (Redis), 8333 (S3). Commerce debe usar puertos propios para poder correr los dos productos a la vez. |

## 3. Veltrix Platform

**No existe implementación ni documentación real de Veltrix Platform** en la máquina. Lo único verificable está en el CRM:

- `apps/api/src/modules/platform/ports.ts`: puertos internos C01–C07 (identidad, organizaciones, directorio de usuarios, habilitaciones, roles globales, eventos de seguridad) y DP15/DP18 (identidad global y políticas de compartición, con adaptador `Null`).
- `tools/dev-platform`: **plataforma simulada** de desarrollo (emisor OIDC + API con *API key*). Sus rutas son *conceptuales*, no un contrato.
- `docs/integracion-plataforma.md`: declara explícitamente que los contratos no existen todavía.

Conclusión: Commerce se desarrolla contra **puertos propios con adaptadores intercambiables**, como exige [03 §15](03-integracion-veltrix.md). Ningún endpoint, claim o evento de plataforma se da por resuelto.

## 4. Arquitectura de referencia detectada (CRM)

El CRM implementa el mismo stack que [05](05-arquitectura-tecnica.md) y lleva cuatro etapas aprobadas. Es la base técnica probada más cercana:

| Capa | CRM |
|---|---|
| Monorepo | pnpm 10 + Turborepo 2, TypeScript 5.9 estricto |
| API | NestJS 11 sobre Fastify, monolito modular con límites verificados por dependency-cruiser |
| Datos | PostgreSQL 16 + Prisma 6 en `packages/db`; `organization_id` en cada tabla, **RLS forzado**, claves foráneas compuestas por organización |
| Eventos | Outbox transaccional (`DomainEvent`) + consumidores idempotentes (`ConsumerReceipt`); BullMQ/Redis |
| Contratos | Zod en `packages/contracts`, OpenAPI en `/api/v1/openapi.json` |
| Web | Next 15.5 (App Router) como BFF, React 19, Tailwind 4, next-intl, TanStack Query/Table |
| UI | `packages/ui` con tokens CSS que anulan la paleta de Tailwind (solo valores del sistema) |

## 5. Componentes reutilizables

Commerce **copia y adapta** patrones del CRM; no depende de su código ni de sus paquetes (ver `D01`).

| Se reutiliza (adaptado) | Se ajusta | Se desarrolla de cero |
|---|---|---|
| Configuración del monorepo, tsconfig, lint, formato y límites de módulos | `packages/ui`: se conserva la mecánica de componentes y accesibilidad, con **tokens e identidad propios de Commerce** ([04](04-ux-ui.md), [07 §3](07-prompt-maestro.md)) | Todo el dominio: catálogo, inventario, compras, ventas/POS, clientes, caja, pagos, finanzas, reportes |
| Puertos de plataforma y adaptadores OIDC/dev/null | Permisos: catálogo propio de Commerce con **alcance por sucursal** (el CRM no lo tiene) | Sucursales, depósitos y ubicaciones |
| Tenancy con RLS forzado y FK compuestas | Outbox transaccional en PostgreSQL con despacho por BullMQ sobre Redis (`D04`) | Experiencia POS independiente |
| Errores centralizados, contratos Zod + OpenAPI, correlación | Auditoría: agregar sucursal y autorizaciones excepcionales | Motor de movimientos inmutables (stock, caja, cuenta corriente, finanzas) |
| Simulador `dev-platform` | Puertos: `productAccess`/`crmAccess` pasan a ser del producto Commerce | Adaptadores de proveedores de pago |

## 6. Diferencias respecto de la arquitectura propuesta (05)

| 05 propone | Ajuste | Motivo |
|---|---|---|
| `packages/ui`, `contracts`, `config` | Se agrega `packages/db` (Prisma, migraciones, semillas) y `tools/dev-platform` | Migraciones y semillas fuera de la API; simulador para desarrollar sin plataforma real |
| RLS opcional | Se adopta RLS forzado como defensa adicional | Ya probado en el CRM; el costo es bajo y protege también procesos asíncronos y exportaciones (05 §7) |
| Redis + BullMQ cuando se justifique | No se instala en la Etapa 1 | Outbox en PostgreSQL alcanza hasta que aparezcan importaciones o reportes pesados |

Ninguna diferencia contradice 05; son decisiones dentro de su margen.

## 7. Decisiones tomadas en la Etapa 0

Ordinarias según [07 §5](07-prompt-maestro.md); se registran para trazabilidad.

| ID | Decisión |
|---|---|
| D01 | Commerce es un repositorio independiente. Copia patrones del CRM, sin dependencias de código entre repositorios. Si más adelante conviene compartir contratos de plataforma, se extraen a un paquete común. |
| D02 | Mismas versiones base que el CRM (pnpm 10, Turbo 2, TS 5.9, Next 15.5, React 19, Nest 11 + Fastify, Prisma 6, PostgreSQL 16, Tailwind 4). Se revisan al instalar. |
| D03 | Puertos de desarrollo: PostgreSQL **55433**, API y web en puertos distintos a los del CRM. Se documentan en el README de la Etapa 1. |
| D04 | Outbox transaccional en PostgreSQL; consumidores idempotentes (`consumer_receipt`). **Revisada en E1:** se mantiene Redis 7 + BullMQ desde el inicio porque el código reutilizado del CRM lo usa para sesiones web, despacho del outbox, planificador de trabajos y monitor de denegaciones de seguridad; reemplazarlo costaría más que operarlo, lo que cuenta como justificación concreta (05). |
| D05 | Simulador de plataforma propio en `tools/dev-platform`, derivado del del CRM, con identificación de producto `commerce`. |
| D06 | Concurrencia de stock y caja: saldos materializados por clave (organización, depósito, unidad comercializable) actualizados dentro de la misma transacción que el movimiento, con bloqueo de fila (`SELECT … FOR UPDATE` vía SQL explícito). Es zona de alto riesgo: lleva pruebas puntuales de concurrencia (05 §15). |
| D07 | Valoración de inventario: cada ingreso guarda su costo unitario y moneda (capas de costo). Permite costo promedio o FIFO sin migrar datos; el método se elige al resolver `P05`. |
| D08 | Paleta: uso accesible sin cambiar la identidad. Botón principal `#00C978` con texto `#17231D`; texto y enlaces verdes en tema claro con `#087F58`; ámbar solo como fondo o ícono con texto; azul para texto pequeño oscurecido hasta 4,5:1; variantes propias más claras en tema oscuro. |

## 8. Riesgos e inconsistencias

| ID | Riesgo | Dónde | Tratamiento |
|---|---|---|---|
| R01 | **Orden de etapas.** El POS (E5) necesita turno de caja y registro de cobros, que están en E6. Compras (E4) y gastos en efectivo (E6) generan obligaciones y gastos que son de Finanzas (E7). Construirlos antes de su dueño rompe la matriz de propiedad (02 §13). | 06 §6–9 | Propuesta en `P01`. |
| R02 | **Facturación fiscal fuera del MVP.** En Argentina la emisión de comprobantes electrónicos es obligatoria para la mayoría de los comercios. Sin una solución, el MVP puede no ser comercializable en ese mercado. | 01 §5, 02 §5, 05 §11 | Decisión de producto en `P02`. |
| R03 | **Catálogo del CRM.** 03 §9 dice que el CRM *consulta* catálogo y precios de Commerce, pero el plan del CRM (su E6) define un catálogo propio con precios por lista. Hay superposición entre productos. | 03 §9; CRM `producto.md §6.8` | No bloquea Commerce. Hay que alinearlo antes de la E6 del CRM (`P06`). |
| R04 | **Campos del cliente compartidos con el CRM** (datos fiscales, direcciones, condiciones de pago). La regla "un dueño por campo" existe, pero no hay asignación concreta. | 02 §6; CRM `analisis-crm-para-commerce.md §10` | Bloquea solo la vinculación (E9). |
| R05 | **Monedas y tasas.** Commerce es multimoneda; el CRM mantiene tasas manuales propias. Puede haber dos conversiones del mismo hecho. | 02 §6–7, 05 §6 | Commerce guarda la moneda original de cada operación; la fuente de tasas se define en `P07`. |
| R06 | **Stock en tránsito y diferencias de transferencia.** No se define a qué depósito pertenece el stock en viaje ni dónde se imputa la diferencia. | 02 §3 | Se resuelve al diseñar E3: el tránsito pertenece al origen hasta la recepción y la diferencia queda como movimiento a resolver. Se documenta en 02 como aclaración. |
| R07 | **Operaciones que cruzan módulos** (cobro de cuenta corriente en efectivo, reembolso en efectivo, gasto en efectivo). | 02 §6–9 | Un módulo iniciador por caso de uso y una única transacción de base de datos dentro del monolito. Se define en cada etapa. |
| R08 | **Contratos de plataforma inexistentes.** | 03 §15 | Adaptadores dev/null; ver §9. |

## 9. Dependencias externas pendientes

| Dependencia | Bloquea | Mientras tanto |
|---|---|---|
| Contratos reales de Veltrix Platform (identidad, organizaciones, membresías, habilitaciones, eventos, archivos, notificaciones) | E9 y el pase a producción | Puertos propios + simulador de desarrollo |
| Proveedores de pago y sus capacidades | Integraciones de E6 | Medios manuales, conciliación manual e importada |
| Requisitos fiscales y proveedor de facturación | `P02` | Ventas sin comprobante fiscal |
| Proveedor cloud y costos | E10 | Docker local |

## 10. Decisiones pendientes

| ID | Decisión | Quién | Bloquea |
|---|---|---|---|
| ~~P01~~ | **Resuelta: aprobada.** Aplicada en [06](06-plan-implementacion.md). Ajustar el orden de etapas:** adelantar a E4 la obligación mínima de Finanzas; a E5 el turno de caja, el cobro en efectivo y la transacción de pago (con pago mixto); a E6 el gasto mínimo de Finanzas. Liquidaciones, conciliación, contracargos y el resto de Finanzas quedan donde están. Es un cambio de orden, no de alcance. | Usuario | E4 |
| **P02** | **Alcance fiscal del MVP:** (a) mantenerlo fuera, (b) integrar un proveedor de facturación electrónica como adaptador, o (c) dejar solo un punto de extensión y decidirlo antes del lanzamiento. | Usuario | E5 (modelo de comprobante) |
| P03 | Prioridad entre listas de precios coincidentes (02 §14.1). | Usuario | E2 |
| P04 | Cambio de equivalencias con reservas u operaciones en curso (02 §14.2). Propuesta: la equivalencia se versiona y las operaciones abiertas conservan la vigente al crearse. | Usuario | E2–E3 |
| P05 | Método de valoración de inventario (02 §14.5). | Usuario | Reportes de valorización (E8) |
| P06 | Dueño del catálogo para cotizar: CRM propio o lectura del de Commerce (`R03`). | Usuario / equipo CRM | E6 del CRM y E9 de Commerce |
| P07 | Fuente de tasas de cambio compartida o por producto (`R05`). | Usuario | Reportes multimoneda |
| P08 | Plazo de retención de la auditoría. Hoy no hay purga automática (el CRM purgaba a los 2 años; se quitó). Propuesta: conservar sin límite hasta definir política, con purga por organización como trabajo programado. | Usuario | Antes del lanzamiento (E10) |

## 11. Propuesta para la Etapa 1 — Fundaciones

Orden de trabajo, siguiendo [06 §3](06-plan-implementacion.md):

1. **Repositorio:** `git init`, monorepo `apps/web`, `apps/api`, `packages/{ui,contracts,config,db}`, `tools/dev-platform`, `docker/`. README con puertos y comandos.
2. **Entorno:** Docker Compose con PostgreSQL 16 (55433) y almacenamiento S3 de desarrollo. Variables y secretos en `.env` no versionado con ejemplo documentado.
3. **API base:** NestJS + Fastify, `/api/v1`, OpenAPI, validación con contratos Zod, errores centralizados, identificador de correlación, *rate limiting* en rutas sensibles.
4. **Plataforma:** puertos (identidad, organizaciones, directorio, habilitaciones), adaptador OIDC, adaptador del simulador y adaptador nulo.
5. **Tenancy:** contexto organizacional desde el token, RLS forzado, FK compuestas, espejo mínimo de organización y miembro.
6. **Permisos:** catálogo de permisos de Commerce por módulo y acción, roles funcionales con plantillas, alcance por sucursal, denegación por defecto.
7. **Auditoría básica** y **outbox** (`D04`).
8. **Sucursales, depósitos y ubicaciones** (configuración inicial).
9. **Web:** shell administrativo con navegación de [04 §4](04-ux-ui.md), selector de organización y sucursal, temas claro/oscuro/automático por usuario, tokens Commerce (`D08`) y componentes base con sus estados de interfaz. Espacio separado reservado para el POS.

**Pruebas en la Etapa 1:** solo aislamiento multi-tenant y autorización por sucursal (riesgo muy alto, 05 §15). El resto se verifica levantando el entorno y recorriendo los flujos.

**Para empezar se necesita:** aprobación de este diagnóstico y Docker Desktop iniciado. `P01` y `P02` no bloquean la Etapa 1.

## 12. Decisiones tomadas durante la Etapa 1

| Id | Decisión |
|---|---|
| D09 | Alcances de permiso `none / own / branch / org` (reemplazan `team` del CRM). `own`: registros propios. `branch`: registros de las sucursales asignadas o propios. **Crear** operaciones con alcance `own` o `branch` solo se permite en sucursales asignadas; `org`, en cualquiera. |
| D10 | Permisos de excepción (`exception`) nunca forman parte de una plantilla: se otorgan por *override* explícito. `members.manage` y `roles.manage` solo los tiene el rol bloqueado `commerce_admin` o quien se los otorgue. |
| D11 | Al aprovisionar una organización se crea la sucursal inicial "Casa central" (`CENTRAL`) con su depósito predeterminado "Depósito principal" (`CENTRAL-01`). No se puede desactivar la última sucursal activa ni el depósito predeterminado. |
| D12 | Un miembro sin `settings.branches.manage` que asigna sucursales a otro solo puede tocar sucursales que él mismo tiene asignadas (evita escalamiento). |
| D13 | La auditoría registra `branch_id` cuando el evento pertenece a una sucursal; se puede filtrar por sucursal. |

## 13. Estado de la Etapa 1

Implementada (2026-12-21). Cubre todo lo que lista [06 §3](06-plan-implementacion.md): monorepo, Docker, API base, puertos de plataforma con simulador, tenancy con RLS forzado, permisos con alcance por sucursal, auditoría y outbox, sucursales/depósitos/ubicaciones, y la web con la identidad Commerce (`D08`), la navegación de 04 §4, el selector de organización y sucursal, y el espacio separado del POS.

Verificación: tipos, lint y reglas de dependencias limpios en todo el monorepo; pruebas de permisos (unitarias) y de aislamiento multi-tenant (integración, PostgreSQL real) en verde; flujos recorridos contra el entorno local (alta de sucursal y depósitos, códigos duplicados, depósito predeterminado, asignación de sucursales, aislamiento entre organizaciones, onboarding, CSRF del BFF).

Siguen abiertas: `P02` (alcance fiscal, antes de E5), `P03`–`P04` (antes de E2), `P05`–`P08`.
