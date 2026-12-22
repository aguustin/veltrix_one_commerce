/**
 * Clasificación de tablas para el aislamiento multi-tenant (05 §7).
 *
 * - TENANT: tienen `organization_id` y RLS forzada. La extensión de Prisma inyecta la organización.
 * - ORGANIZATION_ROOT: la propia tabla de organizaciones; su RLS compara `id`.
 * - SYSTEM: tablas técnicas sin datos de negocio, sin RLS. Toda tabla nueva debe clasificarse aquí;
 *   la suite de aislamiento falla si una tabla con `organization_id` no tiene RLS.
 */
export const SYSTEM_TABLES = ['_prisma_migrations', 'platform_event_receipt'] as const;

export const ORGANIZATION_ROOT_TABLE = 'organization_ref';

/** Modelos de Prisma cuya organización se inyecta por `organizationId`. */
export const TENANT_MODELS_BY_ORGANIZATION_ID = new Set([
  'OrgSettings',
  'Member',
  'UserPreference',
  'Role',
  'RolePermission',
  'PermissionOverride',
  'Branch',
  'Warehouse',
  'Location',
  'MemberBranch',
  'AuditLog',
  'DomainEvent',
  'ConsumerReceipt',
  'Category',
  'Brand',
  'Attribute',
  'AttributeValue',
  'Product',
  'ProductAttribute',
  'Variant',
  'VariantAttributeValue',
  'Presentation',
  'PresentationFactorChange',
  'ProductCode',
  'PriceList',
  'PriceListItem',
  'PriceChange',
  'Promotion',
  'PromotionTarget',
  'PromotionComboItem',
  'PromotionBranch',
  'InventorySettings',
  'DocumentSequence',
  'StockLot',
  'StockSerial',
  'StockBalance',
  'StockOperation',
  'StockMovement',
  'StockMovementSerial',
  'StockReservation',
  'StockTransfer',
  'StockTransferLine',
  'StockCount',
  'StockCountLine',
  'ReplenishmentRule',
  'StockCostLayer',
  'PurchasingSettings',
  'Supplier',
  'SupplierProduct',
  'PurchaseOrder',
  'PurchaseOrderLine',
  'PurchaseReceipt',
  'PurchaseReceiptLine',
  'PurchaseReceiptCharge',
  'PurchaseInvoice',
  'PurchaseInvoiceLine',
  'PurchaseReturn',
  'PurchaseReturnLine',
  'FinanceObligation',
]);

/** Modelo raíz cuya organización se inyecta por `id`. */
export const ORGANIZATION_ROOT_MODEL = 'OrganizationRef';

/** Modelos de sistema exentos de la inyección de organización. */
export const SYSTEM_MODELS = new Set(['PlatformEventReceipt']);
