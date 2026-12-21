import { z } from 'zod';

/**
 * Catálogo de eventos de dominio (03 §10, 05 §9). Cada etapa agrega los suyos.
 * Los nombres son `<entidad>.<hecho>` en pasado.
 */
export const DomainEventType = {
  organizationProvisioned: 'organization.provisioned',
  organizationStatusChanged: 'organization.status_changed',
  memberCreated: 'member.created',
  memberUpdated: 'member.updated',
  memberDeactivated: 'member.deactivated',
  memberPreferencesUpdated: 'member.preferences_updated',
  memberRoleAssigned: 'member.role_assigned',
  memberPermissionsChanged: 'member.permissions_changed',
  roleCreated: 'role.created',
  roleUpdated: 'role.updated',
  roleDeleted: 'role.deleted',
  settingsUpdated: 'settings.updated',
  branchCreated: 'branch.created',
  branchUpdated: 'branch.updated',
  warehouseCreated: 'warehouse.created',
  warehouseUpdated: 'warehouse.updated',
  locationCreated: 'location.created',
  locationUpdated: 'location.updated',
  memberBranchesChanged: 'member.branches_changed',
} as const;

export type DomainEventType = (typeof DomainEventType)[keyof typeof DomainEventType];

export const ActorType = z.enum(['member', 'system', 'automation', 'import', 'api', 'platform']);
export type ActorType = z.infer<typeof ActorType>;

export const DomainEventEnvelopeSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string().datetime(),
  organizationId: z.string().uuid(),
  eventType: z.string(),
  schemaVersion: z.number().int().positive(),
  entityType: z.string(),
  entityId: z.string(),
  actorType: ActorType,
  actorId: z.string().nullable(),
  requestId: z.string().nullable(),
  payload: z.record(z.unknown()),
});

export type DomainEventEnvelope = z.infer<typeof DomainEventEnvelopeSchema>;

/** Categorías de auditoría (02 §12). */
export const AuditCategory = z.enum([
  'data',
  'assignment',
  'permissions',
  'administration',
  'security',
  'automation',
  'data_exchange',
  /** Operaciones de inventario, ventas, caja y pagos (Etapa 2 en adelante). */
  'operations',
]);
export type AuditCategory = z.infer<typeof AuditCategory>;
