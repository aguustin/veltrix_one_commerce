import { z } from 'zod';

/**
 * Catálogo de códigos de error estables de la API (docs/05-arquitectura-tecnica.md).
 * El cliente traduce el código; `detail` es sólo informativo para desarrolladores.
 */
export const ErrorCode = {
  // Genéricos
  validationFailed: 'validation_failed',
  invalidCursor: 'invalid_cursor',
  notFound: 'not_found',
  conflict: 'conflict',
  versionConflict: 'version_conflict',
  rateLimited: 'rate_limited',
  internal: 'internal_error',
  serviceUnavailable: 'service_unavailable',
  // Autenticación y acceso
  unauthenticated: 'unauthenticated',
  invalidToken: 'invalid_token',
  forbidden: 'forbidden',
  organizationRequired: 'organization_required',
  productNotEnabled: 'product_not_enabled',
  organizationSuspended: 'organization_suspended',
  organizationUnavailable: 'organization_unavailable',
  commerceAccessRequired: 'commerce_access_required',
  /** Con acceso a Commerce pero sin rol asignado ("Pendiente de rol"). */
  roleRequired: 'role_required',
  featureNotAvailable: 'feature_not_available',
  /** No se puede conceder más de lo que uno mismo tiene. */
  permissionEscalation: 'permission_escalation',
  lastAdmin: 'last_admin',
  roleLocked: 'role_locked',
  roleInUse: 'role_in_use',
  // Integración con plataforma
  invalidSignature: 'invalid_signature',
  platformUnavailable: 'platform_unavailable',
  /** Límite del plan alcanzado (C04): `detail` indica cuál. */
  planLimitReached: 'plan_limit_reached',
  /** Token de cliente válido pero sin cliente de integración activo en Commerce. */
  integrationClientRequired: 'integration_client_required',
  /** El cliente de integración no tiene el alcance que pide la ruta. */
  scopeRequired: 'scope_required',
  /** Dirección de webhook no admitida (https, pública). */
  webhookUrlNotAllowed: 'webhook_url_not_allowed',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const FieldErrorSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string().optional(),
});

/** RFC 9457 — application/problem+json */
export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  requestId: z.string().optional(),
  fieldErrors: z.array(FieldErrorSchema).optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
export type FieldError = z.infer<typeof FieldErrorSchema>;

export function problemType(code: string): string {
  return `urn:veltrix:commerce:error:${code}`;
}
