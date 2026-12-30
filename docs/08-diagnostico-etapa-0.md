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
| R05 | **Monedas y tasas.** Commerce es multimoneda; el CRM mantiene tasas manuales propias. Puede haber dos conversiones del mismo hecho. | 02 §6–7, 05 §6 | Commerce guarda la moneda original de cada operación. Las cotizaciones las mantiene Commerce con las mismas reglas que el CRM (`P07`, `D108`). |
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
| ~~P05~~ | **Resuelta: costo promedio ponderado** (ver `D76`). | Usuario | — |
| ~~P06~~ | **Resuelta: opción mixta** (ver `D85`). Si la organización tiene Commerce, Commerce es dueño del catálogo y los precios: el CRM los lee y cotiza con la API de Commerce, y cada propuesta guarda una foto de sus líneas. Una propuesta aceptada puede crear un **borrador** de venta en Commerce, que no reserva ni cobra ni mueve stock y que una persona confirma. No hay sincronización bidireccional: Commerce publica eventos de cambio de productos y precios. El CRM conserva su catálogo propio sólo para organizaciones sin Commerce. | Usuario | E6 del CRM (debe adoptar la API `/integration`) |
| ~~P07~~ | **Resuelta: tabla propia de cotizaciones con las reglas del CRM** (ver `D108`). Sin cotización del día se usa la anterior más reciente; lo cerrado se convierte con la cotización de su fecha (o la tasa del propio documento) y lo abierto con la vigente; una cotización manual nunca la reemplaza una automática. | Usuario | — |
| ~~P08~~ | **Resuelta: la auditoría se conserva sin límite.** No hay purga automática. Si más adelante se define una política, se agrega como trabajo programado por organización, configurable y que por defecto no borre nada. | Usuario | — |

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
| D35 | **Moneda y tasa.** Cada documento tiene su moneda y, si no es la base, una tasa manual a la moneda base (obligatoria en recepciones, porque valoriza el costo; opcional en órdenes y comprobantes, y la recepción de una orden toma la de la orden si no se indica). La tasa del documento manda; desde `D108` la tabla de cotizaciones sólo la propone. |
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

## 20. Decisiones tomadas durante la Etapa 5

| Id | Decisión |
|---|---|
| D41 | **Venta, pedido y carrito son el mismo documento.** Un pedido (PE-) o un carrito suspendido del POS es una venta en borrador; al confirmarse toma número VT- y guarda la foto de precios, promociones, descuentos, IVA y condiciones. El estado comercial (borrador, confirmada, anulada), el de cobro (sin cobrar, parcial, cobrada) y el de entrega (pendiente, parcial, entregada) son independientes. Los pedidos no descuentan stock; si la configuración lo indica, lo reservan. |
| D42 | **Precios en el servidor.** La cotización (`/sales/quote`) resuelve lista, promociones, descuento comercial del cliente, descuentos manuales e IVA con la misma cuenta que la confirmación (`@commerce/shared`). La confirmación recibe el total que vio quien cobra (`expectedTotal`); si los precios cambiaron responde 409 `price_changed` y la interfaz vuelve a cotizar. El descuento del cliente o de su grupo es una condición comercial: no cuenta como descuento manual. Un descuento manual por encima del máximo exige `sales.discount.exceed`; un precio distinto del de lista, `sales.price.override`. Las dos excepciones quedan auditadas. |
| D43 | **Listas por cliente.** El alcance de lista `customer` (sin sucursal ni canal) se asigna a un cliente o a su grupo y tiene prioridad sobre las listas de sucursal y canal. Requirió la migración `20261225000001` para ampliar el CHECK de alcances. |
| D44 | **Saldo pendiente sólo con autorización o entrega posterior.** Una venta inmediata se cobra completa (pagos, cuenta corriente o crédito de un cambio). Con retiro o envío puede quedar saldo, que se cobra después. A cuenta corriente exige crédito habilitado, sin deuda vencida si así se configuró y dentro del límite; si no, la excepción `customers.credit.exception`. El cargo vence según el plazo del cliente. |
| D45 | **Adaptador oficial de ARCA no probado contra ARCA.** El puerto `FiscalAdapter` tiene un adaptador simulado (predeterminado, CAE ficticio) y el oficial (WSAA `loginCms` + WSFEv1 `FECompUltimoAutorizado`, `FECAESolicitar` y `FECompConsultar`) para homologación y producción. La firma CMS (PKCS#7 SignedData, RSA-SHA256) se arma a mano sin dependencias y se verificó con `openssl cms -verify`. Falta probarlo con CUIT, certificado y punto de venta reales. El certificado y la clave se guardan cifrados (AES-256-GCM, `FISCAL_SECRET_KEY`). |
| D46 | **Comprobante y contingencia.** Letra según emisor y receptor: un responsable inscripto emite A a otro inscripto y B a los demás; monotributo y exento emiten C. Sólo se factura en pesos; la factura A exige CUIT y, por encima del tope configurado, al consumidor final hay que identificarlo. Si ARCA no responde, el comprobante queda pendiente y la venta sigue confirmada. La tarea `fiscal-retry-pending` (cola `scheduled`, cada 60 s) reintenta por punto de venta y tipo, en orden, con espera exponencial de hasta 60 minutos. Antes de reintentar consulta si ARCA ya lo autorizó, para no duplicar numeración. Una nota de crédito espera a que su factura esté autorizada. |
| D47 | **Caja mínima (`P01`).** Una caja por sucursal se crea sola (`<sucursal>-1`); `cash.treasury.manage` crea más. Cada caja admite un solo turno abierto. El turno abre con efectivo inicial por moneda y cierra con lo contado por moneda: se calcula esperado contra declarado y la diferencia queda registrada. Los medios que no son efectivo se asocian al turno si se cobran con caja, pero no cambian su saldo. Un reintegro en efectivo exige efectivo suficiente. |
| D48 | **Pagos (`P01`).** Cada medio de un cobro mixto es una transacción. El efectivo admite lo entregado y calcula el vuelto. Las transferencias nacen pendientes y se acreditan cuando alguien con `payments.reconcile` las confirma: recién ahí impactan en la venta o en la cuenta corriente, a través de un registro de manejadores por origen (`onSettlement`). |
| D49 | **Cuenta corriente.** Cargos, cobros, créditos y ajustes con numeración CC-. Cada pago confirmado genera su propio haber y se imputa a los cargos indicados o a los más antiguos; lo que sobra queda a favor del cliente. Los ajustes exigen `customers.credit.exception` y motivo. |
| D50 | **Clientes duplicados y fusión.** Al crear o editar, la interfaz consulta posibles duplicados por documento, email, teléfono o nombre parecido, y sólo avisa. La fusión (`customers.merge`, con motivo) pasa ventas, pagos y devoluciones al destino y traslada los saldos con ajustes en las dos cuentas. El origen queda inactivo, sin código y apuntando al destino. |
| D51 | **Cambios y devoluciones.** Nunca modifican la venta: generan una devolución DE- con ingreso de stock `return_in` (vendible, cuarentena o dañado; respeta lote y series de lo entregado). El importe es proporcional a lo vendido y la última devolución de cada línea toma el resto exacto. Reintegro: dinero (`payments.refund`, hasta lo cobrado), a cuenta corriente, cambio (crédito que se aplica una sola vez a una venta nueva; si sobra, va a la cuenta del cliente) o ninguno. Si la venta tiene factura autorizada se emite una nota de crédito asociada. |
| D52 | **Permisos de configuración.** La configuración de ventas y la de facturación usan `settings.organization.manage`; no se crearon permisos nuevos. |
| D53 | **POS.** Pantalla propia con lector (Enter → `catalog/lookup`), buscador, cotización en vivo, cliente (con alta rápida), descuentos según permisos, suspender y recuperar carritos, cobro mixto, cambio, comprobante y ticket imprimible (72 mm). Atajos: F2 buscar, F4 suspender, F8 cobrar. Si no hay caja abierta en la sucursal sólo se puede cobrar con medios que no son efectivo. La preferencia de emitir comprobante se recuerda por navegador. |

## 21. Estado de la Etapa 5

Implementada (2026-12-23). Cubre lo que lista [06 §7](06-plan-implementacion.md) y lo adelantado de la Etapa 6 por `P01`:
- clientes con ficha, grupos, condiciones comerciales y de crédito, aviso de duplicados y fusión;
- cuenta corriente con cobros, imputación y ajustes autorizados;
- pedidos con reserva, entregas y retiros parciales;
- POS con lector, promociones, descuentos autorizados, suspensión y recuperación;
- pagos mixtos, verificación de transferencias, caja con turnos y cierre;
- cambios y devoluciones;
- historial comercial por cliente;
- facturación electrónica con ARCA (A, B y C, punto de venta, CAE, notas de crédito y contingencia);
- pantallas: `/pos`, `/sales` (ventas, pedidos, devoluciones, comprobantes, configuración), `/customers`, `/cash` y `/payments`.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo. No se agregaron pruebas unitarias nuevas: la firma CMS se verificó con OpenSSL.
- integración con PostgreSQL real: aislamiento multi-tenant que incluye las 19 tablas nuevas.
- flujo completo recorrido por API con un administrador:
  - caja: apertura y cierre;
  - venta inmediata con pago mixto y factura B;
  - cliente con lista propia, venta a cuenta con excepción por límite y cobro por transferencia verificada;
  - pedido con reserva y entregas parciales;
  - devoluciones con reintegro y nota de crédito, y cambio;
  - carrito suspendido;
  - descuento manual;
  - fusión de clientes.
- un usuario sin permisos recibe 403.
- las 11 pantallas nuevas responden sin errores de render en el servidor. La interacción en el navegador no se probó de forma automatizada.

Siguen abiertas: `P05`–`P08`. Dependencia externa: CUIT, certificado y punto de venta de ARCA, para probar el adaptador oficial en homologación (`D45`).

## 22. Decisiones tomadas durante la Etapa 6

| Id | Decisión |
|---|---|
| D54 | **Tipos de caja.** Una caja es de punto de venta (`pos`) o central (`central`). La central recibe los retiros y las entregas de las demás. No se puede desactivar una caja con entregas en tránsito hacia ella. |
| D55 | **Movimientos manuales.** Hay cuatro: ingreso, retiro, gasto y depósito bancario. Los tres de salida exigen efectivo suficiente. Todos llevan motivo; el gasto y el depósito admiten comprobante o boleta. Un gasto pagado con efectivo se registra en Finanzas (GS-) junto con su movimiento, en la misma operación (gasto mínimo de `P01`). Si se anula el gasto con el turno abierto, el efectivo vuelve al turno con un movimiento inverso. El registro de manejadores (`ExpensesService.onCancel`) deja que futuros orígenes, como bancos o proveedores, resuelvan su propia anulación. |
| D56 | **Diferencias y tolerancia.** La tolerancia es una sola por organización y se aplica a cada moneda en valor absoluto (`cash/settings`, `cash.treasury.manage`). Una diferencia de arqueo o de cierre por encima de la tolerancia exige motivo. Se aprueba sola si quien la registra tiene `cash.difference.approve`; si no, queda pendiente en Tesorería. Al aprobar la diferencia de un arqueo con el turno abierto, se registra un ajuste y el esperado pasa a ser lo contado. Si se rechaza, no se ajusta nada y queda registrada para revisar. |
| D57 | **Retiro al cerrar.** El cierre puede retirar parte de lo contado, nunca más. El retiro se entrega a otra caja o sale de la caja. Esos movimientos llevan el origen `cash_close` y no cuentan en el desglose del turno cerrado. Lo que queda (contado menos retirado) es la sugerencia de apertura del turno siguiente, y si al abrir se declara otra cifra se registra como diferencia de apertura. |
| D58 | **Entregas entre cajas (TF-).** Son movimientos internos: no son ingreso ni gasto. Salen del turno de origen al enviarse y entran al turno abierto del destino al recibirse. Sólo se anulan en tránsito y con el turno de origen abierto; el efectivo vuelve al origen. |
| D59 | **Corrección de cierre.** Es excepcional y exige `cash.closure.correct` y un motivo. El cierre original no cambia: cada corrección queda en una tabla de sólo inserción, con lo declarado antes y después. Lo corregido no puede quedar por debajo de lo retirado. |
| D60 | **Proveedores y condiciones.** Un proveedor (procesadora, banco, billetera, pasarela u otro) procesa ciertos medios, nunca efectivo, y puede ser el predeterminado de algunos de ellos. Cada medio admite un solo predeterminado. Cada condición define comisión porcentual más cargo fijo, costo financiero, retención y plazo de acreditación. Pueden acotarse por medio, tarjeta, rango de cuotas, sucursal y vigencia, y al cobrar se elige la vigente más específica (medio 8, tarjeta 4, cuotas 2, sucursal 1). La transacción guarda la comisión, los costos, el neto esperado y la fecha esperada de acreditación. |
| D61 | **Integraciones.** Por ahora sólo existe la integración `manual`, con conciliación manual o por importación del resumen. No se inventaron contratos de proveedores reales. Las credenciales se guardan cifradas con AES-256-GCM (`PAYMENTS_SECRET_KEY`), nunca se devuelven y no entran en la auditoría: sólo queda registrado que cambiaron. |
| D62 | **Reembolsos y contracargos (RV-).** Un reembolso es una transacción negativa por el mismo medio y proveedor, sin comisión y con neto esperado igual a menos el importe. En efectivo sale del turno abierto de la caja elegida. Un contracargo, sólo de medios que no son efectivo, queda abierto hasta que se gana o se pierde. Perdido, revierte el cobro hasta lo que queda. Los dos limitan lo que puede revertirse. El manejador por origen recibe el resultado `reversed`: la venta baja lo cobrado y vuelve a tener saldo, y la cuenta corriente registra un débito por ajuste. |
| D63 | **Liquidaciones (LQ-).** Una liquidación se arma de dos maneras: manual, eligiendo las transacciones confirmadas sin liquidar del proveedor, o importando su resumen en CSV. Al importar, cada fila se busca por referencia o número y, si no aparece, por importe y fecha; queda como coincidente, con neto distinto (más de un centavo) o sin transacción. Si el neto difiere del esperado o hay filas observadas, la diferencia queda pendiente y se resuelve con una nota. Las acreditaciones pueden ser parciales, se guardan sólo por inserción y no pueden superar el neto. Una liquidación se anula sólo si no tiene acreditaciones; al anularla, sus transacciones vuelven a quedar sin liquidar. |

## 23. Estado de la Etapa 6

Implementada (2026-12-23). Cubre lo que lista [06 §8](06-plan-implementacion.md):
- caja central y de punto de venta;
- movimientos de efectivo, con gastos registrados en Finanzas;
- arqueos con tolerancia y aprobación;
- retiro al cerrar y sugerencia de apertura;
- entregas entre cajas, corrección auditada de cierres y tesorería;
- proveedores y condiciones de pago, con costos y neto por transacción;
- reembolsos y contracargos;
- liquidaciones manuales e importadas, con diferencias y acreditaciones;
- pantallas nuevas: `/cash/treasury`, `/cash/transfers`, `/cash/settings`, `/payments/settlements`, `/payments/reversals`, `/payments/providers` y `/finance/expenses`, con navegación por secciones.

Migración `20261226000000_e6_cash_payments`: 13 tablas nuevas con RLS; las líneas de arqueo, las correcciones y las acreditaciones son de sólo inserción.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo. No se agregaron pruebas unitarias nuevas.
- integración con PostgreSQL real: aislamiento multi-tenant en verde.
- flujo completo recorrido por API con un administrador:
  - movimientos y gasto con su anulación;
  - arqueo con ajuste y rechazo sin motivo;
  - entregas recibidas y anuladas;
  - proveedor con credenciales que no se devuelven y condición que calcula comisión, retención y neto;
  - reembolso con tarjeta y en efectivo;
  - contracargo perdido que devuelve saldo a la venta;
  - liquidación manual con dos acreditaciones e importada con diferencias, resuelta y anulada;
  - cierre con retiro a la caja central, sugerencia de apertura, corrección y tesorería.
- un usuario sin permisos recibe 403.
- las pantallas nuevas responden sin errores de render en el servidor. La interacción en el navegador no se probó de forma automatizada.

Siguen abiertas: `P05`–`P08`, y la dependencia de ARCA (`D45`). Las integraciones reales con proveedores de pago (API o archivos con formato propio) necesitan el contrato de cada proveedor.

## 24. Decisiones tomadas durante la Etapa 7

| Id | Decisión |
|---|---|
| D64 | **Cuentas y saldos.** Una cuenta financiera es un banco, una billetera virtual u otra cuenta de fondos, en una sola moneda. Su saldo es siempre la suma de sus movimientos y nunca se edita (02 §9). El saldo inicial se registra como primer movimiento (`opening`). Una cuenta con saldo distinto de cero no se puede desactivar. |
| D65 | **Movimientos inmutables (MF-).** Un movimiento confirmado no se modifica ni se borra: lo impide un disparador en la base (`finance_movement_guard`), que sólo deja cambiar el estado de conciliación. Las correcciones se hacen con una reversión enlazada al original; un movimiento se revierte una sola vez. Desde Finanzas sólo se revierten los movimientos propios: saldo inicial, ingreso, gasto bancario, ajuste y transferencias. Los que nacen en otro módulo (pago, gasto, acreditación, depósito) se revierten anulando la operación de origen. |
| D66 | **Transferencias.** Una transferencia entre cuentas son dos movimientos con el mismo `group_id` (`transfer_out` y `transfer_in`), no ingreso y gasto. Entre monedas distintas, quien la registra indica cuánto entra en la cuenta destino: lo decide quien la registra; desde `D108` se propone el importe según las cotizaciones. Revertir una transferencia revierte sus dos movimientos. |
| D67 | **Pagos, cobros y anticipos (PG-).** Un pago o cobro sale de una cuenta o del efectivo de una caja con turno abierto, y se imputa a una o más obligaciones de la misma contraparte y moneda. Lo que no se imputa queda como anticipo y se imputa después. Las imputaciones son de sólo inserción: anular un pago agrega imputaciones negativas, revierte el movimiento o el efectivo y deja las obligaciones pendientes otra vez. La compensación aplica saldos a favor de un proveedor (notas de crédito) contra deudas por el mismo importe, sin mover dinero. |
| D68 | **Efectivo sin dependencia circular.** Caja depende de Finanzas, así que Finanzas usa el efectivo a través de un puente (`FinanceBridge`) en el que Caja registra su implementación. El pago en efectivo es un movimiento de caja `finance_payment` y figura en el desglose del turno. |
| D69 | **Orígenes que generan movimientos.** Un depósito bancario de Caja con cuenta elegida genera un `cash_deposit` en esa cuenta. Una acreditación de liquidación de Pagos con cuenta genera un `settlement_credit`. El proveedor puede tener una cuenta de acreditación, que se propone al registrar. Si no se elige cuenta, la operación no se registra en Finanzas, igual que antes. |
| D70 | **Gastos por forma de pago.** Los gastos pagados con efectivo siguen naciendo en Caja (02 §9). En Finanzas un gasto se paga desde una cuenta (genera un movimiento `expense`) o queda a pagar (genera una obligación con su vencimiento). La anulación se resuelve según el origen: el efectivo vuelve al turno, el movimiento se revierte, o la obligación se cancela si no tiene pagos. Las categorías son de gasto o de ingreso. |
| D71 | **Obligaciones manuales.** Además de las que nacen en Compras y Gastos, se puede cargar a mano una deuda o un saldo a favor, con un proveedor o con una contraparte libre (alquiler, impuestos, un préstamo). Sólo las manuales se cancelan desde Finanzas; las demás, desde su origen. |
| D72 | **Conciliación (EB-).** Un extracto se importa en CSV con importe con signo o con débito y crédito. Cada línea se concilia sola con un movimiento sin conciliar del mismo importe y a menos de 7 días, primero por referencia y si no por la fecha más cercana. Las demás se vinculan a mano entre candidatos del mismo importe, se registran como movimiento nuevo desde la línea (queda conciliado), o se ignoran. También se puede marcar un movimiento como conciliado sin extracto. El extracto compara su saldo de cierre con el saldo conciliado de la cuenta. |
| D73 | **Flujo de fondos.** Lo disponible son los saldos de las cuentas más el efectivo de las cajas: el esperado de los turnos abiertos o lo que quedó en el último cierre, más lo que está en tránsito. La proyección suma, por semana y con lo vencido en el primer período: cobros con tarjeta y otros medios sin liquidar o sin acreditar según su fecha esperada, saldos a favor, cuenta corriente de clientes y obligaciones a pagar. No duplica: cada importe se toma de su módulo de origen. |
| D74 | **Vencimientos y alertas.** Las alertas se calculan al consultarlas: obligaciones vencidas y por vencer (anticipación configurable, 7 días por defecto), saldos a favor vencidos, liquidaciones atrasadas, cuentas en negativo y líneas de extracto sin conciliar. Un trabajo programado cada hora emite una sola vez los eventos `obligation.due_soon` y `obligation.overdue` por obligación. No envía notificaciones porque todavía no hay un puerto de notificaciones (03 §12), y ninguna automatización paga ni mueve dinero (02 §12). |
| D75 | **Permisos nuevos.** `finance.pay` (pagos, cobros, transferencias y compensaciones), `finance.accounts.manage` (cuentas) y `finance.reconcile` (extractos y conciliación). `finance.manage` sigue cubriendo gastos, obligaciones manuales, ingresos, ajustes y configuración. |

## 25. Estado de la Etapa 7

Implementada (2026-12-28). Cubre lo que lista [06 §9](06-plan-implementacion.md):
- gastos desde una cuenta o a pagar;
- obligaciones manuales con contraparte libre;
- ingresos extraordinarios;
- cuentas bancarias y billeteras con movimientos inmutables y transferencias;
- pagos parciales, anticipos y compensaciones;
- conciliación bancaria por importación de extractos;
- flujo de fondos básico;
- vencimientos y alertas.

Pantallas: `/finance` (resumen), `/finance/obligations`, `/finance/payments`, `/finance/incomes`, `/finance/accounts` y `/finance/reconciliation`, además de cambios en Gastos, en el depósito de Caja y en los proveedores y las acreditaciones de Pagos.

Migración `20261228000000_e7_finance`: 7 tablas nuevas con RLS. Los movimientos están protegidos por un disparador y las imputaciones son de sólo inserción.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo. No se agregaron pruebas unitarias nuevas.
- integración con PostgreSQL real: aislamiento multi-tenant en verde.
- flujo completo recorrido por API con un administrador:
  - cuentas, ingresos, gastos bancarios, transferencias y su reversión;
  - obligaciones manuales;
  - gastos desde una cuenta y a pagar;
  - pago con anticipo, imputación posterior y anulación;
  - compensación;
  - pago en efectivo desde una caja y su anulación;
  - depósito de caja y acreditación de liquidación que generan movimientos;
  - extracto con conciliación automática, vínculo manual, movimiento desde línea y líneas ignoradas;
  - flujo de fondos y alertas;
  - cuenta con saldo que no se puede desactivar.
- un usuario sin permisos recibe 403.
- las 24 pantallas de las etapas 5 a 7 responden sin errores de render en el servidor. Las de Finanzas y Caja se abrieron además en un navegador sin errores de cliente. Los diálogos no se recorrieron de forma automatizada.

Siguen abiertas: `P05`–`P08`, y la dependencia de ARCA (`D45`). `P05` (método de valoración de inventario) bloquea los reportes de valorización de la Etapa 8.

## 26. Decisiones tomadas durante la Etapa 8

| ID | Decisión |
|---|---|
| D76 | **Valoración (`P05`): costo promedio ponderado móvil**, uno por variante para toda la organización y en moneda base. `stock_cost` guarda la existencia total (todos los estados y depósitos, incluido lo que está en tránsito) y el costo promedio. Cada ingreso con costo recalcula el promedio: `(existencia anterior × promedio + cantidad × costo) / existencia nueva`. Un ingreso sin costo no lo cambia, y con existencia total cero o negativa se conserva el último promedio. Las capas de costo (`D34`) siguen siendo la fuente, y se puede pasar a FIFO sin migrar datos. Para evitar bloqueos cruzados, el motor de stock actualiza `stock_cost` dentro de la misma transacción del movimiento, con bloqueo por fila y en orden de variante. |
| D77 | **Valorización de cada salida.** Cada movimiento que cambia la existencia de la organización (ventas, devoluciones, ajustes, conteos, consumos y sus reversiones) deja una fila inmutable en `stock_valuation_entry`: cantidad × costo promedio del momento. Las transferencias y reclasificaciones no cambian el total y no se valorizan. Los ingresos de compra quedan valorizados por su capa. La migración reconstruyó `stock_cost` con los saldos actuales y el promedio de las capas existentes, y valorizó los movimientos históricos con ese promedio. Es una estimación, porque antes no se guardaba el promedio del momento. |
| D78 | **Definición única de cada indicador** (02 §10), documentada en los contratos: <br>• **Venta:** venta confirmada, por fecha local de confirmación y con impuestos (neto = sin impuestos). <br>• **Devolución:** cuenta por la fecha de la devolución. <br>• **Costo de lo vendido:** costo de las entregas de esas mismas ventas. Lo que todavía no se entregó se estima al promedio actual. Sólo se informa en moneda base; lo vendido sin costo conocido se informa aparte y no entra en el margen. <br>• **Compra:** comprobante de proveedor registrado, sin impuestos; las notas de crédito restan. <br>• **Cobro:** transacción de pago confirmada, sin reembolsos. <br>• **Acreditación:** acreditación de liquidaciones (sólo con alcance de toda la organización). <br>• **Gasto:** gasto registrado. <br>• **Otro ingreso:** movimiento de ingreso no revertido. <br>Venta, cobro, acreditación y facturación nunca se mezclan en un mismo indicador. Los importes se muestran en una moneda por vez, elegible entre las que tuvieron operaciones; no se convierten mientras `P07` siga abierta. |
| D79 | **Alcance por área** con `reports.view`. Cada área exige un alcance mínimo: Tablero, Ventas, Productos y Clientes, propio; Inventario, Compras y Caja, sucursal; Finanzas, organización. El alcance propio limita a las ventas de la persona; el de sucursal, a sus sucursales (más las ventas propias). La deuda de clientes y las acreditaciones sólo se ven con alcance de organización. Las pestañas que no corresponden no se muestran, y la API rechaza igual con `forbidden`. Los enlaces a las operaciones de origen (producto, cliente, proveedor) aparecen sólo con el permiso del módulo. |
| D80 | **Períodos y comparación.** Se elige un período rápido (hoy, 7 o 30 días, mes, mes anterior, trimestre, año) o un rango propio, y queda en la URL para compartirlo. Se puede comparar con el período anterior de igual duración o con el mismo período del año anterior. Agrupación automática: hasta 31 días por día, hasta 186 por semana (desde el lunes) y después por mes. La serie de comparación se alinea período a período. Inventario es una foto del estado actual y no usa período. |
| D81 | **Exportaciones generadas en el servidor**, con los mismos datos y alcance que la pantalla y los textos del idioma de la persona. <br>• **CSV:** UTF-8 con BOM, coma como separador, punto decimal y porcentajes × 100. <br>• **XLSX:** una hoja por sección, con formatos numéricos. <br>• **PDF:** A4 apaisado con encabezado del período y pie de página. <br>Requieren `reports.export` y quedan en la auditoría (`report.exported`, categoría `data_exchange`). Dependencias nuevas de la API: `exceljs` y `pdfkit`. |
| D82 | **Tablero personal configurable.** Cada miembro elige qué widgets ver y en qué orden (`user_preference.dashboard_widgets`; vacío = predeterminado). Sólo se ofrecen los que su alcance permite, y las alertas, según el permiso de cada módulo. El cambio queda en la auditoría. |
| D83 | **Gráficos propios en SVG**, sin librería. <br>• Una serie usa el acento; la comparación va en gris punteado. Con varias series se usan los tres primeros colores categóricos validados, con leyenda. <br>• Siempre hay tooltip y vista de tabla. <br>• Los repartos se muestran como barras horizontales con el valor en texto. |
| D84 | **Administración.** <br>• Configuración agrupa: Personal, Comercio (organización, sucursales y depósitos, integraciones), Configuración comercial, Usuarios y permisos, y Control. <br>• **Configuración comercial** enlaza las reglas que viven en cada módulo, que es su dueño: ventas, facturación, listas de precios, promociones, inventario, compras, cajas, medios de pago y finanzas. Cada enlace se muestra según su permiso. <br>• **Integraciones** muestra el estado de la plataforma, ARCA, proveedores de pago, correo, almacenamiento y los productos Veltrix (próximamente) sin exponer secretos: sólo si una credencial está cargada, el entorno y los nombres de servidor. |

## 27. Estado de la Etapa 8

Implementada (2026-12-28). Cubre lo que lista [06 §10](06-plan-implementacion.md):
- **reportes:** tablero, ventas, productos, inventario, compras, clientes, caja y pagos, y finanzas;
- filtros y comparación de períodos;
- exportaciones CSV, XLSX y PDF;
- tablero configurable;
- navegación a las operaciones de origen según permisos;
- **administración:** configuración comercial reunida e integraciones. La configuración general, sucursales, usuarios, permisos y preferencias ya existían desde la Etapa 1.

Pantallas: `/reports` (tablero), `/reports/sales`, `/reports/products`, `/reports/customers`, `/reports/inventory`, `/reports/purchasing`, `/reports/cash`, `/reports/finance` y `/settings/integrations`.

Migraciones:
- `20261230000000_e8_reports`: `stock_cost` y `stock_valuation_entry`, con RLS; las entradas de valorización son de sólo inserción. Incluye el cálculo inicial de `D77`.
- `20261230000001_e8_dashboard`: agrega `dashboard_widgets` a `user_preference`.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo (shared 26, web 3, api 113). No se agregaron pruebas unitarias nuevas.
- integración con PostgreSQL real en verde, incluidas las pruebas de concurrencia del motor de stock, que ahora también actualiza el costo promedio.
- **`P05` recorrido de punta a punta por API**, por ser un cambio de riesgo en el núcleo:
  - recepciones de 10 u a 100 y de 10 u a 200: el promedio pasa a 150;
  - venta entregada de 4 u: queda valorizada en −600 (4 × 150);
  - nueva recepción de 4 u a 300: el promedio pasa a 180;
  - el reporte de productos conserva el costo de esa venta (600, margen 3400), y el inventario vale 20 × 180 = 3600.
- los 8 reportes responden; las exportaciones CSV, XLSX y PDF son válidas y están traducidas; la comparación con el año anterior y las semanas desde el lunes son correctas; un rango inválido devuelve 400; el tablero guarda y restablece los widgets.
- las pantallas de Reportes e Integraciones responden en el servidor y se abrieron en un navegador sin errores de cliente.

Siguen abiertas: `P06`–`P08`, y la dependencia de ARCA (`D45`). Mientras `P07` siga abierta, los reportes no convierten monedas: muestran una por vez.

## 28. Decisiones tomadas durante la Etapa 9

| ID | Decisión |
|---|---|
| D85 | **Catálogo para cotizar (`P06`): opción mixta.** La API de integración (`/api/v1/integration/*`) expone a las apps de Veltrix: <br>• productos activos y su detalle (los borradores no se exponen); <br>• una cotización con el mismo motor de precios y promociones del canal `assisted` y el depósito predeterminado, que no reserva nada; <br>• alta y vínculo de clientes por id externo; resumen del cliente (últimos 12 meses); ventas y su detalle; <br>• creación de **borradores de venta**. <br>El CRM guarda su propia foto de las líneas. Commerce publica `product.*` y `price_list.*` como webhooks; no se sincroniza en los dos sentidos. |
| D86 | **Borradores desde otra app** (03 §9, 02 §12). Se crea una sola vez por registro externo: el mismo `idempotencyKey` devuelve el mismo borrador, y otro registro sobre la misma propuesta devuelve 409 `already_linked`. El borrador no reserva stock ni cobra, y no aplica las excepciones de permisos del vendedor porque nadie lo confirma todavía. Queda con `origin` (p. ej. `crm`), un vínculo externo y la auditoría `sale.draft_received`. Se avisa a quienes tienen `sales.create`. La confirmación, el cobro y la entrega siguen el flujo normal y exigen sus permisos. |
| D87 | **Clientes de integración.** Cada app de Veltrix se registra con el `client_id` que le da la plataforma; Commerce no guarda secretos de las apps. <br>• El registro crea un **miembro técnico** (estado `integration`, sin correo real) con el rol elegido y todas las sucursales activas. Se rechazan los roles bloqueados y el de administración. <br>• Lo que puede hacer se limita dos veces: por los alcances (`catalog_read`, `sales_draft_write`, etc.) y por los permisos de su rol. <br>• Las rutas de integración sólo aceptan tokens de servicio, y las de miembros sólo tokens de persona. <br>• Límite de 600 pedidos por minuto por cliente, con encabezados `RateLimit-*`. <br>• Revocar corta el acceso en 30 s como máximo (caché), pausa sus webhooks y da por fallidas sus entregas pendientes. Registrar de nuevo un `client_id` revocado lo reactiva (misma app). <br>• El miembro técnico no aparece en Usuarios y no ocupa un puesto. |
| D88 | **Webhooks salientes.** <br>• Cada webhook pertenece a un cliente de integración. Sólo recibe eventos que sus alcances y su rol permiten ver; se agrega el id externo si existe un vínculo. <br>• Sobre: `specVersion: '1'`, id del evento, tipo, organización de la plataforma, `source: commerce`, `correlationId` y `data`. <br>• Se firma con HMAC-SHA256 en `veltrix-signature: t=…,v1=…` y se envía `x-correlation-id`. El secreto (`whsec_…`) se muestra una sola vez y se puede rotar. <br>• Hasta `WEBHOOK_MAX_ATTEMPTS` (8) intentos con espera creciente de 1 min a 24 h. Tras 15 fallas seguidas se desactiva y se avisa a quienes administran la organización. <br>• Se puede reenviar una entrega, reenviar desde una fecha (máx. 1000 eventos) y probar con `ping`. <br>• Las URL deben ser HTTPS públicas (`safe-http`, mismo criterio que el CRM). `WEBHOOK_ALLOW_PRIVATE_URLS` existe sólo para desarrollo y está prohibida en producción. <br>• No hay control de plan para webhooks porque la plataforma no informa esa capacidad. |
| D89 | **Trazabilidad.** Cada pedido tiene un `correlationId` (el encabezado `x-correlation-id` entrante o uno nuevo). Viaja a la caja de salida, a los consumidores y a los webhooks. La consola de eventos (Configuración › Integraciones › Eventos) muestra: <br>• pendientes de publicar; procesos fallidos de la organización; entregas pendientes, fallidas y webhooks desactivados; eventos de plataforma con error; <br>• los últimos eventos, con búsqueda por correlación. <br>Permite reintentar un proceso o un evento de plataforma. Los reintentos usan el mismo id de trabajo, así que no duplican efectos (03 §14). |
| D90 | **Límites del plan.** Si la plataforma informa límites, se aplican `commerce.seats` (miembros activos con rol) al asignar el primer rol y `commerce.branches` (sucursales activas) al crear o reactivar una sucursal. Cada control usa un bloqueo transaccional y devuelve 409 `plan_limit_reached`. Si no hay límite informado, no se limita. La pestaña Plan y uso muestra el plan, los límites y el consumo. Los nombres de las claves son una propuesta hasta validar el contrato (`C04`). |
| D91 | **Notificaciones y archivos detrás de puertos propios.** La plataforma no publica todavía servicios compartidos para esto. <br>• **Notificaciones:** se guardan en Commerce (campana en el encabezado, marcar como leídas). Correo opcional por persona (`notifyByEmail`). Se deduplican por evento y miembro, y el destinatario se resuelve con los permisos y sucursales de cada uno. Avisos: vencimientos de obligaciones, stock bajo, operaciones de stock por aprobar, diferencias de caja, borradores recibidos, webhooks desactivados y archivos infectados. <br>• **Archivos adjuntos** en facturas de proveedor, gastos, ventas, clientes y productos. La subida y la descarga usan URL firmadas de corta duración (03 §11), con hasta 20 archivos por registro, tipos y tamaño validados, y análisis antivirus (ClamAV si está configurado). Un archivo infectado se borra y se avisa. El permiso es el del registro dueño. <br>Cuando existan los servicios de la plataforma, se reemplaza el adaptador sin cambiar los módulos. |
| D92 | **Ids UUID v7 en rutas:** se validan con `ZodPipe(z.string().uuid())`, porque `ParseUUIDPipe` rechaza v7. |
| D93 | **Projects, Desk y Flow** usan el mismo mecanismo genérico: cliente de integración, alcances, API y webhooks. No se construyó ningún flujo específico, porque no existen contratos de esas apps (03 §15). Su estado en Integraciones pasa a activo cuando tienen un cliente activo. |

**Contratos de plataforma usados y su estado.** Ninguno está validado contra la plataforma real. En desarrollo los simula `tools/dev-platform`. La numeración es la común con el CRM. La versión original de esta tabla usaba otra, y se corrigió en la preparación de la validación (`D105`). El detalle, las preguntas y la aceptación de cada contrato están en [10](10-validacion-contratos.md).

| ID | Contrato | Uso en Commerce | Estado |
|---|---|---|---|
| C01 | OIDC/OAuth 2.0: emisor, `aud`, `sub`, `org_id` | Inicio de sesión del BFF y verificación de tokens en la API | Simulado |
| C02 | Organizaciones: datos, estado y eventos del ciclo de vida | Espejo de la organización, aprovisionamiento y bloqueo por suspensión | Simulado |
| C03 | Directorio de usuarios | Espejo de miembros y reconciliación | Simulado |
| C04 | Habilitaciones: plan, límites (`commerce.seats`, `commerce.branches`), funciones | `D90` | Simulado; nombres de clave a confirmar |
| C05 | Roles globales (`owner`, `admin`) | Administrador inicial y recuperación | Simulado |
| C06 | Sesiones y revocación (Back-Channel Logout) | Cierre de sesiones del BFF | Simulado |
| C07 | Seguridad de acceso y reporte de eventos de seguridad | `SecurityEventGateway` | Sin contrato; sólo se registra |
| C08 | Transporte de eventos de plataforma (firma, reintentos, idempotencia) | `platform_event_receipt` | Simulado |
| C09 | Servicio a servicio entre productos | Clientes de integración (`D87`), webhooks (`D88`) y API para el CRM (`D85`, `D86`); Projects, Desk y Flow genéricos (`D93`) | Simulado; el CRM la adopta en su E6 |
| C10 | Otros servicios compartidos: archivos, correo y notificaciones, marca, identidad global | Puertos propios (`D91`) y adaptadores nulos | Sin contrato |

## 29. Estado de la Etapa 9

Implementada (2026-12-29). Cubre lo que lista [06 §11](06-plan-implementacion.md):
- identidad de servicios y membresías técnicas;
- suscripciones y límites del plan;
- notificaciones y archivos (puertos propios);
- API de integración y webhooks firmados;
- integración con CRM según `P06`; Projects, Desk y Flow por el mecanismo genérico;
- trazabilidad por correlación y consola de recuperación de eventos.

Pantallas:
- `/settings/integrations` con pestañas Estado, Clientes, Webhooks (con entregas y reenvío), Eventos y Plan y uso;
- campana de notificaciones en el encabezado;
- adjuntos en las facturas de proveedor, las ventas y la ficha del cliente;
- `notifyByEmail` en Preferencias;
- marca «Desde CRM» en ventas.

Los adjuntos de gastos y productos están disponibles en la API pero todavía no en pantalla.

Migración `20261231000000_e9_integration`: clientes de integración, vínculos externos, webhooks y entregas, notificaciones, archivos, `origin` en ventas y `notify_by_email`, todo con RLS.

Configuración nueva:
- `INTEGRATIONS_SECRET_KEY`: obligatoria y distinta de la de desarrollo en producción;
- `WEBHOOK_ALLOW_PRIVATE_URLS`: prohibida en producción;
- `WEBHOOK_MAX_ATTEMPTS`;
- colas `webhooks` y `files`.

Verificación:
- tipos, lint y pruebas unitarias en verde en todo el monorepo (shared 26, web 3, api 113) y la integración con PostgreSQL real (12). No se agregaron pruebas unitarias nuevas.
- recorrido completo por API con un receptor de webhooks local:
  - los tokens de servicio y de persona no cruzan rutas (403 en los dos sentidos);
  - el límite de pedidos responde con sus encabezados;
  - el catálogo y la cotización responden;
  - el alta de cliente es idempotente;
  - el borrador idempotente llega sin reserva y con `origin crm`; un segundo registro sobre la misma propuesta devuelve 409; el borrador genera su aviso y la persona lo confirma y cobra;
  - la correlación aparece en la consola de eventos;
  - los webhooks llegan firmados (`ping`, `customer.created` con id externo y correlación, `sale.completed`);
  - una entrega fallida queda reprogramada y se recupera con reenvío y con reenvío desde una fecha;
  - un cliente sin alcance recibe 403, y uno revocado recibe 403 al vencer la caché;
  - el miembro técnico no ocupa puesto; una sucursal por encima del límite devuelve 409;
  - un archivo se sube por URL firmada, se analiza, se descarga igual y se elimina.
- todas las pantallas responden y se abrieron en un navegador sin errores de cliente.

Siguen abiertas: `P07` y `P08`, la dependencia de ARCA (`D45`) y la validación de los contratos `C01`–`C10` contra la plataforma real.

## 30. Decisiones tomadas durante la Etapa 10

| ID | Decisión |
|---|---|
| D94 | **Métricas propias en formato Prometheus**, sin dependencias nuevas. <br>• `GET /metrics` vive fuera de `/api/v1` y exige `Authorization: Bearer METRICS_TOKEN`; sin token responde 404. <br>• Las series se etiquetan por plantilla de ruta, nunca con ids ni datos de una organización. <br>• Cubren requests y duración, consultas lentas, errores, colas, outbox, webhooks, eventos de plataforma y memoria y event loop. <br>• Los conteos entre organizaciones salen de `app_ops_snapshot()` (`SECURITY DEFINER`, dueño `commerce_system`), que sólo cuenta filas. <br>• El worker no tiene HTTP: deja un latido en Redis cada 15 s y `/metrics` informa su antigüedad. |
| D95 | **Entorno de despliegue (`DEPLOY_ENV`: local, staging o production).** Con `NODE_ENV=production` hay que indicar staging o production. Staging puede usar la plataforma simulada. Producción rechaza el adaptador `dev`, los secretos de plataforma `dev-` y la falta de `METRICS_TOKEN`. Consecuencia: **producción no arranca hasta que exista el adaptador real** (`C01`–`C10`). |
| D96 | **Logs.** Se agregan `correlationId` (si difiere del id del request) e `integrationClient`, y se ocultan también `veltrix-signature` y `x-csrf-token`. Las consultas que superan `DATABASE_SLOW_QUERY_MS` (500 ms) se registran sin parámetros, porque pueden contener datos. |
| D97 | **Verificación de integridad** (06 §12). Nueve verificaciones recalculan los saldos derivados desde su fuente: <br>• stock contra el libro; costo promedio contra los saldos; <br>• total de cada venta contra sus renglones; lo cobrado contra pagos, reembolsos y cambios; <br>• cuenta corriente contra sus imputaciones; obligaciones contra lo pagado; <br>• y tres advertencias operativas. <br>Corre todos los días en el worker y por CLI (`dist/ops/integrity.js`, que sale con código 1 si hay hallazgos críticos), dentro de cada organización y con RLS. **Detecta, no corrige:** la corrección es una operación de negocio auditada. Los hallazgos van al reportador de errores; no se avisa al comercio, porque una inconsistencia interna es un tema de operación. |
| D98 | **Backups.** El respaldo principal es el PITR del PostgreSQL administrado. Además hay un backup lógico portable (`scripts/backup.mjs`): volcado en formato custom con dueños y permisos, archivos del bucket y un manifiesto con suma SHA-256, última migración y filas por tabla. <br>• La restauración (`scripts/restore.mjs`) siempre crea una base nueva y se verifica contra el manifiesto; con `--integrity`, también contra la verificación de integridad (`D97`). <br>• Requisitos: que los roles del clúster existan antes de restaurar y que el rol de backup tenga `BYPASSRLS`. <br>• Objetivos propuestos: RPO de 5 min y RTO de 1 h, a confirmar con el proveedor. |
| D99 | **Despliegue.** <br>• Imagen `migrate`: un target del Dockerfile de la api que aplica las migraciones y termina. <br>• Orden: migrate → api y worker → web. <br>• Migraciones sólo hacia adelante: los cambios incompatibles se hacen en dos versiones (expandir y contraer). <br>• Compose de ejemplo sin los servicios administrados y plantilla `docker/commerce.env.example`. <br>• Salud de la web en `/healthz`, que depende de Redis y no de la API, para que una API caída no reinicie la web. <br>Todo se documenta en [09](09-operacion.md). |
| D100 | **Índices.** Se relevaron las claves foráneas sin un índice que empiece por su columna: había 110, contando las compuestas con `organization_id`. Se indexaron las 26 que el código consulta en tablas de volumen: movimientos, renglones, pagos, imputaciones, lotes y reservas. Las de tablas de configuración chicas quedan sin índice. El resto se decide con `pg_stat_statements` y con el registro de consultas lentas cuando haya datos reales. |
| D101 | **Primeros pasos** (01 §6). Lista calculada con los datos reales: <br>• obligatorios: datos del comercio, sucursal con depósito, productos activos, lista de precios con precios, stock inicial, caja y primera venta; <br>• opcionales: medios de cobro, facturación electrónica y equipo. <br>Sólo la ve quien tiene `settings.organization.manage`. Reemplaza en Inicio el aviso de onboarding mientras falte algún paso obligatorio, y no bloquea nada. Una organización que ya opera la ve completa sin pasar por ningún asistente. |
| D102 | **Encabezados de seguridad de la web:** <br>• `Content-Security-Policy` mínima (`base-uri`, `object-src`, `frame-ancestors`), sin `script-src`: Next necesita nonces y queda pendiente; <br>• `Strict-Transport-Security` en producción; <br>• `Permissions-Policy` sin cámara, micrófono ni ubicación. |
| D103 | **Formato.** El CI exigía `format:check` y fallaba desde etapas anteriores en 66 archivos. Se formateó todo el código con Prettier, sólo cambios de formato; `docs/` está excluido. El README corrige la versión de Node: 20.17 según `.nvmrc`, no 26. |
| D104 | **Límites de módulos.** El CI encontró 5 dependencias de E9 desde módulos de dominio hacia `platform`. `plan-limits` pasó a `core/entitlements`, porque sólo depende de core. La invalidación de la caché de clientes de integración ahora pasa por `IntegrationClientChanges` (core): integraciones avisa y la autenticación de platform escucha. |

## 31. Estado de la Etapa 10

Implementada (2026-12-29). Cubre lo que lista [06 §12](06-plan-implementacion.md):
- **Revisión de flujos:** se volvieron a correr los recorridos de punta a punta de todas las etapas (catálogo, inventario, compras, ventas, caja y pagos, finanzas, aprobaciones, costo promedio, reportes e integración). Todos en verde. Las únicas fallas venían de los propios scripts: expectativas de la E2 (422, ahora 400 `validation_failed`), un código de barras fijo repetido y un caso mal escrito; se corrigieron los scripts, no el producto.
- **Problemas corregidos:** las dependencias prohibidas hacia platform (`D104`) y el CI, que fallaba en el formato desde etapas anteriores (`D103`).
- **Permisos y aislamiento:**
  - las rutas sin regla de acceso se rechazan por defecto;
  - las pruebas de integración verifican RLS forzada en cada tabla con `organization_id`;
  - con usuarios reales, ventas, productos y clientes de otra organización devuelven 404, también al intentar editarlos.
- **Operaciones económicas e inventario:** las nueve verificaciones de `D97` corrieron sobre todos los datos de desarrollo. Lo cobrado de cada venta cierra contra pagos, reembolsos y cambios en el 100 % de los casos; también cierran los totales, la cuenta corriente, las obligaciones y el costo promedio. Hay un único saldo de stock inconsistente, del 2026-12-22, anterior al motor de stock definitivo; los flujos actuales no lo reproducen.
- **Backups y recuperación:** `D98`, con simulacro real (ver [09 §4](09-operacion.md)).
- **Logs y monitoreo:** `D94` y `D96`.
- **Consultas:** `D100`, migración `20270101000000_e10_operations` con 26 índices y `app_ops_snapshot()`.
- **Documentación operativa:** [09](09-operacion.md) y el README actualizado.
- **Despliegue:** `D95`, `D99` y `D102`. La imagen de la api rechaza en producción todos los valores de desarrollo, y la imagen `migrate` aplica las migraciones (probada contra la base de desarrollo).
- **Onboarding:** se validó con una organización nueva (Ferretería Sur): estructura inicial creada, recuperación de la administración sin dueño en la plataforma (regla heredada del CRM, su `D37`), datos del comercio y primeros pasos (`D101`).

Verificación: `pnpm run ci` completo en verde:
- formato, lint, tipos, pruebas unitarias (shared 26, web 3, api 113) y build;
- límites de módulos e integración con PostgreSQL real (12);
- imágenes api, web y dev-platform.

La imagen `migrate` se construyó aparte y se sumó al CI. No se agregaron pruebas unitarias nuevas.

**No está listo para producción real** hasta que se resuelvan:
- la validación de los contratos de plataforma `C01`–`C10` y el adaptador `veltrix` (producción no arranca sin él, `D95`);
- la homologación del adaptador oficial de ARCA (`D45`);
- la elección del proveedor de nube y los servicios administrados (05 §16).

`P07` quedó resuelta después (`D108`, §35).

`P08` quedó resuelta al aprobar la etapa: la auditoría se conserva sin límite. El resto está en [09 §9](09-operacion.md).

**Etapa 10 aprobada por el usuario (2026-12-29).** Con ella se completa el plan de 10 etapas.

## 32. Preparación de la validación de contratos

| ID | Decisión |
|---|---|
| D105 | **Numeración común de contratos y verificador.** <br>• Commerce adopta la lista de contratos del CRM (C01–C11, `integracion-plataforma.md` §3), porque los dos productos se validan contra la misma plataforma. Commerce no usa C11 (clientes de API externos). La tabla de 08 §28 se corrigió; el código ya usaba esta numeración. <br>• El nuevo [doc 10](10-validacion-contratos.md) reúne, por contrato, lo que se supone, las preguntas, los puntos de cambio y la aceptación. <br>• El verificador `ops:platform-check` contrasta la plataforma real con lo que supone Commerce, con el mismo mapeo de claims y la misma verificación de firma que la API. No modifica nada ni imprime secretos. |

Divergencias encontradas para llevar a la sesión con la plataforma:
- `features` es una lista en Commerce y un objeto en la propuesta del CRM (C04).
- Los eventos entrantes se firman con `x-veltrix-signature` y los webhooks de Commerce con `veltrix-signature` (C08, C09).
- El scope `commerce.api` no figura en `scopes_supported` del simulador (C01).
- El directorio se lee con una API key del simulador; se espera `client_credentials` (C03).
- Los ids `D37` y `D38` del código (administrador inicial y recuperación) son decisiones heredadas del CRM. En este documento esos ids corresponden a Compras.

## 33. Content Security Policy de la web

| ID | Decisión |
|---|---|
| D106 | **`script-src` con nonce por pedido.** Completa `D102`. <br>• El middleware genera un nonce de 128 bits por pedido, arma la política y la pasa en el pedido para que Next la aplique a sus scripts. Todas las páginas se generan por pedido: lo único estático es `icon.svg`. <br>• `script-src 'self' 'nonce-…' 'strict-dynamic'`, sin `'unsafe-inline'`; en desarrollo se suma `'unsafe-eval'`. <br>• `connect-src` agrega el origen de S3 (las subidas van directo con la URL firmada, `D91`) y `form-action` el del emisor OIDC (el cierre de sesión redirige a la plataforma). <br>• Las respuestas sin HTML (`/api`, `/auth`, `/healthz`) reciben `default-src 'none'`. <br>• Quedan abiertos, a propósito: <br>&nbsp;&nbsp;– `style-src 'unsafe-inline'`, por los atributos `style` de React; no ejecuta código; <br>&nbsp;&nbsp;– `img-src https:`, porque el origen de los avatares depende de C03. <br>Detalle operativo en [09 §7](09-operacion.md). |

Verificación:
- **Desarrollo:** 12 pantallas en Chrome sin interfaz, sin violaciones de la política. Funcionan la subida directa a S3 (PUT 200) y el cierre de sesión a través del emisor.
- **Compilación de producción:** la página pública carga e hidrata con los 24 scripts con nonce. Un manejador `onerror` y una URL `javascript:` inyectados se bloquean.
- **Pendiente:** el recorrido autenticado en modo producción, que requiere HTTPS (cookies `secure`). Queda para staging.

## 34. Rotación de claves de cifrado

| ID | Decisión |
|---|---|
| D107 | **Llavero de claves y recifrado.** <br>• `SecretBox` pasa a `core/security` y admite una clave actual y una anterior (`*_SECRET_KEY_PREVIOUS`), que sólo se usa para leer. <br>• Formato nuevo `v2:<huella>:…`: la huella es un hash con dominio propio de la clave derivada y no permite recuperarla. El formato `v1` se sigue leyendo, así que no hizo falta migrar datos. <br>• `ops:reseal` informa con qué clave está sellado cada valor y lo abre para confirmar que es legible. Con `--apply` lo vuelve a sellar con la clave actual: recorre todas las organizaciones (también suspendidas o dadas de baja) y actualiza sólo si el valor no cambió mientras tanto. <br>• En producción no se acepta una clave anterior de desarrollo. <br>• La rotación va en tres fases (A: aprender la nueva; B: sellar con la nueva y recifrar; C: retirar la anterior), para no cortar el servicio con varias instancias ([09 §7](09-operacion.md)). <br>• Columnas cubiertas: `fiscal_settings` (`certificate`, `private_key`, `access_ticket`), `payment_provider.credentials` y `webhook_subscription.secret_ciphertext`. Una columna sellada nueva se agrega a `TARGETS` en `ops/reseal.ts`. |

Verificación:
- **Pruebas unitarias:** 4, justificadas por el riesgo: un error deja ilegibles los certificados y credenciales. Cubren la compatibilidad con `v1`, el recifrado con la clave anterior, el rechazo sin la clave y el rechazo de un valor alterado.
- **Simulacro de ida y vuelta en desarrollo**, con backup previo, sobre 6 valores (1 fiscal cargado para la prueba, 4 credenciales de pago y 1 secreto de webhook):
  - claves nuevas sin la anterior: 6 ilegibles;
  - con la anterior: 6 recifrados;
  - retirada la anterior: los 6 legibles con la nueva, e ilegibles con la vieja;
  - vuelta a las claves de desarrollo por el mismo procedimiento.
- **API en marcha:** abrió el secreto recifrado y firmó el ping del webhook.

## 35. Cotizaciones y reportes convertidos

| ID | Decisión |
|---|---|
| D108 | **Tabla propia de cotizaciones con las reglas del CRM** (resuelve `P07`). <br>• Tabla `exchange_rate`: una cotización por organización, moneda y fecha, en unidades de moneda base por unidad de la moneda (6 decimales), con origen (`manual` o el identificador de un proveedor), nota y versión. Tiene RLS como el resto de las tablas de la organización. <br>• Reglas, iguales a las del CRM (su D09): sin cotización del día se usa la anterior más reciente (función `app_fx_rate`); lo cerrado se convierte con la cotización de su fecha o con la tasa propia del documento, y los saldos abiertos (obligaciones, cuenta corriente, acreditaciones pendientes) con la vigente hoy; una cotización manual nunca la reemplaza una automática, y corregir una automática la vuelve manual. <br>• Los documentos conservan su propia tasa (`D35`, `D66`). Al cargar órdenes, recepciones y comprobantes de compra en otra moneda, y en las transferencias entre monedas, se propone la cotización con un botón **Usar**: nunca se completa sola. <br>• Los reportes tienen la opción **Convertir a {moneda base}** (`convert=true`). Sin ella se ve una moneda por vez, como antes. Con ella se suman todas las monedas; lo que no tiene ninguna cotización hasta su fecha queda fuera de las sumas, y el reporte y la exportación indican desde cuándo hay cotizaciones de cada moneda. <br>• Permiso nuevo `finance.rates.manage` para cargar, corregir y eliminar cotizaciones. Una migración se lo da a los roles que ya tenían `finance.manage` en toda la organización. Ver las cotizaciones requiere `finance.view`; la cotización sugerida la puede pedir cualquier miembro, porque la usan Compras y Finanzas. <br>• Las altas, correcciones y bajas quedan en la auditoría (`exchange_rate.*`). <br>• No hay un proveedor automático de cotizaciones. El servicio ya tiene el punto de entrada (`importAutomatic`, puerto `RateSource`), que respeta la regla de no reemplazar lo manual. Elegir un proveedor es una decisión aparte, y no se inventa ninguno. |

Verificación en desarrollo (los datos de prueba se eliminaron al terminar):
- **Cotizaciones:** alta, duplicado (409), moneda base y valor 0 rechazados (400), paginación, versión vieja (409), corrección y baja, y su registro en la auditoría.
- **Cotización sugerida:** la del día, la anterior más reciente (marcada como estimada), ninguna antes de la primera, y 1 para la moneda base.
- **Permisos:** una persona sin `finance.view` puede pedir la cotización sugerida, pero no listar ni cargar cotizaciones.
- **Reportes:** con una sola moneda, los indicadores convertidos coinciden con los de siempre en las 8 áreas. Con gastos en EUR, lo convertido suma lo esperado y queda fuera lo que no tiene cotización, con el aviso en pantalla y en la exportación. Las 8 áreas, con las 3 opciones de comparación y con o sin agrupación, y las 3 exportaciones responden bien.
- **Error encontrado y corregido:** si ninguna fila de un grupo tenía cotización, la suma daba NULL y el reporte fallaba. Ahora una cotización faltante cuenta como 0 en la suma.
- **Pantallas:** se probaron en Chrome sin interfaz la de cotizaciones, el aviso de conversión y la cotización sugerida en un comprobante de compra. La sugerencia en las transferencias entre monedas no se probó de punta a punta, porque los datos de desarrollo tienen una sola moneda por cuenta.
- lint, typecheck, pruebas (119 en la API, más 12 de integración), límites entre módulos y formato: en orden. No se agregaron pruebas unitarias.

**P07 aprobada por el usuario (2026-12-30).**
