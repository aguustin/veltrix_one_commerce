# Documento 05 — Arquitectura técnica
**Producto:** Veltrix One · Commerce  
**Estado:** Consolidado para el paquete de desarrollo

## 1. Objetivo

Definir la arquitectura técnica de Commerce priorizando mantenibilidad, seguridad, integridad de datos, escalabilidad razonable y costos controlados.

La solución debe evitar complejidad prematura. Las decisiones técnicas deben responder a necesidades reales del producto.

## 2. Stack tecnológico

| Capa | Tecnología |
|---|---|
| Frontend | Next.js + React + TypeScript |
| Backend | NestJS + TypeScript |
| Base de datos | PostgreSQL |
| ORM | Prisma |
| Estilos | Tailwind CSS |
| Componentes | Sistema de componentes propio |
| Contenedores | Docker |
| Control de versiones | Git + GitHub |
| Almacenamiento de archivos | Compatible con S3 |
| Procesamiento asíncrono | Redis + BullMQ, cuando se justifique |

Las versiones y dependencias definitivas deben verificarse al inspeccionar el entorno de desarrollo.

## 3. Arquitectura general

Adoptar un **monolito modular**.

Frontend y backend pueden desplegarse por separado, pero la lógica de negocio se organiza inicialmente en una única aplicación backend modular.

No implementar microservicios en esta etapa.

Cada módulo debe tener responsabilidades delimitadas, interfaces claras y dependencias controladas.

## 4. Organización del proyecto

Se propone un monorepo sencillo:

```text
/apps
  /web
  /api

/packages
  /ui
  /contracts
  /config

/docs
/docker
```

Responsabilidades:

- `apps/web`: interfaz de usuario.
- `apps/api`: backend y lógica de negocio.
- `packages/ui`: componentes compartidos.
- `packages/contracts`: tipos y contratos compartidos cuando corresponda.
- `packages/config`: configuración común.
- `docs`: documentación funcional y técnica.
- `docker`: configuración de servicios y entorno local.

La estructura definitiva debe adaptarse al repositorio existente si ya hay una base válida.

## 5. Módulos backend

Organización funcional propuesta:

- `catalog`
- `inventory`
- `purchasing`
- `sales`
- `customers`
- `cash`
- `payments`
- `finance`
- `reports`
- `administration`
- `integrations`
- `infrastructure`
- `common`

Cada módulo debe encapsular sus entidades, servicios, validaciones y reglas de negocio.

La comunicación entre módulos debe realizarse mediante interfaces y servicios explícitos, evitando dependencias circulares y acceso directo a estructuras internas ajenas.

## 6. Persistencia y modelo de datos

PostgreSQL será la fuente de verdad de los datos funcionales de Commerce.

Prisma será el ORM principal.

Criterios:

- Identificadores UUID preferentemente.
- `organization_id` en los registros funcionales que pertenezcan a una organización.
- `branch_id` cuando la entidad dependa de una sucursal.
- Relaciones y restricciones explícitas.
- Índices para consultas frecuentes.
- Importes con precisión decimal, nunca `float`.
- Moneda explícita en operaciones monetarias.
- Cantidades decimales cuando corresponda.
- Fechas almacenadas en UTC y presentadas según la zona horaria configurada.
- Snapshots históricos para conservar las condiciones de operaciones confirmadas.
- Baja lógica cuando corresponda, sin eliminar historial operativo.

Diferenciar datos maestros, transaccionales y derivados.

Los saldos de stock, caja, cuenta corriente y cuentas bancarias deben derivarse de movimientos y operaciones válidas, no editarse directamente.

## 7. Multi-tenancy

Utilizar inicialmente una base de datos compartida con aislamiento lógico por organización.

Reglas:

- La organización se obtiene del contexto autenticado.
- Nunca confiar exclusivamente en un `organization_id` enviado por el frontend.
- Toda consulta y operación debe validar pertenencia organizacional.
- Las relaciones entre registros deben comprobar que pertenecen al mismo contexto autorizado.
- Los filtros de organización deben aplicarse también en exportaciones, procesos asíncronos y consultas internas.
- Las operaciones por sucursal deben validar el alcance correspondiente.

Row Level Security (RLS) puede utilizarse como defensa adicional si la implementación lo justifica, pero no reemplaza las validaciones de aplicación.

## 8. Seguridad

- Integración de autenticación mediante el contrato real de Veltrix Platform.
- Validación de tokens, audiencia, emisor y vencimiento.
- Autorización funcional en backend.
- Validación de entradas y DTOs.
- HTTPS en entornos desplegados.
- Secretos fuera del código y de los repositorios.
- Credenciales externas cifradas.
- Protección contra accesos entre organizaciones.
- Rate limiting en endpoints sensibles.
- Logs sin contraseñas, tokens ni datos sensibles innecesarios.
- Auditoría de acciones críticas.

La interfaz nunca debe ser el único mecanismo de autorización.

## 9. API e integración

Adoptar APIs REST versionadas, inicialmente bajo:

`/api/v1`

Contemplar:

- Contratos documentados mediante OpenAPI.
- Validación y respuestas consistentes.
- Manejo centralizado de errores.
- Paginación y filtros.
- Idempotencia para operaciones críticas.
- Identificadores de correlación.
- Adaptador desacoplado para Veltrix Platform.
- Eventos versionados para comunicación entre productos.

Los eventos críticos deben utilizar un mecanismo confiable de persistencia y publicación, como Outbox.

No inventar endpoints ni contratos de plataforma. Deben verificarse contra su implementación y documentación real.

## 10. Procesamiento asíncrono

Las tareas que puedan ejecutarse fuera del ciclo inmediato de una petición incluyen:

- Importaciones y exportaciones.
- Reportes pesados.
- Procesamiento de archivos.
- Notificaciones.
- Reintentos de integraciones.
- Conciliaciones y procesos programados.

Redis y BullMQ se incorporarán cuando exista una necesidad concreta. No son requisitos obligatorios desde el primer momento.

Los procesos deben contemplar reintentos, control de duplicados, estados y registro de errores.

## 11. Pagos e integraciones externas

Implementar una estructura extensible mediante adaptadores por proveedor.

Cada integración debe respetar las capacidades reales del proveedor.

Contemplar:

- Configuración independiente por organización.
- Credenciales protegidas.
- Webhooks autenticados.
- Validación de origen y firma cuando corresponda.
- Idempotencia.
- Registro de referencias externas.
- Separación entre pago confirmado, liquidación y acreditación.
- Recuperación ante errores de comunicación.

No asumir que todos los proveedores ofrecen las mismas funcionalidades.

La facturación fiscal queda fuera de las definiciones técnicas cerradas hasta determinar requisitos y proveedores.

## 12. Infraestructura y despliegue

Arquitectura inicial:

- Aplicación web.
- API backend.
- PostgreSQL.
- Almacenamiento de objetos compatible con S3.
- Servicios de logs y monitoreo.
- Backups y mecanismos de recuperación.

Entornos:

- Desarrollo local.
- Staging.
- Producción.

Docker facilitará la reproducción del entorno de desarrollo y despliegue.

Priorizar servicios administrados cuando reduzcan mantenimiento y riesgo operativo.

No incorporar Kubernetes, infraestructura multirregión ni arquitecturas distribuidas complejas sin una necesidad demostrable.

## 13. Rendimiento y escalabilidad

- Paginación en listados.
- Índices según patrones de consulta.
- Evitar consultas N+1.
- Consultas eficientes y selección de campos necesarios.
- Caché selectiva cuando aporte valor.
- Procesamiento asíncrono para tareas pesadas.
- Monitoreo de tiempos de respuesta y errores.
- Separación de reportes pesados de las operaciones críticas.

Escalar progresivamente según métricas reales, sin anticipar infraestructura innecesaria.

## 14. Integridad y consistencia

Las operaciones de inventario, ventas, pagos y caja deben contemplar:

- Transacciones de base de datos.
- Control de concurrencia.
- Idempotencia.
- Prevención de duplicados.
- Movimientos confirmados inmutables.
- Reversiones y compensaciones.
- Reservas atómicas.
- Auditoría.
- Publicación confiable de eventos.

Los procesos que involucren varias entidades deben preservar la consistencia entre sus cambios.

## 15. Verificación y pruebas

No realizar testeos ni pruebas unitarias de forma rutinaria.

Solo incorporar pruebas cuando la implementación sea muy complicada de desarrollar o implique un riesgo muy alto, especialmente en:

- Concurrencia y consistencia de inventario.
- Integridad económica de ventas y pagos.
- Caja y finanzas.
- Aislamiento multi-tenant.
- Permisos y autorizaciones críticas.
- Integraciones donde puedan perderse o duplicarse operaciones.

En esos casos, las pruebas deben ser puntuales y justificadas por el riesgo que cubren.

Para cambios simples o de bajo riesgo, no crear suites de pruebas innecesarias. Realizar únicamente las verificaciones técnicas o manuales indispensables para comprobar el funcionamiento afectado.

## 16. Decisiones pendientes

Las siguientes decisiones requieren información adicional o validación durante la preparación técnica:

- Proveedor cloud y estrategia definitiva de despliegue.
- Costos de infraestructura y servicios administrados.
- Contratos reales de Veltrix Platform.
- Proveedores de pago y capacidades disponibles.
- Requisitos fiscales y de facturación.
- Necesidad concreta de Redis y procesamiento distribuido.

No deben resolverse mediante supuestos ni incorporar dependencias antes de justificar su necesidad.

## 17. Criterio de implementación

Antes de modificar o crear la arquitectura, Claude Code debe inspeccionar el repositorio, las versiones, dependencias, estructura y documentación existentes.

Debe preservar lo que ya funcione correctamente, evitar reestructuraciones innecesarias y adaptar esta propuesta a la realidad del proyecto cuando corresponda.

La prioridad es construir una base sólida, segura y mantenible, sin sobreingeniería.
