-- =============================================================================
-- Etapa 2 — Catálogo y precios (02 §2).
--   1. DDL generado por Prisma.
--   2. Restricciones, índices parciales, grants y RLS (SQL manual, 05 §7).
-- Mismo criterio que E1: FK compuestas (organization_id, id) y RLS forzada en toda tabla.
-- =============================================================================

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('draft', 'active', 'inactive');

-- CreateEnum
CREATE TYPE "product_kind" AS ENUM ('simple', 'variants');

-- CreateEnum
CREATE TYPE "unit_of_measure" AS ENUM ('unit', 'kg', 'g', 'l', 'ml', 'm', 'cm', 'm2');

-- CreateEnum
CREATE TYPE "iva_rate" AS ENUM ('iva_0', 'iva_2_5', 'iva_5', 'iva_10_5', 'iva_21', 'iva_27', 'exempt', 'not_taxed');

-- CreateEnum
CREATE TYPE "product_code_kind" AS ENUM ('barcode', 'internal');

-- CreateEnum
CREATE TYPE "price_list_scope" AS ENUM ('general', 'branch', 'channel');

-- CreateEnum
CREATE TYPE "promotion_type" AS ENUM ('percent', 'amount', 'promo_price', 'quantity', 'combo');

-- CreateEnum
CREATE TYPE "price_change_source" AS ENUM ('manual', 'bulk', 'import');

-- DropForeignKey

-- CreateTable
CREATE TABLE "category" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" CITEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attribute" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "attribute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attribute_value" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "value" CITEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "attribute_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4000),
    "kind" "product_kind" NOT NULL DEFAULT 'simple',
    "status" "product_status" NOT NULL DEFAULT 'draft',
    "category_id" UUID,
    "brand_id" UUID,
    "base_unit" "unit_of_measure" NOT NULL DEFAULT 'unit',
    "iva_rate" "iva_rate",
    "is_sellable" BOOLEAN NOT NULL DEFAULT true,
    "is_purchasable" BOOLEAN NOT NULL DEFAULT true,
    "tracks_stock" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_attribute" (
    "organization_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_attribute_pkey" PRIMARY KEY ("product_id","attribute_id")
);

-- CreateTable
CREATE TABLE "variant" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "sku" CITEXT,
    "combination_key" VARCHAR(800) NOT NULL DEFAULT '',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "variant_attribute_value" (
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "value_id" UUID NOT NULL,

    CONSTRAINT "variant_attribute_value_pkey" PRIMARY KEY ("variant_id","attribute_id")
);

-- CreateTable
CREATE TABLE "presentation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "factor_version" INTEGER NOT NULL DEFAULT 1,
    "is_base" BOOLEAN NOT NULL DEFAULT false,
    "is_sellable" BOOLEAN NOT NULL DEFAULT true,
    "is_purchasable" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "presentation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "presentation_factor_change" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "factor_version" INTEGER NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "previous_factor" DECIMAL(18,6),
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" UUID,

    CONSTRAINT "presentation_factor_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_code" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "kind" "product_code_kind" NOT NULL,
    "code" CITEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "product_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "scope" "price_list_scope" NOT NULL DEFAULT 'general',
    "branch_id" UUID,
    "channel" VARCHAR(20),
    "priority" INTEGER NOT NULL DEFAULT 0,
    "tax_included" BOOLEAN NOT NULL DEFAULT true,
    "valid_from" TIMESTAMPTZ(6),
    "valid_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "price_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list_item" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID,
    "variant_id" UUID,
    "presentation_id" UUID,
    "price" DECIMAL(18,4) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "price_list_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_change" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID,
    "variant_id" UUID,
    "presentation_id" UUID,
    "previous_price" DECIMAL(18,4),
    "price" DECIMAL(18,4),
    "source" "price_change_source" NOT NULL,
    "reason" VARCHAR(300),
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" UUID,

    CONSTRAINT "price_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "promotion_type" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "stackable" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "valid_from" TIMESTAMPTZ(6),
    "valid_to" TIMESTAMPTZ(6),
    "currency" CHAR(3),
    "percent" DECIMAL(7,4),
    "amount" DECIMAL(18,4),
    "price" DECIMAL(18,4),
    "min_quantity" DECIMAL(18,4),
    "pay_quantity" DECIMAL(18,4),
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_target" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "product_id" UUID,
    "variant_id" UUID,
    "presentation_id" UUID,
    "category_id" UUID,
    "brand_id" UUID,

    CONSTRAINT "promotion_target_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_combo_item" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "promotion_combo_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_branch" (
    "organization_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,

    CONSTRAINT "promotion_branch_pkey" PRIMARY KEY ("promotion_id","branch_id")
);

-- CreateIndex
CREATE INDEX "category_organization_id_parent_id_idx" ON "category"("organization_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_organization_id_id_key" ON "category"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_organization_id_name_key" ON "brand"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "brand_organization_id_id_key" ON "brand"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_organization_id_name_key" ON "attribute"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_organization_id_id_key" ON "attribute"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_value_organization_id_attribute_id_value_key" ON "attribute_value"("organization_id", "attribute_id", "value");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_value_organization_id_id_key" ON "attribute_value"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_value_organization_id_attribute_id_id_key" ON "attribute_value"("organization_id", "attribute_id", "id");

-- CreateIndex
CREATE INDEX "product_organization_id_status_idx" ON "product"("organization_id", "status");

-- CreateIndex
CREATE INDEX "product_organization_id_category_id_idx" ON "product"("organization_id", "category_id");

-- CreateIndex
CREATE INDEX "product_organization_id_brand_id_idx" ON "product"("organization_id", "brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_organization_id_id_key" ON "product"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_attribute_organization_id_product_id_attribute_id_key" ON "product_attribute"("organization_id", "product_id", "attribute_id");

-- CreateIndex
CREATE INDEX "variant_organization_id_product_id_idx" ON "variant"("organization_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "variant_organization_id_sku_key" ON "variant"("organization_id", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "variant_organization_id_product_id_combination_key_key" ON "variant"("organization_id", "product_id", "combination_key");

-- CreateIndex
CREATE UNIQUE INDEX "variant_organization_id_id_key" ON "variant"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "variant_organization_id_product_id_id_key" ON "variant"("organization_id", "product_id", "id");

-- CreateIndex
CREATE INDEX "presentation_organization_id_variant_id_idx" ON "presentation"("organization_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "presentation_organization_id_id_key" ON "presentation"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "presentation_factor_change_organization_id_presentation_id__key" ON "presentation_factor_change"("organization_id", "presentation_id", "factor_version");

-- CreateIndex
CREATE INDEX "product_code_organization_id_presentation_id_idx" ON "product_code"("organization_id", "presentation_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_code_organization_id_kind_code_key" ON "product_code"("organization_id", "kind", "code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_organization_id_name_key" ON "price_list"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_organization_id_id_key" ON "price_list"("organization_id", "id");

-- CreateIndex
CREATE INDEX "price_list_item_organization_id_product_id_idx" ON "price_list_item"("organization_id", "product_id");

-- CreateIndex
CREATE INDEX "price_list_item_organization_id_variant_id_idx" ON "price_list_item"("organization_id", "variant_id");

-- CreateIndex
CREATE INDEX "price_list_item_organization_id_presentation_id_idx" ON "price_list_item"("organization_id", "presentation_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_item_price_list_id_product_id_key" ON "price_list_item"("price_list_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_item_price_list_id_variant_id_key" ON "price_list_item"("price_list_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_item_price_list_id_presentation_id_key" ON "price_list_item"("price_list_id", "presentation_id");

-- CreateIndex
CREATE INDEX "price_change_organization_id_product_id_changed_at_idx" ON "price_change"("organization_id", "product_id", "changed_at");

-- CreateIndex
CREATE INDEX "price_change_organization_id_price_list_id_changed_at_idx" ON "price_change"("organization_id", "price_list_id", "changed_at");

-- CreateIndex
CREATE INDEX "promotion_organization_id_is_active_idx" ON "promotion"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_organization_id_id_key" ON "promotion"("organization_id", "id");

-- CreateIndex
CREATE INDEX "promotion_target_organization_id_promotion_id_idx" ON "promotion_target"("organization_id", "promotion_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_combo_item_promotion_id_presentation_id_key" ON "promotion_combo_item"("promotion_id", "presentation_id");

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_organization_id_parent_id_fkey" FOREIGN KEY ("organization_id", "parent_id") REFERENCES "category"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "brand" ADD CONSTRAINT "brand_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribute" ADD CONSTRAINT "attribute_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_organization_id_attribute_id_fkey" FOREIGN KEY ("organization_id", "attribute_id") REFERENCES "attribute"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "category"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_brand_id_fkey" FOREIGN KEY ("organization_id", "brand_id") REFERENCES "brand"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_attribute" ADD CONSTRAINT "product_attribute_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_attribute" ADD CONSTRAINT "product_attribute_organization_id_attribute_id_fkey" FOREIGN KEY ("organization_id", "attribute_id") REFERENCES "attribute"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "variant" ADD CONSTRAINT "variant_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "variant_attribute_value" ADD CONSTRAINT "variant_attribute_value_organization_id_variant_id_fkey" FOREIGN KEY ("organization_id", "variant_id") REFERENCES "variant"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "variant_attribute_value" ADD CONSTRAINT "variant_attribute_value_organization_id_attribute_id_fkey" FOREIGN KEY ("organization_id", "attribute_id") REFERENCES "attribute"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "variant_attribute_value" ADD CONSTRAINT "variant_attribute_value_organization_id_attribute_id_value_fkey" FOREIGN KEY ("organization_id", "attribute_id", "value_id") REFERENCES "attribute_value"("organization_id", "attribute_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "presentation" ADD CONSTRAINT "presentation_organization_id_variant_id_fkey" FOREIGN KEY ("organization_id", "variant_id") REFERENCES "variant"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "presentation_factor_change" ADD CONSTRAINT "presentation_factor_change_organization_id_presentation_id_fkey" FOREIGN KEY ("organization_id", "presentation_id") REFERENCES "presentation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_code" ADD CONSTRAINT "product_code_organization_id_presentation_id_fkey" FOREIGN KEY ("organization_id", "presentation_id") REFERENCES "presentation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branch"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_organization_id_price_list_id_fkey" FOREIGN KEY ("organization_id", "price_list_id") REFERENCES "price_list"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_organization_id_variant_id_fkey" FOREIGN KEY ("organization_id", "variant_id") REFERENCES "variant"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_organization_id_presentation_id_fkey" FOREIGN KEY ("organization_id", "presentation_id") REFERENCES "presentation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_change" ADD CONSTRAINT "price_change_organization_id_price_list_id_fkey" FOREIGN KEY ("organization_id", "price_list_id") REFERENCES "price_list"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion" ADD CONSTRAINT "promotion_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_target" ADD CONSTRAINT "promotion_target_organization_id_promotion_id_fkey" FOREIGN KEY ("organization_id", "promotion_id") REFERENCES "promotion"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_target" ADD CONSTRAINT "promotion_target_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_target" ADD CONSTRAINT "promotion_target_organization_id_variant_id_fkey" FOREIGN KEY ("organization_id", "variant_id") REFERENCES "variant"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_target" ADD CONSTRAINT "promotion_target_organization_id_presentation_id_fkey" FOREIGN KEY ("organization_id", "presentation_id") REFERENCES "presentation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_combo_item" ADD CONSTRAINT "promotion_combo_item_organization_id_promotion_id_fkey" FOREIGN KEY ("organization_id", "promotion_id") REFERENCES "promotion"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_combo_item" ADD CONSTRAINT "promotion_combo_item_organization_id_presentation_id_fkey" FOREIGN KEY ("organization_id", "presentation_id") REFERENCES "presentation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_branch" ADD CONSTRAINT "promotion_branch_organization_id_promotion_id_fkey" FOREIGN KEY ("organization_id", "promotion_id") REFERENCES "promotion"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_branch" ADD CONSTRAINT "promotion_branch_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branch"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- =============================================================================
-- Integridad
-- =============================================================================
-- Nombre de categoría único entre hermanas (los NULL de parent_id no colisionan en un UNIQUE).
CREATE UNIQUE INDEX category_unique_root_name ON category (organization_id, name) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX category_unique_child_name ON category (organization_id, parent_id, name) WHERE parent_id IS NOT NULL;

-- Una sola presentación base por variante, con equivalencia 1.
CREATE UNIQUE INDEX presentation_one_base_per_variant ON presentation (variant_id) WHERE is_base;
ALTER TABLE presentation ADD CONSTRAINT presentation_factor_positive CHECK (factor > 0);
ALTER TABLE presentation ADD CONSTRAINT presentation_base_factor CHECK (NOT is_base OR factor = 1);
ALTER TABLE presentation_factor_change ADD CONSTRAINT presentation_factor_change_positive CHECK (factor > 0);

-- Ítems de lista, historial y destinos de promoción apuntan a exactamente un nivel.
ALTER TABLE price_list_item ADD CONSTRAINT price_list_item_one_target
  CHECK (num_nonnulls(product_id, variant_id, presentation_id) = 1);
ALTER TABLE price_list_item ADD CONSTRAINT price_list_item_price_non_negative CHECK (price >= 0);
ALTER TABLE price_change ADD CONSTRAINT price_change_one_target
  CHECK (num_nonnulls(product_id, variant_id, presentation_id) = 1);
ALTER TABLE promotion_target ADD CONSTRAINT promotion_target_one_target
  CHECK (num_nonnulls(product_id, variant_id, presentation_id, category_id, brand_id) = 1);
ALTER TABLE promotion_target ADD CONSTRAINT promotion_target_category_fkey
  FOREIGN KEY (organization_id, category_id) REFERENCES category (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE promotion_target ADD CONSTRAINT promotion_target_brand_fkey
  FOREIGN KEY (organization_id, brand_id) REFERENCES brand (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE promotion_combo_item ADD CONSTRAINT promotion_combo_item_quantity_positive CHECK (quantity > 0);

-- El alcance de la lista y sus datos son coherentes (P03).
ALTER TABLE price_list ADD CONSTRAINT price_list_scope_fields CHECK (
  (scope = 'general' AND branch_id IS NULL AND channel IS NULL) OR
  (scope = 'branch' AND branch_id IS NOT NULL AND channel IS NULL) OR
  (scope = 'channel' AND channel IS NOT NULL AND branch_id IS NULL));
ALTER TABLE price_list ADD CONSTRAINT price_list_valid_range
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from < valid_to);
ALTER TABLE promotion ADD CONSTRAINT promotion_valid_range
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from < valid_to);
ALTER TABLE promotion ADD CONSTRAINT promotion_percent_range
  CHECK (percent IS NULL OR (percent > 0 AND percent <= 100));

-- Búsqueda por nombre (contiene).
CREATE INDEX product_name_trgm ON product USING gin (name gin_trgm_ops);

-- =============================================================================
-- Grants
-- =============================================================================
-- Entidades con historia: se desactivan, no se eliminan.
GRANT SELECT, INSERT, UPDATE ON category, brand, attribute, attribute_value, product, variant,
  presentation, price_list, promotion TO commerce_app;
-- Relaciones que se reemplazan al editar.
GRANT SELECT, INSERT, UPDATE, DELETE ON product_attribute, variant_attribute_value, price_list_item,
  promotion_target, promotion_combo_item, promotion_branch TO commerce_app;
-- Un código no se edita: se quita y se agrega otro.
GRANT SELECT, INSERT, DELETE ON product_code TO commerce_app;
-- Historiales: solo inserción.
GRANT SELECT, INSERT ON presentation_factor_change, price_change TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'category', 'brand', 'attribute', 'attribute_value', 'product', 'product_attribute', 'variant',
    'variant_attribute_value', 'presentation', 'presentation_factor_change', 'product_code',
    'price_list', 'price_list_item', 'price_change', 'promotion', 'promotion_target',
    'promotion_combo_item', 'promotion_branch'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO commerce_app '
      'USING (organization_id = (SELECT app_current_org())) '
      'WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END
$$;
