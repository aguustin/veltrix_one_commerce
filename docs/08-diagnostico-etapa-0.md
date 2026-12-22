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
| ~~P02~~ | **Resuelta: facturación electrónica con ARCA** (web service de comprobantes electrónicos, ex AFIP). Llega en E5 como adaptador detrás de un puerto propio. E5 necesita: CUIT y condición frente al IVA de la organización, certificado digital por organización (o proveedor intermediario), punto de venta habilitado para web service, tipos de comprobante A/B/C según condiciones del emisor y del cliente, obtención de CAE y contingencia si ARCA no responde. E2 ya deja la alícuota de IVA de cada producto y si cada lista incluye IVA (`D16`). | Usuario | E5 |
| ~~P03~~ | **Resuelta:** gana la lista más específica — cliente › grupo › canal › sucursal › general (cliente y grupo llegan con Clientes) —; entre iguales, mayor prioridad; después la más reciente y por último el id. Si la ganadora no tiene precio para el artículo, se usa la siguiente que aplique. Las promociones se calculan sobre el precio resultante. | Usuario | — |
| ~~P04~~ | **Resuelta:** la equivalencia se versiona (`factor_version` + historial). Las operaciones abiertas conservan la versión con la que se crearon; se informa cuántas usan una versión anterior, sin bloquear. | Usuario | — |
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

Siguen abiertas en ese momento: `P02`–`P08`.

## 14. Decisiones tomadas durante la Etapa 2

| Id | Decisión |
|---|---|
| D14 | **Activación con requisitos.** Un producto nace en borrador y sólo pasa a activo si tiene alícuota de IVA, al menos una variante activa, y cada variante activa tiene una presentación de venta activa y precio en alguna lista activa (con herencia). La API rechaza la activación con los faltantes como errores de campo; la ficha los muestra. |
| D15 | **Modelo producto › variante › presentación.** Todo producto tiene al menos una variante (la "única" de un producto simple) y cada variante una presentación base de equivalencia 1 en la unidad base. Las variantes se generan por combinación de hasta 3 atributos (máx. 300); al convertir un producto simple, su variante toma la primera combinación y conserva SKU, códigos y precios. Los códigos de barras validan el dígito verificador GTIN y son únicos por organización. |
| D16 | **IVA en el catálogo.** Alícuotas de ARCA (0; 2,5; 5; 10,5; 21; 27 %; exento; no gravado) por producto. Cada lista indica si sus precios incluyen IVA (`tax_included`, por defecto sí). El cálculo del impuesto en el comprobante queda para E5. |
| D17 | **Herencia de precios dentro de una lista:** presentación › variante × equivalencia › producto × equivalencia. Quitar un precio vuelve a heredar. Cada cambio queda en `price_change` con origen (manual, ajuste masivo, importación) y motivo. Sin lista cargada, el primer precio crea la "Lista general" en la moneda base. |
| D18 | **Promociones.** Tipos: porcentaje, importe por unidad, precio promocional, cantidad (mín + paga / mín + %) y combo. Los combos se aplican primero, en orden de prioridad y de forma golosa; las unidades que consumen no reciben otra promoción y el descuento se reparte en proporción. Después, en cada línea, se queda la mejor no acumulable o la suma secuencial de las acumulables, la que descuente más (empate: la no acumulable). Canales y sucursales vacíos = todas. |
| D19 | **Importación sólo CSV** (separador `;`, `,` o tabulación; UTF-8 o Windows-1252), hasta 900 KB (límite de cuerpo de la API: 1 MB) y 5000 filas, con vista previa y errores por fila. Modos: sólo altas o altas y actualización por SKU. Variantes por columnas `Atributo: X` agrupadas por columna Grupo o por nombre; un grupo con alguna fila inválida no se importa. Los productos importados quedan en borrador. Exportación CSV con `;` y BOM (abre en Excel en español), con protección contra inyección de fórmulas. Sin XLSX ni imágenes de producto en E2. |
| D20 | Vigencias de listas y promociones son días de la zona de la organización (ambos incluidos) guardados como instantes `[desde, hasta)`. |

## 15. Estado de la Etapa 2

Implementada (2026-12-22): clasificación (categorías en árbol de hasta 5 niveles, marcas, atributos y valores), productos con variantes, presentaciones versionadas y códigos, listas de precios con alcance, vigencia, prioridad y ajuste masivo, promociones, simulador de precios (la resolución que usarán ventas y POS), importación y exportación, historial por producto y auditoría. Endpoints de búsqueda de vendibles y lectura por código listos para POS.

Verificación: tipos, lint y pruebas unitarias en verde en todo el monorepo (motor de precios y promociones con 15 casos); aislamiento multi-tenant verificado con las 18 tablas nuevas; flujos recorridos contra el entorno local por API y en el navegador (alta rápida, códigos duplicados, variantes, equivalencia versionada, listas por canal, 2×1, ajuste masivo, importación con errores por fila, exportación).

Siguen abiertas: `P05`–`P08`.

## 16. Decisiones tomadas durante la Etapa 3

| Id | Decisión |
|---|---|
| D21 | **Unidad de stock.** El stock se guarda en la unidad base de la variante, con 4 decimales. Cada movimiento conserva la presentación, su equivalencia y la versión de la equivalencia que se usó. Productos que no controlan stock no admiten movimientos (`not_stocked`). |
| D22 | **Libro y saldos.** Los movimientos son inmutables: una operación confirmada no se edita, se revierte con otra operación de tipo `reversal`. Las transferencias no se revierten: se cierran. Los saldos (`stock_balance`) se derivan del libro por depósito, ubicación, variante, lote y estado (vendible, dañado, cuarentena, en revisión). **Revisa `D06`:** en lugar de `FOR UPDATE`, se usan bloqueos *advisory* de transacción por clave (depósito, variante), tomados en orden, porque protegen también saldos que aún no existen. Las pruebas de concurrencia confirman que el saldo nunca queda negativo y coincide con el libro. |
| D23 | **Disponible = vendible − reservas activas.** Las salidas, transferencias, reclasificaciones y reversiones no pueden consumir lo reservado (`insufficient_available`). Un ajuste sí puede bajar por debajo de lo reservado. El stock negativo sólo es posible con el permiso de excepción `inventory.negative_stock` y la marca explícita `allowNegative`. |
| D24 | **Asignación FEFO.** En una salida sin lote indicado se toma primero lo que vence antes, luego los lotes sin vencimiento y por último lo que no tiene lote. A igual criterio, se prefiere lo que no tiene ubicación, en un orden fijo. Las series indicadas definen su lote. |
| D25 | **Aprobación de ajustes.** Un ajuste o recuento queda pendiente cuando quien lo carga no puede aprobar en esa sucursal y alguna línea supera `adjustmentApprovalUnits` (configuración de inventario, por defecto 0: todo ajuste de alguien sin aprobación queda pendiente). La asignación de lotes de una operación pendiente se calcula al crearla y el saldo se valida al aprobarla. Rechazar el ajuste de un recuento reabre el recuento. |
| D26 | **Reservas** con vencimiento (por defecto 72 h, configurable). Un trabajo cada 60 s las vence. En E3 sólo se crean y se liberan a mano; ventas (E6) las consumirá. |
| D27 | **Transferencias.** El ciclo es borrador › despachada › recibida parcial o total › cerrada. El despacho divide cada línea por lote asignado y deja las series en tránsito. La recepción puede ser parcial y elegir estado y ubicación por parte. Al cerrar, lo no recibido queda como faltante y las series en tránsito pasan a "fuera". |
| D28 | **Recuentos.** Abarcan variantes elegidas, una categoría o el depósito entero, y pueden ser a ciegas. La diferencia se calcula al enviar, contra el saldo de ese momento, que se guarda. Una diferencia en un artículo con series exige un ajuste manual con las series (`serials_required`). |
| D29 | **Seguimiento bloqueado.** La unidad base y las marcas de stock, lotes, vencimientos y series no se pueden cambiar en un producto que tenga movimientos o reservas (`stock_exists`). Los vencimientos requieren lotes. Las reglas de reposición (mínimo, máximo, punto de pedido) son por depósito y variante; `inventory.low_stock` se emite una vez cada vez que el saldo cruza el mínimo. |
| D30 | **Numeración y reintentos.** Las operaciones se numeran OP-, las transferencias TR- y los recuentos RC-, correlativos por organización (`document_sequence`). Crear una operación acepta `idempotencyKey`: un reintento con la misma clave devuelve la misma operación. Los alcances `own` de inventario se evalúan como `branch` porque el stock pertenece al depósito, no a una persona. |

## 17. Estado de la Etapa 3

Implementada (2026-12-22). Cubre lo que lista [06 §5](06-plan-implementacion.md):
- existencias por depósito, ubicación, lote y estado, con filtros y detalle;
- operaciones de ingreso, salida, ajuste, reclasificación y devolución, con aprobación y reversión;
- libro de movimientos;
- reservas con vencimiento;
- transferencias con recepción parcial y faltantes;
- recuentos a ciegas o abiertos;
- reglas de reposición con sugerencias, desde las que se puede crear una transferencia;
- lotes, vencimientos y series opcionales por producto;
- configuración de inventario.

El catálogo ya informa operaciones abiertas sobre versiones anteriores de una equivalencia.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo (asignación FEFO y cálculo de reposición: 7 casos, uno con propiedades aleatorias);
- integración con PostgreSQL real: aislamiento multi-tenant de las tablas nuevas y 3 pruebas de concurrencia de stock (20 salidas simultáneas sobre stock 10; ingresos y salidas mezclados; libro inmutable);
- flujos recorridos por API con un usuario administrador y con uno de depósito sin aprobación;
- las 8 pantallas revisadas en el navegador.

**Pendiente de `D07`:** las capas de costo se registran cuando los ingresos tengan costo, es decir, con las recepciones de compras (E4). En E3 los movimientos no llevan costo. *(Resuelto en E4: `D34`.)*

Siguen abiertas: `P05`–`P08`.

## 18. Decisiones tomadas durante la Etapa 4

| Id | Decisión |
|---|---|
| D31 | **Permisos y alcance de compras.** `purchasing.view` (alcance `own` = documentos que creó, `branch` = propios o de sus sucursales, `org` = todos), `purchasing.manage` (órdenes, compras directas, comprobantes, devoluciones), `purchasing.receive` (recibir órdenes aprobadas en la sucursal del depósito), `purchasing.approve` y `suppliers.manage`. Los proveedores son de la organización: cualquiera con `purchasing.view` los ve. El saldo del proveedor sólo se muestra con `finance.view`. Compras expone sus propios depósitos (`/purchasing/warehouses`) para no exigir permisos de inventario a quien sólo compra. |
| D32 | **Aprobación de órdenes.** `approvalThreshold` en la configuración de compras (null = nunca, 0 = siempre). Al enviar, la orden queda pendiente si quien la envía no puede aprobar en la sucursal y el total con IVA, convertido a moneda base, supera el umbral; en moneda extranjera sin tasa se pide aprobación. Rechazar devuelve la orden a borrador con el motivo. Ciclo: borrador › pendiente › aprobada › recibida parcial o total › cerrada (con faltante y motivo); anular sólo sin recepciones. Las órdenes no mueven stock. |
| D33 | **Recepción y estados.** Cada línea recibida indica su estado: aceptada (ingresa vendible), en revisión (cuarentena), dañada (dañado) o rechazada (no ingresa, sin importe, y la orden la sigue esperando). No se puede recibir más de lo pendiente (`exceeds_ordered`). La recepción de una orden usa el precio, el descuento y la equivalencia de la orden. La compra directa (sin orden) exige `purchasing.manage` y puede registrar la factura en el mismo paso. Lo recibido entra por el motor de stock con tipo `receipt` y origen `purchase_receipt`. |
| D34 | **Costo de adquisición** (cierra lo pendiente de `D07`). Costo unitario = (neto de la línea + gastos asignados) / cantidad en unidad base, sin IVA, con 6 decimales. Los gastos de la compra (flete, seguro) se reparten entre las líneas que ingresan en proporción a su neto; el redondeo va a la línea mayor, así la suma es exacta. Cada movimiento de ingreso deja una capa de costo (`stock_cost_layer`, inmutable) con costo en moneda del documento y en moneda base. Las capas no se consumen hasta resolver `P05`; los costos que no son IVA de la factura (percepciones) no forman parte del costo. |
| D35 | **Moneda y tasa.** Cada documento tiene su moneda y, si no es la base, una tasa manual a la moneda base (obligatoria en recepciones, porque valoriza el costo; opcional en órdenes y comprobantes, y la recepción de una orden toma la de la orden si no se indica). Es una solución provisoria mientras `P07` siga abierta. |
| D36 | **Revertir vs. devolver.** Una recepción sólo se revierte entera y si no tiene comprobantes ni devoluciones; la reversión saca todo con una operación de reversión, deja capas de costo negativas y la orden vuelve a esperar lo recibido. Las correcciones parciales se hacen con devoluciones. Las operaciones de stock originadas en compras no se revierten desde Inventario (`managed_by_source`). |
| D37 | **Devoluciones al proveedor.** Salen con el tipo de operación nuevo `return_out` desde el estado elegido. Desde una línea recibida toman su costo neto y su lote; las sueltas usan el costo indicado o el último del proveedor. Resolución: reintegro, reposición (la orden vuelve a esperar la cantidad; no se admite con la orden cerrada) o crédito. Una nota de crédito que refiere la devolución la resuelve; anularla la reabre. |
| D38 | **Comprobantes del proveedor y conciliación.** Factura, nota de débito y nota de crédito, con letra (A, B, C, M, E, X) y número del proveedor, únicos por proveedor mientras no estén anulados. Las líneas pueden referir lo recibido sin facturar (en la misma moneda), un artículo sin recepción o un concepto libre. La conciliación se calcula al leer: por línea coincide, diferencia de precio, de cantidad o sin recepción; por comprobante, conciliado, con diferencias o sin recepción. Las diferencias no bloquean el registro: se informan. Vencimiento predeterminado: emisión + plazo del proveedor o el de la configuración (30 días). |
| D39 | **Obligación mínima de Finanzas (`P01`).** Finanzas es la única dueña de `finance_obligation`. Compras la crea por contrato (`ObligationsService.createFromSource`) en la misma transacción que el comprobante, una por documento de origen: factura y nota de débito → a pagar; nota de crédito → a favor. Anular el comprobante la cancela, salvo que tenga pagos (`obligation_paid`). Los pagos llegan en etapas posteriores. |
| D40 | **Numeración y relación proveedor-producto.** Órdenes OC-, recepciones RE-, comprobantes CP-, devoluciones DV- y obligaciones OB-. Crear acepta `idempotencyKey`. Cada recepción actualiza el último costo del proveedor por presentación y crea la relación si no existía. Un solo proveedor preferido por variante. La búsqueda de artículos para compra (`purpose=purchase`) sólo muestra presentaciones comprables de productos que controlan stock. |

## 19. Estado de la Etapa 4

Implementada (2026-12-22). Cubre lo que lista [06 §6](06-plan-implementacion.md):
- proveedores con ficha (datos, artículos con condiciones, actividad y saldo);
- relación proveedor-producto con precio pactado, último costo, mínimos y preferido;
- órdenes de compra con aprobación por umbral;
- recepciones parciales con estado por línea (aceptada, en revisión, dañada, rechazada), lotes, vencimientos y series;
- gastos de la compra repartidos en el costo, y capas de costo;
- comprobantes del proveedor con conciliación contra lo recibido;
- devoluciones con reintegro, reposición o nota de crédito;
- compras directas, con la factura en el mismo paso;
- obligaciones en Finanzas, con su pantalla de saldos y vencimientos;
- configuración de compras.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo (importes, totales por alícuota y reparto de gastos: 4 casos, uno con propiedades aleatorias);
- integración con PostgreSQL real: aislamiento multi-tenant de las 14 tablas nuevas;
- flujos recorridos por API: un administrador; un usuario de depósito que recibe pero no compra; un encargado de sucursal cuya orden supera el umbral y la aprueba otro. Cubren recepción parcial con flete, reversión, comprobante con diferencias, devoluciones y notas de crédito, anulación y saldos.

Siguen abiertas: `P05`–`P08`.
