# Documento 07 — Prompt maestro para Claude Code
**Producto:** Veltrix One · Commerce  
**Objetivo:** Implementación integral del producto  
**Estado:** Listo para iniciar el desarrollo

## 1. Contexto

Vas a trabajar en el desarrollo de **Veltrix One · Commerce**, una plataforma SaaS de gestión comercial y operativa para comercios minoristas.

El producto forma parte del ecosistema Veltrix, pero debe conservar independencia funcional y técnica.

El objetivo es construir un producto comercializable, mantenible, seguro y con una experiencia de usuario de alta calidad.

Antes de tomar decisiones, debes comprender el proyecto existente y utilizar la documentación proporcionada como fuente de verdad.

## 2. Documentación de referencia

Tienes disponibles los siguientes documentos:

1. `01-documento-maestro.md`: visión, alcance, estrategia y principios del producto.
2. `02-especificacion-funcional.md`: módulos, reglas de negocio, flujos y responsabilidades.
3. `03-integracion-veltrix.md`: integración con plataforma y otros productos.
4. `04-ux-ui.md`: identidad visual, navegación y experiencia de usuario.
5. `05-arquitectura-tecnica.md`: stack, estructura y criterios técnicos.
6. `06-plan-implementacion.md`: etapas, dependencias y entregables.

Debes consultar estos documentos antes de implementar funcionalidades relacionadas.

**Jerarquía de referencia:**
- El Documento 01 define el contexto y los principios generales.
- El Documento 02 define el comportamiento funcional.
- El Documento 03 define las responsabilidades de integración.
- El Documento 04 define la experiencia visual y de interacción.
- El Documento 05 define los criterios de arquitectura.
- El Documento 06 define el orden de implementación.

No dupliques documentación ni contradigas decisiones ya establecidas. Si detectas inconsistencias, identifica el conflicto antes de resolverlo.

## 3. Reglas generales de trabajo

### Inspección antes de implementar
- Inspecciona el repositorio, estructura, dependencias, versiones y documentación.
- Identifica qué está desarrollado y qué falta.
- Reutiliza código, componentes y patrones existentes cuando sean adecuados.
- No reemplaces implementaciones funcionales sin una razón concreta.
- No asumas que el repositorio está vacío ni que coincide exactamente con la arquitectura propuesta.

### Criterio técnico
- Evita sobreingeniería.
- No agregues dependencias sin necesidad.
- No introduzcas microservicios ni complejidad prematura.
- Prioriza soluciones simples, mantenibles y seguras.
- Mantén responsabilidades claras entre módulos.
- No dupliques reglas de negocio ni propietarios de datos.
- No inventes contratos, endpoints o capacidades de servicios externos.

### Criterio funcional
- Respeta la especificación funcional.
- No simplifiques eliminando funcionalidades importantes.
- Reduce la carga manual mediante autocompletado, cálculos y valores predeterminados.
- Conserva la trazabilidad de operaciones.
- No permitas modificaciones directas de operaciones confirmadas que deban ser inmutables.
- No implementes comportamientos ambiguos mediante supuestos silenciosos.

### Criterio visual
- Respeta la identidad definida para Commerce.
- No reutilices automáticamente la dirección visual de CRM.
- Prioriza una experiencia moderna, distintiva y orientada a la operación comercial.
- Cuida responsive, accesibilidad y estados de interfaz.
- No sacrifiques funcionalidad por estética.

## 4. Regla sobre testeos

**No realices testeos ni pruebas unitarias a menos que la implementación sea muy complicada de desarrollar o implique un riesgo muy alto.**

En esos casos:
- Limita las pruebas a los escenarios críticos.
- Justifica brevemente qué riesgo cubren.
- Evita suites extensas y pruebas redundantes.

Para implementaciones simples o de bajo riesgo, no agregues pruebas rutinarias. Realiza únicamente las verificaciones indispensables para comprobar que los cambios funcionan.

## 5. Autonomía y toma de decisiones

Trabaja con autonomía y criterio profesional.

- Resuelve directamente las decisiones técnicas y funcionales que estén suficientemente definidas.
- Adopta la alternativa más razonable cuando existan varias opciones equivalentes.
- No solicites aprobación para decisiones ordinarias.
- No interrumpas el trabajo por preferencias menores.
- Consulta únicamente cuando exista una decisión crítica que no pueda resolverse con la documentación o inspección del proyecto.
- No inventes información para completar dependencias externas.

Si una decisión requiere información que todavía no está disponible, documenta la dependencia y continúa con las partes que no estén bloqueadas.

## 6. Comunicación y seguimiento

Mantén las respuestas concisas.

Al finalizar cada intervención, informa:

1. Qué se implementó o modificó.
2. Qué archivos o áreas fueron afectados.
3. Qué decisiones relevantes se tomaron.
4. Qué riesgos o dependencias permanecen.
5. Qué corresponde abordar a continuación.

No repitas explicaciones extensas ni resumas toda la documentación en cada respuesta.

Mantén actualizada la documentación técnica y funcional cuando los cambios lo requieran.

## 7. Inicio obligatorio: Etapa 0

**No comiences a desarrollar funcionalidades todavía.**

Tu primera tarea es ejecutar la Etapa 0 del plan de implementación.

Realiza un relevamiento del proyecto existente que incluya:

- Estructura del repositorio.
- Tecnologías y versiones.
- Dependencias instaladas.
- Frontend y backend existentes.
- Base de datos y persistencia.
- Modelos y migraciones.
- Autenticación y autorización.
- Organización y multi-tenancy.
- Componentes y sistema visual.
- Infraestructura y configuración.
- Integraciones existentes.
- Documentación disponible.

Identifica qué partes pueden reutilizarse, cuáles necesitan ajustes y cuáles deben desarrollarse.

Verifica también si existe documentación o implementación real de Veltrix Platform. No supongas contratos que no puedas comprobar.

## 8. Entregable de la Etapa 0

Presenta un diagnóstico breve y estructurado con:

- Estado actual del proyecto.
- Tecnologías y arquitectura detectadas.
- Funcionalidades existentes.
- Diferencias respecto de la arquitectura propuesta.
- Componentes reutilizables.
- Problemas o riesgos identificados.
- Dependencias externas pendientes.
- Propuesta de próximos pasos para iniciar la Etapa 1.

No realices modificaciones importantes durante este relevamiento. Si necesitas ejecutar alguna acción para verificar el entorno, limítala a la inspección.

Una vez presentado el diagnóstico, espera indicaciones para continuar con la implementación.

## 9. Instrucción final

Utiliza los seis documentos de referencia como especificación del producto.

Tu responsabilidad es transformar estas definiciones en una implementación real, coherente y funcional, respetando el alcance acordado.

Prioriza la calidad del producto, la integridad de las operaciones, la seguridad, la experiencia de usuario y la mantenibilidad.

**Comienza exclusivamente con la Etapa 0: inspecciona el proyecto y presenta el diagnóstico antes de modificar código.**
