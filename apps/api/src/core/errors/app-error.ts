import { ErrorCode, type FieldError } from '@commerce/contracts';

const STATUS: Record<ErrorCode, number> = {
  validation_failed: 400,
  invalid_cursor: 400,
  not_found: 404,
  conflict: 409,
  version_conflict: 409,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
  unauthenticated: 401,
  invalid_token: 401,
  forbidden: 403,
  organization_required: 403,
  product_not_enabled: 403,
  organization_suspended: 403,
  organization_unavailable: 403,
  commerce_access_required: 403,
  role_required: 403,
  feature_not_available: 403,
  permission_escalation: 403,
  last_admin: 409,
  role_locked: 409,
  role_in_use: 409,
  invalid_signature: 401,
  platform_unavailable: 503,
  plan_limit_reached: 409,
  integration_client_required: 403,
  scope_required: 403,
  webhook_url_not_allowed: 400,
};

/** Error de aplicación con código estable del catálogo (docs/05-arquitectura-tecnica.md). */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    detail?: string,
    readonly fieldErrors?: FieldError[],
  ) {
    super(detail ?? code);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const titles: Record<ErrorCode, string> = {
  validation_failed: 'Validation failed',
  invalid_cursor: 'Invalid cursor',
  not_found: 'Not found',
  conflict: 'Conflict',
  version_conflict: 'Version conflict',
  rate_limited: 'Too many requests',
  internal_error: 'Internal error',
  service_unavailable: 'Service unavailable',
  unauthenticated: 'Authentication required',
  invalid_token: 'Invalid token',
  forbidden: 'Forbidden',
  organization_required: 'Organization required',
  product_not_enabled: 'Product not enabled',
  organization_suspended: 'Organization suspended',
  organization_unavailable: 'Organization unavailable',
  commerce_access_required: 'Commerce access required',
  role_required: 'Commerce role required',
  feature_not_available: 'Feature not included in the plan',
  permission_escalation: 'Cannot grant permissions you do not have',
  last_admin: 'The organization needs at least one Commerce administrator',
  role_locked: 'This role cannot be changed',
  role_in_use: 'The role has assigned members',
  invalid_signature: 'Invalid signature',
  platform_unavailable: 'Platform unavailable',
  plan_limit_reached: 'Plan limit reached',
  integration_client_required: 'Integration client not registered in Commerce',
  scope_required: 'Missing scope',
  webhook_url_not_allowed: 'Webhook URL not allowed',
};

export function statusFor(code: ErrorCode): number {
  return STATUS[code];
}
