# Documento 10 — Validación de los contratos con Veltrix Platform

> **Para qué sirve.** Este documento sirve para la sesión de validación con el equipo de Veltrix Platform. Para cada contrato explica qué supone hoy Commerce, cómo se comprueba, qué hay que preguntar y qué cambia en el código si la respuesta es distinta. Ningún contrato está validado todavía. En desarrollo los simula `tools/dev-platform`. Hasta cerrar esta validación, producción no arranca (`D95`).

## 1. Numeración común con el CRM

Commerce usa la **misma lista de contratos que el CRM** ([Veltrix One CRM, `docs/integracion-plataforma.md` §3](../../Veltrix%20One%20CRM/docs/integracion-plataforma.md)). Los dos productos se integran con la misma plataforma, así que conviene validarlos juntos, en una sola sesión. Los comentarios del código de Commerce ya usaban esta numeración. La tabla de la Etapa 9 (08 §28) usaba otra y quedó corregida con la equivalencia que se ve abajo.

| ID | Contrato | Numeración anterior en 08 §28 |
|---|---|---|
| C01 | Autenticación OIDC/OAuth 2.0 | C01 |
| C02 | Organizaciones | C03 |
| C03 | Directorio de usuarios | parte de C01 y C02 |
| C04 | Habilitaciones y límites | C04 |
| C05 | Roles globales | parte de C01 |
| C06 | Sesiones y revocación | — |
| C07 | Seguridad de acceso | — |
| C08 | Transporte de eventos de plataforma | C02 y C06 |
| C09 | Servicio a servicio entre productos | C05, C09 y C10 |
| C10 | Otros servicios compartidos | C07 y C08 |
| C11 | Clientes de API externos (sólo el CRM) | No aplica: Commerce sólo admite apps de Veltrix (`D87`) |

## 2. Cómo se valida

1. **Preparar staging de la plataforma.** La plataforma tiene que dar:
   - una organización de prueba con Commerce habilitado;
   - una persona con rol global de dueño y otra sin rol global;
   - un cliente web confidencial con `redirect_uri` `https://<commerce-web>/auth/callback` y `backchannel_logout_uri` `https://<commerce-web>/auth/backchannel-logout`;
   - un cliente de servicio para el CRM en esa organización;
   - el secreto de los eventos;
   - las credenciales con las que Commerce lee el directorio.
2. **Responder las preguntas** de cada contrato (§4) en la sesión con el equipo de plataforma. Las respuestas se anotan en este documento y la columna «Estado» de §3 pasa a «Validado» o «Difiere».
3. **Correr el verificador** contra staging y guardar la salida como evidencia (§5).
4. **Implementar el adaptador `veltrix`** sólo en los puntos de cambio indicados (§6), y alinear `tools/dev-platform` con el contrato real para que desarrollo siga representándolo.
5. **Recorrido de aceptación en staging** (§7). Cuando pasa entero, se levanta el bloqueo de `DEPLOY_ENV=production` para `PLATFORM_ADAPTER=veltrix`.

## 3. Resumen

| ID | Lo que Commerce supone hoy | Cómo se comprueba | Bloquea producción | Estado |
|---|---|---|---|---|
| C01 | Code + PKCE, access token JWT con `org_id` | Verificador + recorrido | Sí | Simulado |
| C02 | `GET /organizations/{id}` y eventos del ciclo de vida | Recorrido | Sí | Simulado |
| C03 | Lista paginada de miembros con acceso a Commerce | Recorrido | Sí | Simulado |
| C04 | `enabled`, `plan`, `features[]`, `limits{}` por producto | Recorrido | Sí | Simulado; claves a confirmar |
| C05 | Roles globales `owner` y `admin` | Preguntas + recorrido | Sí | Simulado |
| C06 | Back-Channel Logout con `sid` | Verificador + recorrido | Sí | Simulado |
| C07 | Reporte de eventos de seguridad | Preguntas | No: se registran en el log propio | Sin contrato |
| C08 | Webhook firmado HMAC, al menos una vez | Verificador + recorrido | Sí | Simulado |
| C09 | Tokens `client_credentials` de otras apps, webhooks propios | Verificador + recorrido | Sólo las integraciones | Simulado |
| C10 | Archivos, correo y notificaciones propios | Preguntas | No | Sin contrato |

## 4. Contratos

Cada contrato sigue el mismo orden: **uso**, **lo que se supone** (la forma exacta que implementa el adaptador de desarrollo), **preguntas**, **si difiere** (dónde se cambia) y **aceptación**.

### C01 · Autenticación OIDC/OAuth 2.0

**Uso.** El BFF de la web inicia la sesión de las personas, y la API valida cada pedido con el access token.

**Lo que se supone**
- **Descubrimiento:** `{OIDC_ISSUER}/.well-known/openid-configuration` con `issuer` idéntico a `OIDC_ISSUER`, `jwks_uri`, `authorization_endpoint`, `token_endpoint` y `end_session_endpoint`.
- **Web** ([apps/web/src/lib/oidc.ts](../apps/web/src/lib/oidc.ts)):
  - Authorization Code con PKCE `S256`, como cliente confidencial con `client_secret_basic`;
  - scopes `openid profile email offline_access commerce.api`;
  - para cambiar de organización se fuerza `prompt=login`;
  - el refresh token rota: se usa una sola vez, con bloqueo;
  - el cierre de sesión usa `end_session` con `id_token_hint` y `post_logout_redirect_uri`.
- **API** ([oidc-identity-provider.ts](../apps/api/src/modules/platform/identity/oidc-identity-provider.ts)): acepta un access token **JWT**. Verifica:
  - la firma con la JWKS, que se cachea 10 min y admite rotación;
  - `iss`, y `aud` = `OIDC_AUDIENCE`;
  - el algoritmo, que debe ser RS256, PS256, ES256 o EdDSA;
  - `sub`, `exp` e `iat` obligatorios, con 30 s de tolerancia.
- **Claims** ([claims.ts](../apps/api/src/modules/platform/identity/claims.ts)), con nombres conceptuales:

| Claim | Uso | Si falta |
|---|---|---|
| `org_id` | Organización activa | 403 `organization_required` |
| `product_access` (lista que incluye `commerce`) | Acceso rápido a Commerce | Se consulta el directorio (C03) |
| `platform_roles` | Sólo informativo | Los roles se leen del directorio (C05) |
| `amr` | Evidencia de 2FA | Se guarda; hoy no se exige |
| `name`, `email`, `locale`, `zoneinfo`, `picture` | Perfil al crear el miembro en su primer ingreso | Se toman del directorio |

**Preguntas**
1. ¿La organización activa viaja en el token? ¿Cómo se elige y cómo se cambia (`prompt`, un parámetro de login, *token exchange*)?
2. ¿El access token es JWT? Si es opaco, Commerce necesita introspección, y eso suma latencia y una dependencia en cada pedido.
3. ¿La audiencia es por producto? ¿Hace falta un indicador de recurso (RFC 8707; el simulador usa `urn:veltrix:commerce`)? ¿Cómo se llama el scope de la API de Commerce? El simulador no lo declara en `scopes_supported`.
4. ¿Cuánto duran el access token y el refresh token? ¿El refresh rota?
5. ¿Se puede pedir *step-up* (2FA reciente) para acciones sensibles?

**Si difiere.** Los nombres de los claims se cambian en `CLAIMS` de `claims.ts`, que es el único lugar donde están. Los scopes, en `lib/oidc.ts`. Si el token es opaco, se agrega un verificador por introspección detrás de `IdentityProvider`.

**Aceptación.**
- El verificador no informa fallas con un token de persona de staging.
- Se puede ingresar, cambiar de organización y salir.
- La sesión sigue activa después de que vence el access token (refresh).

### C02 · Organizaciones

**Uso.** Commerce mantiene un espejo de la organización, crea la estructura inicial y bloquea el acceso según su estado.

**Lo que se supone** ([organization-sync.service.ts](../apps/api/src/modules/platform/tenancy/organization-sync.service.ts)):
- `GET /organizations/{orgId}` devuelve `{ id, name, status: active|suspended|deleted, locale?, timezone? }`, y un 404 si la organización no existe.
- El id es opaco y estable; Commerce lo guarda como texto.
- El estado efectivo combina la organización con C04:
  - `deleted` → `organization_unavailable`;
  - `suspended` → `organization_suspended`;
  - sin habilitación → `product_not_enabled`;
  - en los demás casos queda activa.
- La organización se aprovisiona la primera vez que está activa, con sucursal y depósito.
- Los eventos que dispara son `product.enabled`, `product.disabled`, `organization.updated`, `organization.suspended`, `organization.reactivated` y `organization.deleted`. Commerce vuelve a leer el estado y no confía en `data`.

**Preguntas**
1. ¿El formato del id es estable?
2. ¿Existe una suspensión parcial, por ejemplo en sólo lectura por mora?
3. ¿Cuál es la política de retención después de `deleted` o `product.disabled`? Hoy Commerce conserva todo y no purga (`P08`).
4. ¿La plataforma informa país, moneda o datos fiscales? Commerce los pide en sus datos del comercio.

**Si difiere.** Sólo cambia el adaptador `veltrix`, que implementa `OrganizationDirectory` en [ports.ts](../apps/api/src/modules/platform/ports.ts).

**Aceptación.**
- Al habilitar Commerce en staging se crea la organización con su estructura inicial.
- Al suspenderla, la API responde `organization_suspended` en 30 s como máximo (caché).
- Al reactivarla, vuelve a operar.

### C03 · Directorio de usuarios

**Uso.** Commerce mantiene un espejo de los miembros. Nunca borra un miembro: le cambia el estado. Lo crea en su primer ingreso y lo reconcilia cada 6 h (`MEMBER_RECONCILE_EVERY_MS`).

**Lo que se supone** ([dev-platform.client.ts](../apps/api/src/modules/platform/adapters/dev/dev-platform.client.ts)):
- `GET /organizations/{orgId}/members?product=commerce&cursor=` devuelve `{ items, nextCursor }`.
- `GET /organizations/{orgId}/members/{userId}?product=commerce` devuelve un miembro, o 404 si no lo es.
- Cada miembro tiene `{ userId, displayName, email, avatarUrl?, locale?, timezone?, status: active|deactivated, platformRoles[], commerceAccess }`.
- Un 404 en la lista significa que la organización no existe. Una lista vacía nunca da de baja a todos.
- Los eventos que dispara son `membership.added|updated|removed`, `user.updated|deactivated` y `product_access.granted|revoked`.
- **Autenticación de Commerce ante la plataforma:** hoy es la API key `x-api-key` del simulador. Se espera que la real sea `client_credentials` con alcances mínimos.

**Preguntas**
1. ¿Cómo se autentica Commerce para leer el directorio? ¿Qué credencial y qué alcance usa?
2. ¿Cuál es la paginación y el tamaño de página? ¿Hay límites de pedidos?
3. ¿Qué datos de perfil se exponen? ¿El idioma y la zona horaria son del usuario o de la membresía?
4. ¿Hay un enlace a la pantalla de invitaciones de la plataforma con Commerce ya elegido?

**Si difiere.** Cambia el adaptador `veltrix`, que implementa `UserDirectory`. Las variables `PLATFORM_DIRECTORY_URL` y `PLATFORM_API_KEY` se reemplazan por las credenciales reales.

**Aceptación.**
- Una persona nueva con acceso a Commerce aparece en Usuarios sin rol.
- Al quitarle el acceso pasa a «sin acceso» y conserva su historia.
- Después de la reconciliación, los dos lados coinciden.

### C04 · Habilitaciones y límites

**Uso.** Determinan si la organización tiene Commerce, qué plan tiene y qué límites aplican.

**Lo que se supone:**
- `GET /organizations/{orgId}/entitlements?product=commerce` devuelve `{ enabled, plan, features: string[], limits: Record<string, number> }`. Un 404 significa que no está habilitado.
- Se aplican dos límites (`D90`):
  - `commerce.seats`: miembros activos con rol;
  - `commerce.branches`: sucursales activas.
- Si un límite no está informado, no se limita. Al superarlo, la API responde 409 `plan_limit_reached`.
- Las funcionalidades (`features`) ya se pueden exigir por permiso, pero hoy ningún permiso depende de una.
- Dispara el evento `entitlements.changed`.

**Preguntas**
1. ¿Cuál es el catálogo real de claves? ¿Los puestos son por producto o globales?
2. **Hay una divergencia:** Commerce espera `features` como lista; el CRM propone un objeto. ¿Cuál es la forma real?
3. Si un límite baja por debajo del uso actual: Commerce bloquea las altas y no toca lo existente. ¿La plataforma espera lo mismo?
4. ¿Qué pasa en caso de mora?

**Si difiere.** La forma se normaliza en el adaptador. Las claves están en [plan-limits.ts](../apps/api/src/core/entitlements/plan-limits.ts).

**Aceptación.**
- Con el límite de puestos o sucursales alcanzado en staging, el alta siguiente se rechaza.
- Al subir el límite, se permite en 30 s como máximo.

### C05 · Roles globales

**Uso.**
- Quien tiene un rol de dueño (`PLATFORM_OWNER_ROLES`, hoy `owner`) recibe «Administrador de Commerce» al aprovisionarse la organización.
- Quien tiene un rol de administración (`PLATFORM_ADMIN_ROLES`, hoy `owner,admin`) puede recuperar la administración si no queda nadie con ese rol.
- Los roles globales no dan acceso a los datos de Commerce.
- Este comportamiento se heredó del CRM: en el código figura como `D38` y `D37`, que son ids **del CRM**. En el doc 08 de Commerce esos mismos ids son decisiones de Compras.

**Lo que se supone.** Los roles se leen de `platformRoles` en el directorio (C03), no del token.

**Preguntas**
1. ¿Cómo se llaman los roles globales?
2. ¿La plataforma informa quién habilitó el producto?
3. ¿La consola de la plataforma va a asignar roles de producto?

**Si difiere.** Sólo cambian las variables de entorno.

**Aceptación.** En una organización nueva, el dueño entra como administrador y la persona sin rol global no ve datos.

### C06 · Sesiones y revocación

**Uso.** Cerrar en segundos las sesiones del BFF cuando la plataforma revoca una sesión o un usuario.

**Lo que se supone** ([backchannel-logout/route.ts](../apps/web/src/app/auth/backchannel-logout/route.ts)):
- OIDC Back-Channel Logout con un `logout_token` que trae `sid` o `sub`. El BFF verifica:
  - la firma;
  - `iss`, y `aud` = cliente web;
  - una antigüedad de 5 min como máximo;
  - el claim `events`, y que no traiga `nonce`.
- El `id_token` trae `sid`.
- La baja de un usuario también llega por C08 (`user.deactivated`, `product_access.revoked`).

**Riesgo.** La API no consulta la revocación en cada pedido. Un access token ya emitido sigue valiendo hasta que vence, y por eso importa su duración (C01, pregunta 4).

**Preguntas**
1. ¿Hay Back-Channel Logout, un evento firmado o introspección?
2. ¿En cuánto tiempo se revoca? La propuesta es 60 s como máximo.

**Si difiere.** Con un evento en lugar de un `logout_token`, se agrega su manejo en C08. Con introspección, se consulta al refrescar el token, en `lib/session.ts`.

**Aceptación.** Al revocar la sesión en staging, la web pide un ingreso nuevo en 60 s como máximo.

### C07 · Seguridad de acceso

**Uso.** Commerce reporta sus propios eventos de seguridad. Hoy el único es `commerce.access_denied_repeatedly`, que se envía con la organización, el usuario y la fecha. También muestra la auditoría de seguridad propia.

**Lo que se supone.** El puerto `SecurityEventGateway` existe, pero el adaptador de desarrollo sólo escribe en el log. Nunca interrumpe la operación que dispara el evento.

**Preguntas**
1. ¿Hay un endpoint para reportar eventos de seguridad?
2. ¿Las restricciones por IP las aplica la plataforma al ingresar, o cada producto en cada pedido? Hoy Commerce no controla IP.
3. ¿Los productos pueden consultar los intentos de ingreso?

**Si difiere.** Cambia el adaptador `veltrix`, que implementa `SecurityEventGateway`.

**Aceptación.** No bloquea producción: sin contrato, el evento queda en el log y en la auditoría de Commerce.

### C08 · Transporte de eventos de plataforma

**Uso.** Recibe los eventos de C02, C03 y C04.

**Lo que se supone** ([platform-events.controller.ts](../apps/api/src/modules/platform/events/platform-events.controller.ts), [platform-events.ts](../packages/contracts/src/platform-events.ts)):
- Llegan por `POST {API}/api/v1/integrations/platform/events`.
- Encabezado `x-veltrix-signature: t=<unix>,v1=<hex>`, con HMAC-SHA256 del secreto sobre `"<t>.<cuerpo crudo>"`:
  - admite varias `v1` para rotar el secreto;
  - tolera ±300 s de diferencia.
- Sobre: `{ id, type, specVersion: '1', occurredAt (ISO), organizationId, product?, userId?, data }`.
- Respuestas:
  - 202 aceptado;
  - 200 duplicado (mismo `id` ya procesado);
  - 401 firma inválida;
  - 400 sobre inválido.
- El evento se procesa aparte, con reintentos. Se deduplica por `id`, el orden no importa (se vuelve a leer el estado) y un tipo desconocido se ignora.
- Los 14 tipos están en `PlatformEventType`.

**Preguntas**
1. ¿Webhook o bus administrado?
2. ¿Cuál es la política de reintentos? ¿Se puede reenviar desde una fecha (*replay*)?
3. ¿La firma es HMAC o JWS? ¿Cómo se llama el encabezado? ¿Cómo se rota el secreto?
4. ¿Cuáles son los nombres reales de los tipos?
5. ¿Desde qué IP se envían los eventos, si se pueden restringir?

**Si difiere.** El encabezado y la tolerancia están en `platform-events.ts`, la firma en [signature.ts](../apps/api/src/modules/platform/events/signature.ts) y los tipos en `PlatformEventType` y [platform-event-receiver.ts](../apps/api/src/modules/platform/events/platform-event-receiver.ts).

**Aceptación.**
- El verificador valida la firma y el sobre de un evento real capturado en staging.
- Cada acción de §7 se refleja en Commerce en 1 min como máximo.
- La consola de eventos no muestra fallas.

### C09 · Servicio a servicio entre productos

**Uso.** Otras apps de Veltrix, empezando por el CRM, llaman a la API de integración (`D85`–`D87`). Commerce les avisa de sus cambios por webhooks (`D88`).

**Lo que se supone**
- **Token entrante:** se obtiene con `client_credentials` y es un JWT con el perfil de RFC 9068. Usa la misma JWKS, `iss` y `aud` que C01.
  - Trae `sub` = `client_id`, `client_id`, `org_id` y `scope`, sin `sid`.
  - Commerce lo reconoce como servicio cuando `client_id` es igual a `sub` y no hay `sid`. Busca el `client_id` entre los clientes que la organización registró en Commerce.
  - El `scope` del token no se usa: rigen los alcances del registro en Commerce, limitados además por el rol de su cuenta técnica.
  - Commerce no guarda secretos de las apps.
- **Webhooks salientes:**
  - sobre de Commerce `{ id, type, specVersion: '1', occurredAt, organizationId, source: 'commerce', correlationId, data: { object, id, … } }`;
  - firma `veltrix-signature: t=…,v1=…` (HMAC-SHA256) y `x-correlation-id`.
- **Flujos con el CRM:** catálogo, cotización, clientes, ventas y borradores por `/api/v1/integration`. El CRM debe adoptarlos en su E6.

**Preguntas**
1. ¿El token es por organización (un `org_id` por token) o por varias?
2. ¿Cómo se registra el `client_id` de una app y quién lo hace?
3. ¿La audiencia es la de Commerce, la misma de C01?
4. ¿Qué significan los `scope`?
5. ¿Hay un evento cuando la plataforma revoca un cliente?
6. **Hay una inconsistencia en la familia:** los eventos entrantes usan `x-veltrix-signature` y los webhooks de Commerce `veltrix-signature`. ¿La plataforma define un formato común de eventos y de firma entre apps?

**Si difiere.** La detección del token de servicio está en `claims.ts` y el registro en [client-auth.ts](../apps/api/src/modules/platform/integration/client-auth.ts). El formato de los webhooks está en `IntegrationEnvelopeSchema` ([integrations.ts](../packages/contracts/src/integrations.ts)). Cambiar el encabezado saliente rompe a los consumidores: se publica con `specVersion` nuevo y se mantienen los dos durante una transición.

**Aceptación.**
- El verificador no informa fallas con un token de servicio de staging.
- El CRM de staging cotiza y crea un borrador.
- Al revocar el cliente en Commerce, el acceso se corta en 30 s como máximo.

### C10 · Otros servicios compartidos

| Necesidad | Hoy en Commerce | Pregunta |
|---|---|---|
| Archivos | Almacenamiento S3 propio con URL firmadas y antivirus (`D91`) | ¿Habrá un servicio de archivos compartido? |
| Correo y notificaciones (DP08) | Notificaciones propias y correo SMTP propio (`D91`) | ¿Habrá un servicio común de correo o push? |
| Selector de productos y menú de cuenta (DP09) | No hay | ¿Hay un componente o una API? |
| Marca y datos legales (DP10) | Datos del comercio propios | ¿La plataforma es la fuente? |
| Identidad global y compartición (DP15, DP18) | Adaptadores nulos: no se comparte nada | ¿Hay fecha? |

No bloquea producción: todo funciona con lo propio. Si aparece un servicio compartido, sólo se reemplaza el adaptador.

## 5. Verificador

`pnpm --filter @commerce/api ops:platform-check` (con la API compilada). Comprueba contra la plataforma configurada en `OIDC_ISSUER` y `OIDC_AUDIENCE`:
- **C01:** descubrimiento, emisor, PKCE, tipos de autorización, autenticación del cliente, scopes, cierre de sesión y JWKS.
- **C06:** Back-Channel Logout.
- **Con un token de persona** (`CHECK_USER_TOKEN` o `CHECK_USER_TOKEN_FILE`): lo verifica con los mismos criterios que la API y aplica el mismo mapeo de claims. Informa qué entendería Commerce: organización, acceso, roles y perfil.
- **Con un token de servicio** (`CHECK_SERVICE_TOKEN`, o `CHECK_SERVICE_CLIENT_ID` y `CHECK_SERVICE_CLIENT_SECRET`, con `CHECK_SERVICE_SCOPE` y `CHECK_SERVICE_RESOURCE` opcionales): verifica que Commerce lo reconozca como servicio y su `org_id`.
- **Con un evento capturado** (`CHECK_EVENT_FILE` con el cuerpo crudo, `CHECK_EVENT_SIGNATURE` y `PLATFORM_EVENTS_SECRET`): verifica la firma, el sobre y si conoce el tipo.
- **Organización esperada:** con `CHECK_EXPECT_ORG`, confirma que el `org_id` sea esa organización.

Nunca imprime tokens, secretos ni datos personales: sólo nombres de claims y valores técnicos. `--json` da la salida para guardar como evidencia. Sale con 1 si hay fallas.

**Resultado contra el simulador (30/12/2026):**
- 25 controles correctos y 0 fallas;
- 2 avisos esperables en desarrollo: emisor sin HTTPS y scope `commerce.api` no declarado en `scopes_supported`.

Con audiencia equivocada, firma con otro secreto y tipo de evento desconocido, informa las fallas correspondientes.

## 6. Adaptador `veltrix`: puntos de cambio

Cuando las respuestas estén cerradas:
- **Nuevo** `apps/api/src/modules/platform/adapters/veltrix/`: implementa `OrganizationDirectory`, `UserDirectory`, `EntitlementService`, `PlatformRoleReader` y `SecurityEventGateway` con las rutas, la autenticación, los reintentos y los timeouts reales. Un error de la plataforma se traduce a `platform_unavailable`, como hoy.
- **[platform-adapters.module.ts](../apps/api/src/modules/platform/adapters/platform-adapters.module.ts):** hoy falla con `PLATFORM_ADAPTER=veltrix`; pasa a crear el adaptador nuevo.
- **`env.ts`:** credenciales reales del directorio en lugar de `PLATFORM_API_KEY`. La validación de producción se adapta a ellas.
- **`claims.ts`, `lib/oidc.ts` y `platform-events.ts`:** sólo si cambian nombres de claims, scopes, encabezados o tipos.
- **`tools/dev-platform`:** se alinea con el contrato real, para que desarrollo siga representando la plataforma.
- **Este documento y 08 §28:** el estado de cada contrato.

Ningún módulo de dominio cambia: dependen de los puertos, no del adaptador.

## 7. Recorrido de aceptación en staging

Con `DEPLOY_ENV=staging` y `PLATFORM_ADAPTER=veltrix`:
1. Habilitar Commerce en la organización de prueba → se crea con su estructura inicial y el dueño entra como administrador (C02, C04, C05).
2. Ingresar con la persona sin rol global → aparece en Usuarios sin rol y no ve datos (C01, C03).
3. Cambiar de organización y volver; dejar vencer el access token y seguir operando (C01).
4. Quitarle el acceso a Commerce → pasa a «sin acceso»; devolvérselo → vuelve (C03, C08).
5. Bajar el límite de puestos → la próxima asignación de rol se rechaza (C04).
6. Suspender la organización → la API rechaza; reactivarla → vuelve a operar (C02, C08).
7. Revocar la sesión desde la plataforma → la web pide ingresar de nuevo (C06).
8. Registrar el cliente del CRM, cotizar y crear un borrador; revocarlo → se corta el acceso (C09).
9. Correr `ops:platform-check` con un token de persona, uno de servicio y un evento capturado, sin fallas.
10. La consola de eventos y `/metrics` no muestran eventos de plataforma fallidos (`commerce_platform_events_failed` = 0).

**Criterio de salida:** se cumplen los 10 pasos y cada contrato que bloquea producción queda «Validado» en §3.
