# Documento 02 — Especificación funcional
**Producto:** Veltrix One · Commerce  
**Estado:** Consolidado para el paquete de desarrollo

## 1. Alcance funcional

Commerce centraliza la operación comercial de comercios minoristas mediante los siguientes módulos:

1. Catálogo y precios.
2. Inventario.
3. Compras y proveedores.
4. Ventas, pedidos y POS.
5. Clientes y cuenta corriente.
6. Caja y tesorería.
7. Pagos y conciliaciones.
8. Gestión financiera.
9. Reportes y analítica.
10. Administración y configuración.

Cada módulo tiene responsabilidades propias y debe integrarse con los demás sin duplicar la propiedad de los datos.

## 2. Catálogo y precios

Administra productos, variantes, presentaciones, categorías, marcas, atributos, identificadores, listas de precios y promociones.

- Los productos pueden ser simples o tener variantes.
- Las presentaciones permiten comercializar equivalencias de una unidad base, como packs o cajas.
- SKU y códigos de barras identifican unidades comercializables y deben ser únicos dentro de la organización según su tipo.
- Los productos pueden crearse sin precio, imagen, stock o proveedor.
- Para activar un producto destinado a la venta debe contar con una configuración comercial válida.
- Las listas de precios admiten moneda, vigencia, alcance y prioridad.
- Los precios pueden heredarse o definirse por variante o presentación.
- Las promociones admiten descuentos porcentuales, importes fijos, precios promocionales, descuentos por cantidad y combos.
- Los descuentos y promociones no se acumulan por defecto.
- Las modificaciones de precios deben conservar historial.

La importación de productos debe incluir previsualización, mapeo de campos, detección de duplicados y detalle de errores.

## 3. Inventario

Administra existencias, reservas, ubicaciones y movimientos.

Conceptos de stock:

- **Físico:** cantidad existente.
- **Reservado:** cantidad comprometida para operaciones.
- **No disponible:** cantidad existente que no puede comercializarse.
- **Disponible:** físico menos reservado y no disponible.
- **En tránsito:** mercadería despachada que todavía no fue recibida en destino.

Reglas:

- El saldo no se modifica directamente: cambia mediante movimientos.
- Los movimientos confirmados son inmutables; las correcciones se realizan mediante reversión o compensación.
- Las reservas se realizan sobre stock disponible y pueden tener vencimiento.
- Las transferencias contemplan despacho, tránsito, recepción parcial y diferencias.
- Los recuentos permiten ajustes controlados, con aprobación según permisos y magnitud de la diferencia.
- Se contempla seguimiento opcional de lotes, vencimientos, series y garantías.
- La reposición genera sugerencias editables, no compras automáticas.
- El stock negativo está bloqueado por defecto y solo puede habilitarse mediante una excepción autorizada y auditada.
- Las devoluciones deben clasificar la mercadería según su condición.
- Las presentaciones convierten cantidades mediante equivalencias controladas. Las operaciones conservan el valor de equivalencia vigente al momento de ejecutarse.

## 4. Compras y proveedores

Administra proveedores, órdenes de compra, recepciones y devoluciones.

- Los proveedores pueden ser personas o empresas.
- La relación proveedor-producto contempla código, costo, moneda, presentación de compra, equivalencia, mínimos, múltiplos, plazos y proveedor preferido.
- Las órdenes de compra no modifican el inventario.
- Se admiten recepciones parciales, en distintas fechas y depósitos.
- Solo las cantidades aceptadas ingresan al stock.
- La mercadería dañada o pendiente de revisión queda no disponible.
- Los costos se diferencian en precio del proveedor, costo de adquisición y costo de valoración.
- Los gastos atribuibles a una compra pueden distribuirse entre sus productos.
- Las órdenes y los comprobantes son entidades independientes y deben poder conciliarse.
- Se admiten compras directas sin orden previa.
- Las devoluciones pueden ser parciales o totales y contemplan reintegro, reemplazo o crédito.

**Responsabilidades económicas:**
- Compras origina obligaciones con proveedores.
- Finanzas administra y consolida esas obligaciones.
- Pagos registra las cancelaciones.
- Inventario es el único propietario de las existencias.

## 5. Ventas, pedidos y POS

Administra pedidos y ventas concretadas, tanto presenciales como asistidas por otros canales.

**Pedido:** representa una intención comercial modificable. Puede reservar stock si se configura para ello.

**Venta:** representa una operación confirmada. Conserva una fotografía histórica de productos, cantidades, precios, descuentos, moneda y condiciones aplicadas.

Canales contemplados: local físico, WhatsApp, redes sociales, teléfono, venta asistida y, en una etapa posterior, tienda online.

El POS debe permitir:

- Buscar productos por nombre, SKU o código de barras.
- Seleccionar categorías, productos, variantes y presentaciones.
- Administrar el carrito y modificar cantidades.
- Asociar clientes opcionalmente.
- Aplicar listas de precios, promociones y descuentos autorizados.
- Suspender y recuperar operaciones.
- Cobrar mediante uno o varios medios de pago.
- Gestionar entrega inmediata, retiro o entrega posterior.

Reglas:

- El pedido no descuenta stock automáticamente.
- Una venta presencial con entrega inmediata descuenta stock al confirmarse.
- Los pedidos reservados consumen la reserva al entregarse.
- Las entregas parciales deben estar contempladas.
- Una venta puede quedar con saldo pendiente cuando existe crédito autorizado.
- El estado comercial y el estado de pago son independientes.
- Las transferencias informadas no se consideran acreditadas hasta su verificación.
- Los cambios y devoluciones generan operaciones relacionadas; no modifican la venta original.

La facturación fiscal queda pendiente de definición y no debe asumirse como incluida.

## 6. Clientes y cuenta corriente

Administra clientes de venta, sus condiciones comerciales e historial.

- Se admiten personas y empresas.
- Los datos de contacto y documentación adicional son opcionales cuando no resultan necesarios.
- La ficha reúne información general, compras, cuenta corriente, condiciones comerciales, documentos y actividad.
- La cuenta corriente es opcional y permite operar con límites de crédito, plazos, vencimientos y saldos por moneda.
- El saldo se calcula a partir de ventas a crédito, pagos, anticipos, notas de crédito y ajustes autorizados.
- Se admiten pagos parciales e imputaciones a varias operaciones.
- El sistema puede alertar o bloquear nuevas ventas a crédito por límites o deuda vencida.
- Las excepciones requieren autorización y auditoría.
- Los duplicados deben advertirse y permitir fusiones autorizadas, conservando el historial.

La vinculación con CRM es opcional y se realiza mediante identificadores y permisos autorizados. Commerce conserva la propiedad de sus clientes y operaciones de venta.

## 7. Caja y tesorería

Administra efectivo físico, turnos, movimientos y transferencias internas.

- Se contemplan cajas operativas de POS y cajas centrales.
- Los turnos pueden ser diarios o múltiples, con responsabilidad individual.
- La apertura registra responsable y efectivo inicial por moneda.
- El cierre compara saldo esperado con efectivo declarado y registra diferencias.
- Se permiten retiros parciales o totales al cierre.
- Los cierres confirmados son inmutables; las correcciones requieren procedimientos excepcionales y auditados.
- Se registran cobros en efectivo, ingresos, retiros, gastos, entregas, recepciones, depósitos y arqueos.
- Los gastos en efectivo impactan Caja y Finanzas mediante una única operación relacionada.
- Los medios no efectivos no modifican el saldo de caja.
- Las transferencias entre cajas son movimientos internos, no ingresos ni gastos.
- Las diferencias de arqueo deben documentarse y aprobarse cuando corresponda.
- Las monedas se administran por separado.

## 8. Pagos y conciliaciones

Centraliza medios de cobro, proveedores de pago, costos, liquidaciones y acreditaciones.

- Admite efectivo, tarjetas, transferencias, billeteras, QR, pasarelas y cuenta corriente.
- Cada proveedor puede tener condiciones particulares por medio, tarjeta, cuotas, sucursal, plazo y contrato.
- Se registran importes brutos, comisiones, costos financieros, retenciones, percepciones, ajustes y netos esperados.
- Cada intento de pago es una transacción independiente.
- Los reintentos generan nuevas transacciones.
- Los pagos pueden ser mixtos.
- Las transacciones confirmadas, liquidaciones y acreditaciones bancarias son conceptos independientes.
- Una liquidación puede agrupar múltiples transacciones y acreditarse parcialmente.
- La conciliación puede ser manual, mediante importación o integración disponible.
- Las diferencias deben quedar identificadas y pendientes de resolución.
- Se admiten reembolsos parciales o totales y gestión de contracargos.
- Las credenciales de proveedores deben almacenarse de forma segura.

Las capacidades de integración dependen de cada proveedor. No se debe asumir que todos ofrecen las mismas operaciones.

## 9. Gestión financiera

Consolida ingresos, gastos, obligaciones y movimientos de fondos. No constituye un sistema contable completo.

- Administra gastos, categorías, obligaciones, cuentas bancarias y movimientos financieros.
- Las obligaciones pueden originarse en Compras u otros procesos.
- Los gastos en efectivo se originan en Caja; los demás pueden registrarse directamente en Finanzas.
- Se admiten pagos parciales, anticipos y notas de crédito.
- Las transferencias entre cuentas generan movimientos relacionados, no ingresos y gastos independientes.
- Los saldos bancarios se calculan a partir de movimientos registrados y conciliados; no se editan directamente.
- El flujo de fondos contempla dinero disponible, cobros pendientes de acreditación, obligaciones y vencimientos.
- Los movimientos confirmados son inmutables y las correcciones deben quedar trazadas.

Quedan fuera del alcance inicial la contabilidad de partida doble, balances legales y liquidación de impuestos.

## 10. Reportes y analítica

Ofrece información consolidada sin convertirse en propietario de las operaciones.

Áreas de análisis:

- Ventas: importes, unidades, ticket promedio, descuentos, devoluciones y evolución.
- Productos: rotación, ventas y rentabilidad estimada.
- Inventario: valorización, disponibilidad, faltantes e inmovilización.
- Compras: volumen, costos, proveedores y evolución de precios.
- Clientes: recurrencia, frecuencia, valor de compra y deuda.
- Caja y pagos: movimientos, diferencias, medios, comisiones y acreditaciones.
- Finanzas: gastos, obligaciones, ingresos y flujo de fondos.

Debe contemplar filtros, comparación de períodos, navegación hacia operaciones de origen según permisos, dashboards configurables y exportación CSV, XLSX y PDF.

Cada indicador debe tener una definición consistente. No deben confundirse ventas, cobros, acreditaciones y facturación.

## 11. Administración y configuración

Administra la configuración funcional de Commerce:

- Datos generales del comercio.
- Sucursales, depósitos y ubicaciones.
- Roles y permisos funcionales.
- Cajas y reglas operativas.
- Monedas, listas de precios, numeraciones y configuraciones comerciales.
- Reservas, transferencias y aprobaciones.
- Preferencias de idioma, zona horaria, formatos y notificaciones.
- Integraciones e importaciones/exportaciones.

La plataforma Veltrix conserva la propiedad de usuarios globales, organizaciones, membresías y autenticación. Commerce administra su configuración operativa y permisos funcionales.

## 12. Reglas transversales

### Integridad de operaciones
- Las operaciones económicas y de inventario confirmadas no se editan ni eliminan.
- Las correcciones se realizan mediante reversión, compensación o ajustes autorizados.
- Las operaciones críticas deben contemplar idempotencia, concurrencia y consistencia transaccional.
- Los importes utilizan precisión decimal y moneda explícita.
- Las cantidades admiten decimales cuando corresponda.
- Los registros conservan snapshots de los valores relevantes al momento de la operación.

### Seguridad y permisos
- Toda acción se valida en backend.
- El acceso se limita por organización y, cuando corresponda, sucursal, módulo o recurso.
- Las excepciones operativas requieren permisos específicos.
- La organización se obtiene del contexto autenticado, nunca se confía únicamente en el identificador enviado por el frontend.
- Los registros de auditoría relevantes deben conservar actor, fecha, entidad, acción, resultado y contexto.

### Experiencia de carga
- Formularios progresivos con opciones de carga rápida y completa.
- Valores predeterminados editables y autocompletado.
- Cálculos automáticos y reutilización de datos existentes.
- Campos condicionales según la operación.
- Datos opcionales no deben bloquear una operación cuando no sean necesarios.
- Validaciones claras, borradores y recuperación ante errores.

### Automatizaciones
Se admiten alertas, vencimientos, liberación de reservas, sugerencias de reposición, notificaciones, importaciones, conciliaciones y procesos asincrónicos. Las automatizaciones no deben ejecutar operaciones económicas o ajustes críticos sin las autorizaciones correspondientes.

## 13. Matriz de propiedad funcional

| Dominio | Propietario |
|---|---|
| Productos, variantes, presentaciones y precios | Catálogo |
| Existencias, reservas y movimientos | Inventario |
| Proveedores, órdenes y recepciones | Compras |
| Pedidos y ventas | Ventas |
| Clientes comerciales y cuenta corriente | Clientes |
| Efectivo físico y turnos | Caja |
| Transacciones, liquidaciones y reembolsos | Pagos |
| Gastos, obligaciones y consolidación financiera | Finanzas |
| Indicadores y consultas consolidadas | Reportes |
| Configuración funcional y permisos | Administración |
| Identidad, organizaciones y membresías globales | Veltrix Platform |

Ningún dato debe tener dos propietarios funcionales ni dos flujos independientes de modificación.

## 14. Pendientes que requieren definición posterior

No deben resolverse mediante supuestos durante la implementación:

1. Regla determinista de prioridad cuando coinciden varias listas de precios.
2. Tratamiento de cambios en equivalencias de presentaciones cuando existen reservas u operaciones en curso.
3. Alcance de facturación fiscal y requisitos impositivos.
4. Contratos e integraciones concretas disponibles con proveedores de pago.
5. Reglas definitivas de valoración de inventario y tratamiento fiscal según el mercado de implementación.

Los contratos técnicos con Veltrix Platform se especifican en el documento de integración y arquitectura, sin inventar endpoints ni capacidades que todavía no estén confirmados.
