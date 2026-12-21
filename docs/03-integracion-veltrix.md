# Documento 03 — Integración con Veltrix Platform
**Producto:** Veltrix One · Commerce  
**Estado:** Consolidado para el paquete de desarrollo

## 1. Objetivo

Definir cómo Commerce se integra con Veltrix Platform y con los demás productos del ecosistema, manteniendo independencia funcional, seguridad y consistencia.

Commerce debe poder operar de forma autónoma. Las integraciones amplían sus capacidades, pero la indisponibilidad de otros productos no debe interrumpir sus operaciones principales.

## 2. Responsabilidades de Veltrix Platform

La plataforma central es responsable de los servicios compartidos:

- Identidad y autenticación de usuarios.
- Organizaciones y membresías.
- Gestión de sesiones y recuperación de acceso.
- MFA, cuando esté habilitado.
- Administración de suscripciones y planes.
- Habilitación de productos y capacidades contratadas.
- Servicios compartidos de archivos y almacenamiento.
- Entrega centralizada de notificaciones.
- Registro de eventos globales de plataforma.

Commerce no debe duplicar estas responsabilidades.

## 3. Responsabilidades de Commerce

Commerce conserva la propiedad de su dominio funcional:

- Catálogo, productos y precios.
- Inventario y movimientos.
- Compras y proveedores.
- Ventas, pedidos y POS.
- Clientes comerciales y cuenta corriente.
- Caja y tesorería.
- Pagos y conciliaciones.
- Finanzas y reportes.
- Sucursales, depósitos y ubicaciones.
- Roles y permisos funcionales propios.

La plataforma proporciona identidad y contexto organizacional; Commerce decide qué acciones permite dentro de su dominio.

## 4. Autenticación y autorización

Se propone utilizar OAuth 2.0 / OpenID Connect como estándar de integración, sujeto a los contratos reales de Veltrix Platform.

La plataforma central administra autenticación, credenciales, sesiones y emisión de tokens.

Commerce debe:

- Validar firma, emisor, audiencia y vencimiento de los tokens.
- Obtener del contexto autenticado el usuario y la organización.
- Verificar la membresía y habilitación de acceso correspondientes.
- Aplicar permisos funcionales en backend.
- Validar el alcance por sucursal o recurso cuando corresponda.
- Denegar por defecto las acciones no autorizadas.

No se debe confiar en identificadores de usuario u organización enviados libremente desde el frontend.

## 5. Organizaciones y multi-tenancy

- Las organizaciones se crean y administran desde Veltrix Platform.
- Un usuario puede pertenecer a varias organizaciones.
- Commerce recibe el contexto de organización autorizado.
- Cada registro funcional debe quedar asociado a su organización.
- `branch_id` se utiliza únicamente en entidades cuya operación dependa de una sucursal.
- Las sucursales, depósitos y ubicaciones pertenecen a Commerce.
- Toda consulta, modificación, exportación o acción debe validar el aislamiento organizacional.

Commerce no debe crear una segunda administración independiente de organizaciones o membresías globales.

## 6. Roles y permisos

La administración se divide en dos niveles:

**Veltrix Platform**
- Identidad del usuario.
- Membresías y pertenencia a organizaciones.
- Administración global.
- Acceso general a productos.

**Commerce**
- Roles funcionales.
- Permisos por módulo y acción.
- Alcance por sucursal, equipo o recurso cuando corresponda.
- Autorizaciones excepcionales para operaciones sensibles.

La interfaz puede ocultar acciones no disponibles, pero la autorización definitiva siempre corresponde al backend.

## 7. Suscripciones y capacidades

Veltrix Platform administra planes, suscripciones y productos habilitados.

Commerce debe consultar las capacidades disponibles para la organización y aplicar los límites correspondientes.

La integración debe permitir contemplar:

- Producto habilitado o deshabilitado.
- Plan contratado.
- Límites de usuarios, sucursales u otros recursos.
- Funcionalidades incluidas en cada plan.
- Cambios de suscripción y estado.

No se deben codificar límites comerciales arbitrarios dentro de los módulos. Los valores y contratos definitivos dependen de la plataforma.

## 8. Comunicación entre productos

Se establece un modelo de integración mediante:

- **APIs REST versionadas:** consultas y operaciones que requieren respuesta inmediata.
- **Eventos:** comunicación de hechos relevantes ya confirmados.
- **Identificadores opacos:** referencias entre productos sin compartir estructuras internas.
- **Contratos versionados:** compatibilidad y evolución controlada.
- **Idempotencia:** prevención de operaciones duplicadas.
- **Correlación:** seguimiento de operaciones distribuidas.
- **Reintentos y registro de errores:** recuperación ante fallas temporales.

Las operaciones críticas que publican eventos deben contemplar un mecanismo confiable de persistencia y publicación, como el patrón Outbox.

No se permite el acceso directo a las bases de datos de otros productos.

## 9. Integraciones con otros productos

### CRM
- CRM conserva la propiedad de leads, contactos, empresas, actividades y oportunidades.
- Commerce conserva clientes de venta y operaciones comerciales.
- La vinculación entre registros es opcional y autorizada.
- CRM puede consultar catálogo y precios para preparar propuestas.
- Una oportunidad ganada no genera automáticamente una venta, pedido ni movimiento de inventario.
- Puede habilitarse una acción explícita para preparar un borrador en Commerce.

### Projects
Puede recibir tareas derivadas de operaciones comerciales u operativas, mediante acciones o eventos autorizados.

### Desk
Puede relacionar consultas y reclamos con clientes, ventas o pedidos, sin asumir la propiedad de las operaciones comerciales.

### Flow
Puede consumir eventos y ejecutar automatizaciones autorizadas, como alertas, comunicaciones, reposición sugerida y procesos entre productos.

Commerce no debe depender de Flow para completar sus operaciones esenciales.

### Clinic
No se establece una integración funcional obligatoria. Cualquier integración futura deberá responder a una necesidad concreta.

## 10. Eventos funcionales

Se contemplan como ejemplos iniciales:

| Evento | Origen | Significado |
|---|---|---|
| `sale.completed` | Commerce | Venta confirmada |
| `sale.refunded` | Commerce | Reembolso confirmado |
| `inventory.low_stock` | Commerce | Existencia por debajo del umbral |
| `purchase.received` | Commerce | Recepción de compra confirmada |
| `customer.created` | Commerce | Cliente comercial creado |
| `order.ready_for_pickup` | Commerce | Pedido listo para retirar |

Los eventos deben incluir, según corresponda:

- Identificador único del evento.
- Tipo y versión del evento.
- Organización de origen.
- Fecha de generación.
- Identificador de la entidad relacionada.
- Datos mínimos necesarios para el consumidor.
- Identificador de correlación.

No deben incluir credenciales, información sensible innecesaria ni estructuras internas completas.

Los consumidores deben tolerar duplicados, eventos fuera de orden y reintentos.

La lista definitiva de eventos y sus esquemas se establecerá al definir los contratos reales.

## 11. Archivos y almacenamiento

Se prevé utilizar un servicio compartido de almacenamiento de Veltrix Platform.

Commerce conserva los metadatos funcionales y las referencias a los archivos.

La integración debe contemplar:

- Referencias seguras a archivos.
- Validación de organización y permisos.
- URLs temporales cuando corresponda.
- Restricciones de tipo y tamaño.
- Políticas de retención y eliminación.
- Acceso controlado desde cada producto.

No se deben exponer archivos privados mediante URLs públicas permanentes.

## 12. Notificaciones

Veltrix Platform puede proporcionar el servicio central de entrega.

Commerce es responsable de determinar cuándo corresponde notificar y qué información debe incluirse.

Canales previstos:
- Notificaciones internas.
- Correo electrónico.
- Otros canales disponibles según capacidades de plataforma.

La indisponibilidad temporal del servicio de notificaciones no debe bloquear ventas, compras ni movimientos de inventario.

## 13. Auditoría y trazabilidad

Cada producto registra las acciones relevantes de su propio dominio.

Commerce registra, entre otros:

- Usuario y organización.
- Sucursal cuando corresponda.
- Fecha y acción.
- Entidad afectada.
- Resultado.
- Valores anteriores y posteriores en cambios relevantes.
- Autorizaciones, excepciones, reversiones y ajustes.

Veltrix Platform registra los eventos globales de identidad, membresías, suscripciones y servicios compartidos.

Cuando una operación involucra varios productos, se debe conservar un identificador de correlación para facilitar su seguimiento.

## 14. Continuidad operativa y fallas

Commerce debe mantener sus operaciones esenciales aunque CRM, Projects, Desk o Flow no estén disponibles.

Principios:

- Las fallas de integraciones externas no deben bloquear ventas ni inventario.
- Los eventos pendientes deben poder reintentarse.
- Las operaciones confirmadas no deben perderse por fallas de comunicación.
- Los procesos asincrónicos deben registrar errores y permitir recuperación.
- No se deben duplicar operaciones al reintentar.
- La validación de acceso y suscripción debe respetar las políticas de seguridad y disponibilidad definidas por la plataforma.
- La indisponibilidad de servicios centrales de autenticación no debe habilitar accesos no autorizados.

## 15. Límites de esta especificación

Este documento establece responsabilidades y criterios de integración, no contratos técnicos definitivos.

Quedan sujetos a la disponibilidad de Veltrix Platform:

- Endpoints y métodos concretos.
- Estructura y claims de tokens.
- Emisión y renovación de credenciales.
- Contratos de organizaciones y membresías.
- Consulta de suscripciones y capacidades.
- Esquemas definitivos de eventos.
- Protocolo de entrega y reintentos.
- Servicio de archivos y notificaciones.

Claude Code deberá inspeccionar la implementación y documentación real de Veltrix Platform antes de desarrollar estas integraciones. No debe inventar endpoints, claims, eventos, servicios ni capacidades.

Si algún contrato todavía no existe, deberá identificar la dependencia y proponer una interfaz desacoplada, sin simular que la integración real ya está resuelta.

## 16. Principio de independencia

Commerce es un producto funcionalmente autónomo dentro del ecosistema Veltrix.

La plataforma centraliza servicios compartidos, pero no absorbe la lógica comercial de Commerce. Cada producto conserva su dominio, sus datos y sus reglas de negocio, comunicándose únicamente mediante contratos explícitos y autorizados.
