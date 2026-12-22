# Documento 06 — Plan de implementación
**Producto:** Veltrix One · Commerce  
**Estado:** Consolidado para el paquete de desarrollo

## 1. Objetivo

Establecer una secuencia de desarrollo que permita construir Commerce de forma progresiva, manteniendo la integridad funcional y técnica.

Las etapas representan dependencias y entregables, no estimaciones de tiempo.

La implementación debe priorizar un MVP comercializable, evitando desarrollar funcionalidades futuras antes de que sean necesarias.

## 2. Etapa 0 — Preparación y relevamiento

**Objetivo:** conocer el estado real del proyecto antes de realizar modificaciones.

Tareas:
- Inspeccionar estructura del repositorio.
- Revisar tecnologías, versiones y dependencias.
- Identificar funcionalidades y componentes existentes.
- Revisar documentación y decisiones previas.
- Verificar infraestructura y entorno local.
- Identificar integraciones y contratos disponibles de Veltrix Platform.
- Detectar riesgos, inconsistencias y decisiones pendientes.

**Entregable:** diagnóstico del proyecto y propuesta concreta de implementación adaptada al estado encontrado.

No comenzar modificaciones importantes antes de completar este relevamiento.

> **Orden ajustado (aprobado, `P01` de [08](08-diagnostico-etapa-0.md)):** se adelantan a E4 la obligación mínima de Finanzas; a E5 el turno de caja, el cobro en efectivo y la transacción de pago; a E6 el gasto mínimo de Finanzas. Es un cambio de orden, no de alcance: cada entidad sigue perteneciendo a su módulo dueño (02 §13).

## 3. Etapa 1 — Fundaciones

**Objetivo:** establecer la base técnica y operativa.

Incluye:
- Estructura general del proyecto.
- Configuración de frontend y backend.
- PostgreSQL y Prisma.
- Entorno Docker.
- Configuración de variables y secretos.
- Manejo centralizado de errores y validaciones.
- Autenticación inicial e integración disponible con Veltrix Platform.
- Contexto organizacional y aislamiento multi-tenant.
- Sistema inicial de permisos funcionales.
- Auditoría básica.
- Sistema visual, temas y navegación.
- Configuración inicial de sucursales y depósitos.

**Entregable:** aplicación funcional con una base técnica segura y preparada para incorporar módulos.

## 4. Etapa 2 — Catálogo y precios

**Objetivo:** construir la base comercial de productos.

Incluye:
- Productos.
- Variantes.
- Presentaciones y equivalencias.
- Categorías, marcas y atributos.
- SKU y códigos de identificación.
- Precios y listas.
- Promociones.
- Historial.
- Importación y exportación inicial.

**Entregable:** catálogo operativo que permita administrar unidades comercializables y resolver precios.

## 5. Etapa 3 — Inventario

**Objetivo:** implementar el control confiable de existencias.

Incluye:
- Stock por organización, sucursal y depósito.
- Ubicaciones internas cuando correspondan.
- Movimientos.
- Reservas y liberaciones.
- Transferencias.
- Recuentos y ajustes.
- Devoluciones y clasificación de mercadería.
- Stock mínimo y sugerencias de reposición.
- Seguimiento opcional de lotes, vencimientos y series.

**Entregable:** inventario trazable, integrado con catálogo y preparado para compras y ventas.

## 6. Etapa 4 — Compras y proveedores

**Objetivo:** gestionar abastecimiento y recepción de mercadería.

Incluye:
- Proveedores.
- Relación proveedor-producto.
- Órdenes de compra.
- Aprobaciones.
- Recepciones parciales.
- Diferencias y daños.
- Costos de adquisición y valoración.
- Comprobantes.
- Devoluciones.
- Compras directas.
- Obligaciones originadas en compras.
- **Obligación mínima de Finanzas** (adelantada desde E7, `P01`): entidad de obligación con proveedor, importe, moneda, vencimiento y estado, de propiedad de Finanzas. Compras la crea por contrato; no la edita.

**Entregable:** ciclo de compra completo conectado con inventario y finanzas.

## 7. Etapa 5 — Clientes, ventas y POS

> **Facturación electrónica (`P02` resuelta):** esta etapa incluye la emisión de comprobantes con ARCA mediante un adaptador detrás de un puerto propio (CAE, tipos A/B/C, punto de venta y contingencia). Requisitos en [08 §10](08-diagnostico-etapa-0.md).

**Objetivo:** habilitar la operación comercial.

Incluye:
- Clientes y fichas comerciales.
- Cuenta corriente.
- Condiciones de crédito.
- Pedidos y estados.
- POS.
- Búsqueda por código de barras.
- Listas de precios y promociones.
- Descuentos autorizados.
- Pagos mixtos.
- Suspensión y recuperación de ventas.
- Entregas y retiros.
- Cambios y devoluciones.
- Historial comercial.

**Adelantado desde E6 (`P01`):** turno de caja mínimo (apertura, responsable, cierre simple), cobro en efectivo y transacción de pago con soporte de pago mixto. Son de propiedad de Caja y Pagos; Ventas los usa por contrato. E6 los completa sin migrar su modelo.

Clientes puede comenzar a desarrollarse antes de finalizar Compras, ya que no depende funcionalmente de todo ese módulo. Su integración comercial se completa en esta etapa.

**Entregable:** operación de venta presencial y asistida de principio a fin.

## 8. Etapa 6 — Caja y pagos

**Objetivo:** controlar el dinero recibido, los turnos y los medios de cobro.

Incluye:

**Caja**
- Apertura y cierre.
- Turnos y responsables.
- Movimientos de efectivo.
- Gastos.
- Arqueos.
- Tesorería.
- Transferencias internas.

**Pagos**
- Medios y proveedores.
- Configuración de condiciones.
- Pagos mixtos.
- Integraciones disponibles.
- Liquidaciones.
- Conciliación manual e importada.
- Reembolsos.
- Contracargos.

El turno mínimo, el cobro en efectivo y la transacción de pago ya existen desde E5; esta etapa los completa (arqueos, diferencias, tesorería, medios y proveedores).

- **Gasto mínimo de Finanzas** (adelantado desde E7, `P01`): los gastos pagados desde caja se registran como gasto de Finanzas con su movimiento de caja asociado.

**Entregable:** ciclo de cobro, control de efectivo y conciliación operativa.

## 9. Etapa 7 — Finanzas

**Objetivo:** consolidar la situación financiera del comercio.

Incluye:
- Gastos.
- Obligaciones.
- Ingresos extraordinarios.
- Cuentas bancarias.
- Movimientos financieros.
- Pagos parciales.
- Conciliación.
- Flujo de fondos básico.
- Vencimientos y alertas.

La obligación (E4) y el gasto (E6) mínimos ya existen; esta etapa los completa y agrega el resto.

**Entregable:** visión financiera consolidada sin duplicar información de Compras, Caja o Pagos.

## 10. Etapa 8 — Reportes y administración

**Objetivo:** completar la gestión y consulta de información.

Incluye:

**Reportes**
- Dashboard general.
- Ventas.
- Productos.
- Inventario.
- Compras.
- Clientes.
- Caja y pagos.
- Finanzas.
- Filtros y comparaciones.
- Exportaciones.

**Administración**
- Configuración general.
- Sucursales y depósitos.
- Usuarios y permisos funcionales.
- Configuraciones comerciales.
- Reglas operativas.
- Preferencias.
- Integraciones.

Las capacidades administrativas básicas necesarias para operar deben existir desde las primeras etapas; aquí se completa su gestión avanzada.

**Entregable:** herramientas de gestión, control y análisis necesarias para el uso cotidiano.

## 11. Etapa 9 — Integración con Veltrix

**Objetivo:** completar las integraciones con la plataforma y el ecosistema.

Incluye:
- Validación de contratos reales de plataforma.
- Suscripciones y capacidades.
- Identidad y membresías.
- Archivos y notificaciones compartidos.
- APIs y eventos.
- Integración con CRM.
- Integración con Projects.
- Integración con Desk.
- Integración con Flow.
- Trazabilidad y recuperación de eventos.

Las integraciones indispensables para autenticación, aislamiento organizacional y operación segura deben implementarse desde las fundaciones. Esta etapa completa las capacidades restantes.

**Entregable:** Commerce integrado al ecosistema sin perder independencia funcional.

## 12. Etapa 10 — Estabilización y lanzamiento

**Objetivo:** preparar el producto para su uso comercial.

Incluye:
- Revisión de flujos principales.
- Corrección de problemas detectados.
- Verificación de permisos y aislamiento organizacional.
- Revisión de operaciones económicas y de inventario.
- Verificación de backups y recuperación.
- Configuración de logs y monitoreo.
- Optimización de consultas relevantes.
- Documentación operativa.
- Preparación del despliegue.
- Validación de onboarding y configuración inicial.

Los testeos y pruebas unitarias no deben realizarse de forma rutinaria. Solo se justifican cuando la implementación sea muy complicada o implique un riesgo muy alto, según la regla establecida en el documento de arquitectura.

**Entregable:** versión inicial comercializable y preparada para producción.

## 13. Alcance del MVP comercializable

El MVP debe permitir que un comercio minorista pueda gestionar su operación principal sin depender de herramientas externas para cada proceso.

Incluye:

- Catálogo y precios.
- Inventario.
- Compras y proveedores.
- Clientes y cuenta corriente.
- Pedidos y POS.
- Pagos y medios de cobro.
- Caja y tesorería.
- Finanzas básicas.
- Reportes principales.
- Administración.
- Multi-sucursal.
- Roles y permisos.
- Auditoría.
- Importación y exportación.

La tienda online propia no forma parte del MVP.

## 14. Evoluciones posteriores

Se consideran posibles etapas futuras:

- Tienda online.
- Integración con marketplaces.
- Aplicación móvil nativa.
- POS offline completo.
- Contabilidad. (La facturación electrónica con ARCA se adelantó a E5: `P02` de [08](08-diagnostico-etapa-0.md).)
- Fidelización avanzada.
- Logística avanzada.
- Inteligencia artificial y predicción.
- Analítica avanzada.
- Automatizaciones más sofisticadas.

Estas funcionalidades no deben condicionar innecesariamente la arquitectura inicial.

## 15. Criterios para considerar una etapa terminada

Una etapa se considera completa cuando:

- La funcionalidad acordada está implementada.
- La persistencia y validaciones funcionan correctamente.
- Los permisos se aplican en backend.
- Los estados de interfaz están contemplados.
- Se conserva la integridad de los datos.
- Se registra auditoría cuando corresponde.
- Las integraciones necesarias están conectadas o sus dependencias están documentadas.
- La experiencia responsive está resuelta para los dispositivos previstos.
- La documentación relevante está actualizada.
- Se realizaron únicamente las verificaciones justificadas por el riesgo de la implementación.

No es necesario completar funcionalidades futuras para cerrar una etapa.

## 16. Forma de trabajo

Claude Code deberá:

1. Inspeccionar el estado actual antes de modificar.
2. Identificar dependencias y riesgos.
3. Proponer un plan acotado para el trabajo correspondiente.
4. Reutilizar estructuras y componentes existentes cuando sean adecuados.
5. Implementar sin sobreingeniería.
6. Actualizar documentación afectada.
7. Verificar el funcionamiento de los cambios realizados según su riesgo.
8. Informar cambios, archivos relevantes, decisiones y riesgos pendientes.

No debe reescribir partes funcionales sin necesidad ni repetir verificaciones extensas que no aporten valor.

## 17. Regla sobre testeos

No realizar testeos ni pruebas unitarias salvo que la implementación sea muy complicada de desarrollar o implique un riesgo muy alto.

En esos casos, limitar las pruebas a los escenarios críticos y explicar brevemente qué riesgo cubren.

Para implementaciones simples o de bajo riesgo, evitar crear suites, pruebas rutinarias o verificaciones innecesarias.

## 18. Principio de ejecución

El desarrollo debe avanzar etapa por etapa, respetando dependencias funcionales y técnicas.

La prioridad es entregar una solución comercializable, confiable y mantenible, no acumular funcionalidades ni complejidad antes de tiempo.
