# Documento 04 — UX/UI integral
**Producto:** Veltrix One · Commerce  
**Estado:** Consolidado para el paquete de desarrollo

## 1. Dirección de diseño

Commerce debe tener una identidad visual propia dentro de Veltrix, claramente diferenciada de CRM.

**Concepto visual:** Modern Retail Operations.

La interfaz debe transmitir agilidad, claridad, control operativo y modernidad. Debe sentirse como una plataforma profesional diseñada para gestionar un comercio real, no como un dashboard SaaS genérico.

La innovación visual es bienvenida cuando aporta valor funcional o mejora la experiencia. No debe forzarse ni perjudicar la usabilidad.

## 2. Identidad visual

### Paleta principal

**Tema claro**
- Fondo principal: `#F5F7F6`
- Superficies: `#FFFFFF`
- Texto principal: `#17231D`
- Bordes: `#E2E9E4`
- Verde principal: `#00C978`
- Verde profundo: `#087F58`
- Ámbar: `#F2A93B`
- Azul: `#3979D8`

**Tema oscuro**
- Fondo principal: `#111714`
- Superficies: `#1B2420`
- Texto principal: `#F0F5F1`
- Bordes: `#344139`

Los colores de estado deben mantener una semántica consistente y accesible. No depender exclusivamente del color para comunicar información.

### Tipografía y elementos
- Tipografía: Inter.
- Números tabulares para importes, cantidades y códigos.
- Iconografía Lucide.
- Bordes redondeados de aproximadamente 8–12 px.
- Sombras sutiles.
- Animaciones breves y funcionales.
- Foco visible y estados interactivos claros.

## 3. Temas

Implementar:
- Tema claro.
- Tema oscuro.
- Tema automático según el sistema.

La preferencia debe ser individual por usuario y mantenerse entre sesiones.

Ambos temas deben estar diseñados de forma completa, no limitarse a invertir colores.

## 4. Navegación

La estructura principal contempla una navegación lateral agrupada:

**General**
- Inicio.
- Notificaciones.

**Comercial**
- Ventas.
- POS.
- Clientes.
- Catálogo.

**Operaciones**
- Inventario.
- Compras.
- Caja.
- Pagos.

**Gestión**
- Reportes.
- Finanzas.

**Configuración**
- Administración.

Debe incluir selector de organización y sucursal cuando corresponda.

La navegación debe permitir identificar rápidamente el área de trabajo y evitar una jerarquía innecesariamente profunda.

El POS debe disponer de una experiencia independiente del panel administrativo, optimizada para la operación de venta.

## 5. Estructura de pantallas

Cada pantalla debe diseñarse según su función, evitando imponer una plantilla idéntica a todos los módulos.

Patrones generales:
- Encabezado contextual con título y acciones principales.
- Métricas cuando aporten información útil.
- Búsqueda y filtros relevantes.
- Contenido principal priorizado.
- Panel lateral de detalle cuando resulte más eficiente que navegar a otra pantalla.
- Acciones visibles y jerarquizadas.

Las tablas deben priorizar densidad informativa, legibilidad y velocidad de operación.

Las fichas de clientes y proveedores deben facilitar la consulta de información relacionada e historial.

## 6. Formularios y carga de datos

Aplicar el criterio de simplificación transversal:

- Alta rápida y carga completa cuando corresponda.
- Formularios progresivos.
- Autocompletado y reutilización de información.
- Valores predeterminados editables.
- Cálculos automáticos.
- Campos condicionales según el contexto.
- Datos opcionales que no bloqueen operaciones innecesariamente.
- Validaciones claras y cercanas al campo correspondiente.
- Borradores y recuperación ante errores.

El usuario no debe ingresar dos veces la misma información ni completar datos que el sistema puede obtener o calcular.

La simplificación no debe ocultar datos críticos de stock, dinero, permisos o integridad.

## 7. Tablas y listados

Los listados operativos deben contemplar, según corresponda:

- Búsqueda.
- Filtros combinables.
- Ordenamiento.
- Paginación.
- Columnas configurables.
- Acciones por registro.
- Acciones masivas autorizadas.
- Exportación.
- Estados visuales claros.

Priorizar la consulta y ejecución rápida de tareas frecuentes.

## 8. Experiencia POS

El POS es una de las experiencias centrales de Commerce y requiere diseño específico.

Debe optimizarse para:
- Teclado.
- Lectores de códigos de barras.
- Pantallas táctiles.
- Tablets.
- Operación rápida y repetitiva.

Distribución funcional sugerida:
- Búsqueda y selección de productos.
- Acceso rápido a categorías.
- Carrito y edición de cantidades.
- Cliente y condiciones comerciales.
- Descuentos y promociones.
- Suspensión y recuperación de operaciones.
- Medios de pago.
- Total, saldo y confirmación.

La información crítica debe permanecer visible durante la operación. El cobro debe tener un flujo claro, rápido y difícil de ejecutar accidentalmente.

## 9. Estados de interfaz

Todos los módulos deben contemplar:

- Carga.
- Vacío inicial.
- Sin resultados.
- Error recuperable.
- Error que requiere intervención.
- Operación exitosa.
- Operación pendiente.
- Acceso denegado.
- Datos desactualizados cuando corresponda.

Los mensajes deben explicar qué ocurrió y qué puede hacer el usuario.

Las acciones económicas o de inventario deben comunicar claramente cuándo una operación está pendiente y cuándo quedó confirmada.

## 10. Diseño responsive

Prioridad de diseño:

**Escritorio**
- Experiencia administrativa completa.
- Tablas, reportes y gestión detallada.

**Tablet**
- POS.
- Ventas.
- Inventario.
- Operaciones de sucursal.

**Móvil**
- Consultas.
- Alertas.
- Seguimiento de operaciones.
- Tareas y acciones autorizadas.

No se debe limitar la adaptación a reducir el ancho de los elementos. Cada resolución debe conservar una experiencia usable.

## 11. Accesibilidad

- Navegación mediante teclado.
- Foco visible.
- Contraste adecuado.
- Etiquetas y ayudas comprensibles.
- Jerarquía visual consistente.
- Estados que no dependan exclusivamente del color.
- Áreas táctiles adecuadas.
- Diálogos y formularios accesibles.

## 12. Sistema de componentes

Crear un sistema visual reutilizable para mantener consistencia sin limitar las necesidades particulares de cada módulo.

Debe contemplar:
- Botones y acciones.
- Campos y controles.
- Tablas y listados.
- Diálogos y paneles laterales.
- Menús y navegación.
- Badges y estados.
- Tarjetas y métricas.
- Notificaciones y mensajes.
- Componentes de carga y estados vacíos.

Las acciones principales y secundarias deben distinguirse claramente.

Los botones secundarios deben utilizar superficies neutras y legibles, evitando fondos negros sólidos como solución genérica. En tema claro, utilizar como referencia un gris muy claro (`#F0F2F1`) con texto e iconos oscuros; en tema oscuro, una superficie grafito.

No crear componentes genéricos innecesariamente complejos ni forzar el mismo patrón visual en contextos diferentes.

## 13. Criterios de calidad visual y funcional

Toda pantalla debe cumplir estos principios:

1. Priorizar las tareas frecuentes.
2. Mostrar la información necesaria sin saturar.
3. Reducir pasos y carga manual.
4. Mantener consistencia entre módulos.
5. Diferenciar visualmente acciones críticas.
6. Evitar confirmaciones innecesarias, pero proteger operaciones irreversibles.
7. Conservar trazabilidad y claridad de estados.
8. Mantener personalidad visual propia de Commerce.
9. No sacrificar funcionalidad por estética.
10. Evitar soluciones visuales genéricas cuando exista una alternativa más clara y útil.

## 14. Criterio de implementación

Este documento define la dirección de diseño y los patrones generales, no los mockups definitivos de todas las pantallas.

Durante la implementación, Claude Code deberá:
- Inspeccionar los componentes y estilos existentes antes de modificarlos.
- Reutilizar componentes cuando resulte conveniente.
- Respetar la identidad visual definida.
- Diseñar cada módulo según sus necesidades operativas.
- Evitar cambios visuales aislados que generen inconsistencias.
- Mantener responsive, accesibilidad y estados de interfaz.
- No introducir librerías o dependencias sin una necesidad concreta.

El resultado debe ser una experiencia coherente, moderna y distintiva, orientada a la operación cotidiana de comercios minoristas.
