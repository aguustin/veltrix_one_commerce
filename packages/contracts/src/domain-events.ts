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
  categoryCreated: 'category.created',
  categoryUpdated: 'category.updated',
  brandCreated: 'brand.created',
  brandUpdated: 'brand.updated',
  attributeCreated: 'attribute.created',
  attributeUpdated: 'attribute.updated',
  productCreated: 'product.created',
  productUpdated: 'product.updated',
  productStatusChanged: 'product.status_changed',
  variantsChanged: 'product.variants_changed',
  presentationFactorChanged: 'presentation.factor_changed',
  priceListCreated: 'price_list.created',
  priceListUpdated: 'price_list.updated',
  pricesChanged: 'price_list.prices_changed',
  promotionCreated: 'promotion.created',
  promotionUpdated: 'promotion.updated',
  catalogImported: 'catalog.imported',
  stockOperationPosted: 'stock_operation.posted',
  stockOperationPendingApproval: 'stock_operation.pending_approval',
  stockOperationRejected: 'stock_operation.rejected',
  stockOperationReversed: 'stock_operation.reversed',
  stockReservationCreated: 'stock_reservation.created',
  stockReservationReleased: 'stock_reservation.released',
  stockReservationExpired: 'stock_reservation.expired',
  stockTransferCreated: 'stock_transfer.created',
  stockTransferDispatched: 'stock_transfer.dispatched',
  stockTransferReceived: 'stock_transfer.received',
  stockTransferClosed: 'stock_transfer.closed',
  stockTransferCancelled: 'stock_transfer.cancelled',
  stockCountCreated: 'stock_count.created',
  stockCountSubmitted: 'stock_count.submitted',
  stockCountCancelled: 'stock_count.cancelled',
  replenishmentRulesChanged: 'replenishment.rules_changed',
  inventoryLowStock: 'inventory.low_stock',
  inventorySettingsUpdated: 'inventory.settings_updated',
  supplierCreated: 'supplier.created',
  supplierUpdated: 'supplier.updated',
  supplierProductsChanged: 'supplier.products_changed',
  purchaseOrderCreated: 'purchase_order.created',
  purchaseOrderUpdated: 'purchase_order.updated',
  purchaseOrderSubmitted: 'purchase_order.submitted',
  purchaseOrderApproved: 'purchase_order.approved',
  purchaseOrderRejected: 'purchase_order.rejected',
  purchaseOrderClosed: 'purchase_order.closed',
  purchaseOrderCancelled: 'purchase_order.cancelled',
  /** Recepción de compra confirmada (03 §10). */
  purchaseReceived: 'purchase.received',
  purchaseReceiptReversed: 'purchase_receipt.reversed',
  purchaseInvoiceRegistered: 'purchase_invoice.registered',
  purchaseInvoiceVoided: 'purchase_invoice.voided',
  purchaseReturnPosted: 'purchase_return.posted',
  purchaseReturnSettled: 'purchase_return.settled',
  purchasingSettingsUpdated: 'purchasing.settings_updated',
  obligationCreated: 'finance_obligation.created',
  obligationCancelled: 'finance_obligation.cancelled',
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
