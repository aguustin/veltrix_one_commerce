import { SetMetadata } from '@nestjs/common';
import type { IntegrationScope, PermissionKey } from '@commerce/contracts';

export const ACCESS_RULE = 'commerce:access-rule';
export type AccessRule =
  { anyOf: PermissionKey[] } | 'any-member' | { integration: IntegrationScope };

/**
 * Toda ruta no pública declara su regla de acceso; sin regla, AccessGuard la deniega.
 * Para acciones sobre registros, además, el servicio evalúa el alcance con `AccessService.assert`.

 * Con varios permisos, basta con tener uno.
 */
export const RequirePermission = (...anyOf: [PermissionKey, ...PermissionKey[]]) =>
  SetMetadata(ACCESS_RULE, { anyOf } satisfies AccessRule);

/** Cualquier miembro activo, incluso sin rol de Commerce (perfil propio, preferencias). */
export const AnyMember = () => SetMetadata(ACCESS_RULE, 'any-member' satisfies AccessRule);

/**
 * Ruta de la API de integración (E9): sólo clientes de integración con ese alcance. Los datos se
 * siguen filtrando con el rol de la cuenta técnica del cliente.
 */
export const RequireScope = (scope: IntegrationScope) =>
  SetMetadata(ACCESS_RULE, { integration: scope } satisfies AccessRule);
