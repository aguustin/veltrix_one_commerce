import {
  extendZodWithOpenApi,
  OpenAPIRegistry,
  OpenApiGeneratorV31,
} from '@asteasolutions/zod-to-openapi';
import {
  AccessMemberSchema,
  AssignRoleSchema,
  AuditPageSchema,
  BranchSchema,
  CreateBranchSchema,
  CreateLocationSchema,
  CreateOverrideSchema,
  CreateRoleSchema,
  CreateWarehouseSchema,
  EffectivePermissionsSchema,
  LocationSchema,
  MeResponseSchema,
  MyPermissionsSchema,
  OrganizationSettingsSchema,
  OverrideSchema,
  pageSchema,
  PlatformEventEnvelopeSchema,
  PreferencesSchema,
  ProblemDetailsSchema,
  RecoverAdminSchema,
  RoleSchema,
  SetMemberBranchesSchema,
  UpdateBranchSchema,
  UpdateLocationSchema,
  UpdateOrganizationSettingsSchema,
  UpdatePreferencesSchema,
  UpdateRoleSchema,
  UpdateWarehouseSchema,
  WarehouseSchema,
} from '@commerce/contracts';
import { z, type ZodTypeAny } from 'zod';

extendZodWithOpenApi(z);

/**
 * Documento OpenAPI generado desde los esquemas Zod de @commerce/contracts (fuente única).
 * Cada módulo nuevo registra sus rutas acá.
 */
export function buildOpenApiDocument(): object {
  const registry = new OpenAPIRegistry();
  const problem = { 'application/problem+json': { schema: ProblemDetailsSchema } };
  const bearer = registry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  const security = [{ [bearer.name]: [] }];

  registry.registerPath({
    method: 'get',
    path: '/api/v1/me',
    summary: 'Usuario actual, organización, preferencias y habilitaciones',
    security,
    responses: {
      200: { description: 'OK', content: { 'application/json': { schema: MeResponseSchema } } },
      401: { description: 'No autenticado', content: problem },
      403: { description: 'Sin acceso a Commerce u organización no disponible', content: problem },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/me/preferences',
    summary: 'Actualizar preferencias personales',
    security,
    request: { body: { content: { 'application/json': { schema: UpdatePreferencesSchema } } } },
    responses: {
      200: { description: 'OK', content: { 'application/json': { schema: PreferencesSchema } } },
      400: { description: 'Validación', content: problem },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/integrations/platform/events',
    summary: 'Entrada de eventos de la plataforma (C08, firma HMAC conceptual)',
    request: { body: { content: { 'application/json': { schema: PlatformEventEnvelopeSchema } } } },
    responses: {
      202: { description: 'Aceptado' },
      200: { description: 'Duplicado ya procesado' },
      401: { description: 'Firma inválida', content: problem },
    },
  });

  const list = (item: ZodTypeAny) => z.object({ items: z.array(item) });
  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const routes: [Method, string, string, ZodTypeAny | null, ZodTypeAny | null][] = [
    ['get', '/me/permissions', 'Permisos efectivos propios', null, MyPermissionsSchema],
    [
      'get',
      '/me/branches',
      'Sucursales disponibles para el usuario',
      null,
      list(BranchSchema).extend({ defaultBranchId: z.string().uuid().nullable() }),
    ],
    ['post', '/access/recover-admin', 'Recuperar el administrador (D37)', RecoverAdminSchema, null],
    ['get', '/roles', 'Roles de Commerce', null, list(RoleSchema)],
    ['post', '/roles', 'Crear rol', CreateRoleSchema, RoleSchema],
    ['patch', '/roles/{id}', 'Editar rol', UpdateRoleSchema, RoleSchema],
    ['delete', '/roles/{id}', 'Eliminar rol sin usuarios', null, null],
    ['get', '/members', 'Usuarios de Commerce', null, pageSchema(AccessMemberSchema)],
    ['put', '/members/{id}/role', 'Asignar rol', AssignRoleSchema, null],
    ['put', '/members/{id}/branches', 'Asignar sucursales', SetMemberBranchesSchema, null],
    ['get', '/members/{id}/permissions', 'Permisos efectivos', null, EffectivePermissionsSchema],
    ['get', '/members/{id}/overrides', 'Excepciones', null, list(OverrideSchema)],
    ['post', '/members/{id}/overrides', 'Agregar excepción', CreateOverrideSchema, null],
    ['delete', '/members/{id}/overrides/{overrideId}', 'Quitar excepción', null, null],
    ['get', '/settings/organization', 'Datos generales', null, OrganizationSettingsSchema],
    [
      'patch',
      '/settings/organization',
      'Editar datos generales y onboarding',
      UpdateOrganizationSettingsSchema,
      OrganizationSettingsSchema,
    ],
    ['get', '/branches', 'Sucursales', null, list(BranchSchema)],
    ['post', '/branches', 'Crear sucursal', CreateBranchSchema, BranchSchema],
    ['patch', '/branches/{id}', 'Editar o desactivar sucursal', UpdateBranchSchema, BranchSchema],
    ['get', '/warehouses', 'Depósitos (filtro opcional por sucursal)', null, list(WarehouseSchema)],
    ['post', '/warehouses', 'Crear depósito', CreateWarehouseSchema, WarehouseSchema],
    ['patch', '/warehouses/{id}', 'Editar o desactivar depósito', UpdateWarehouseSchema, WarehouseSchema],
    ['get', '/warehouses/{id}/locations', 'Ubicaciones del depósito', null, list(LocationSchema)],
    ['post', '/locations', 'Crear ubicación', CreateLocationSchema, LocationSchema],
    ['patch', '/locations/{id}', 'Editar o desactivar ubicación', UpdateLocationSchema, LocationSchema],
    ['get', '/audit', 'Auditoría', null, AuditPageSchema],
  ];
  for (const [method, path, summary, body, response] of routes) {
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string);
    const ok = method === 'post' && response ? 201 : response ? 200 : 204;
    registry.registerPath({
      method,
      path: `/api/v1${path}`,
      summary,
      security,
      request: {
        ...(params.length
          ? {
              params: z.object(
                Object.fromEntries(
                  params.map((p) => [p, /id$/i.test(p) ? z.string().uuid() : z.string()]),
                ),
              ),
            }
          : {}),
        ...(body ? { body: { content: { 'application/json': { schema: body } } } } : {}),
      },
      responses: {
        [ok]: response
          ? { description: 'OK', content: { 'application/json': { schema: response } } }
          : { description: 'Sin contenido' },
        403: { description: 'Sin permiso', content: problem },
      },
    });
  }

  for (const path of ['/health/live', '/health/ready']) {
    registry.registerPath({
      method: 'get',
      path,
      responses: { 200: { description: 'OK' }, 503: { description: 'No disponible' } },
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Veltrix One · Commerce API', version: '0.0.0' },
  });
}
