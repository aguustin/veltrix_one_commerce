-- Etapa 3: Inventario (02 §3). Saldos derivados de movimientos inmutables.


-- CreateEnum
CREATE TYPE "stock_status" AS ENUM ('sellable', 'quarantine', 'damaged');

-- CreateEnum
CREATE TYPE "stock_operation_kind" AS ENUM ('receipt', 'issue', 'adjustment', 'count', 'reclassify', 'transfer_out', 'transfer_in', 'return_in', 'reversal');

-- CreateEnum
CREATE TYPE "stock_operation_status" AS ENUM ('pending_approval', 'posted', 'rejected', 'reversed');

-- CreateEnum
CREATE TYPE "stock_reservation_status" AS ENUM ('active', 'released', 'consumed', 'expired');

-- CreateEnum
CREATE TYPE "stock_transfer_status" AS ENUM ('draft', 'dispatched', 'partially_received', 'received', 'closed', 'cancelled');

-- CreateEnum
CREATE TYPE "stock_count_status" AS ENUM ('open', 'pending_approval', 'posted', 'cancelled');

-- CreateEnum
CREATE TYPE "stock_serial_status" AS ENUM ('in_stock', 'in_transit', 'out');

-- AlterTable
ALTER TABLE "product" ADD COLUMN     "tracks_expiry" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tracks_lots" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tracks_serials" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "inventory_settings" (
    "organization_id" UUID NOT NULL,
    "adjustment_approval_units" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reservation_hours" INTEGER DEFAULT 72,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "inventory_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "document_sequence" (
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "document_sequence_pkey" PRIMARY KEY ("organization_id","key")
);

-- CreateTable
CREATE TABLE "stock_lot" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "expires_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "stock_lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_serial" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "serial" CITEXT NOT NULL,
    "status" "stock_serial_status" NOT NULL,
    "warehouse_id" UUID,
    "lot_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_serial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balance" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "location_id" UUID,
    "variant_id" UUID NOT NULL,
    "lot_id" UUID,
    "status" "stock_status" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_operation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "kind" "stock_operation_kind" NOT NULL,
    "status" "stock_operation_status" NOT NULL,
    "reason" VARCHAR(40),
    "note" VARCHAR(1000),
    "allow_negative" BOOLEAN NOT NULL DEFAULT false,
    "idempotency_key" UUID,
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "reversal_of_id" UUID,
    "transfer_id" UUID,
    "count_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "posted_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stock_operation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "location_id" UUID,
    "variant_id" UUID NOT NULL,
    "lot_id" UUID,
    "status" "stock_status" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "presentation_id" UUID,
    "presentation_quantity" DECIMAL(18,4),
    "factor" DECIMAL(18,6),
    "factor_version" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement_serial" (
    "organization_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "serial_id" UUID NOT NULL,

    CONSTRAINT "stock_movement_serial_pkey" PRIMARY KEY ("movement_id","serial_id")
);

-- CreateTable
CREATE TABLE "stock_reservation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "status" "stock_reservation_status" NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "note" VARCHAR(300),
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "presentation_id" UUID,
    "presentation_quantity" DECIMAL(18,4),
    "factor" DECIMAL(18,6),
    "factor_version" INTEGER,
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stock_reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "origin_warehouse_id" UUID NOT NULL,
    "destination_warehouse_id" UUID NOT NULL,
    "origin_branch_id" UUID NOT NULL,
    "destination_branch_id" UUID NOT NULL,
    "status" "stock_transfer_status" NOT NULL,
    "note" VARCHAR(1000),
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "dispatched_at" TIMESTAMPTZ(6),
    "dispatched_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stock_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "lot_id" UUID,
    "presentation_id" UUID,
    "presentation_quantity" DECIMAL(18,4),
    "factor" DECIMAL(18,6),
    "factor_version" INTEGER,
    "quantity" DECIMAL(18,4) NOT NULL,
    "dispatched_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "received_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "short_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_transfer_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "stock_count_status" NOT NULL,
    "blind" BOOLEAN NOT NULL DEFAULT false,
    "category_id" UUID,
    "note" VARCHAR(1000),
    "operation_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stock_count_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "location_id" UUID,
    "lot_id" UUID,
    "counted_quantity" DECIMAL(18,4),
    "system_quantity" DECIMAL(18,4),
    "counted_at" TIMESTAMPTZ(6),
    "counted_by" UUID,

    CONSTRAINT "stock_count_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "replenishment_rule" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "min_quantity" DECIMAL(18,4) NOT NULL,
    "target_quantity" DECIMAL(18,4) NOT NULL,
    "below_since" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "replenishment_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_lot_organization_id_expires_on_idx" ON "stock_lot"("organization_id", "expires_on");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lot_organization_id_variant_id_code_key" ON "stock_lot"("organization_id", "variant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lot_organization_id_id_key" ON "stock_lot"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_serial_organization_id_warehouse_id_variant_id_idx" ON "stock_serial"("organization_id", "warehouse_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_serial_organization_id_variant_id_serial_key" ON "stock_serial"("organization_id", "variant_id", "serial");

-- CreateIndex
CREATE UNIQUE INDEX "stock_serial_organization_id_id_key" ON "stock_serial"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_balance_organization_id_variant_id_idx" ON "stock_balance"("organization_id", "variant_id");

-- CreateIndex
CREATE INDEX "stock_balance_organization_id_warehouse_id_variant_id_idx" ON "stock_balance"("organization_id", "warehouse_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balance_organization_id_id_key" ON "stock_balance"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_operation_organization_id_branch_id_created_at_idx" ON "stock_operation"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_operation_organization_id_status_idx" ON "stock_operation"("organization_id", "status");

-- CreateIndex
CREATE INDEX "stock_operation_organization_id_transfer_id_idx" ON "stock_operation"("organization_id", "transfer_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operation_organization_id_number_key" ON "stock_operation"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operation_organization_id_idempotency_key_key" ON "stock_operation"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operation_organization_id_id_key" ON "stock_operation"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_movement_organization_id_operation_id_idx" ON "stock_movement"("organization_id", "operation_id");

-- CreateIndex
CREATE INDEX "stock_movement_organization_id_variant_id_created_at_idx" ON "stock_movement"("organization_id", "variant_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movement_organization_id_warehouse_id_created_at_idx" ON "stock_movement"("organization_id", "warehouse_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_organization_id_id_key" ON "stock_movement"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_movement_serial_organization_id_serial_id_idx" ON "stock_movement_serial"("organization_id", "serial_id");

-- CreateIndex
CREATE INDEX "stock_reservation_organization_id_warehouse_id_variant_id_s_idx" ON "stock_reservation"("organization_id", "warehouse_id", "variant_id", "status");

-- CreateIndex
CREATE INDEX "stock_reservation_organization_id_status_expires_at_idx" ON "stock_reservation"("organization_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "stock_reservation_organization_id_idempotency_key_key" ON "stock_reservation"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_reservation_organization_id_id_key" ON "stock_reservation"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_transfer_organization_id_status_idx" ON "stock_transfer"("organization_id", "status");

-- CreateIndex
CREATE INDEX "stock_transfer_organization_id_origin_branch_id_idx" ON "stock_transfer"("organization_id", "origin_branch_id");

-- CreateIndex
CREATE INDEX "stock_transfer_organization_id_destination_branch_id_idx" ON "stock_transfer"("organization_id", "destination_branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_organization_id_number_key" ON "stock_transfer"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_organization_id_idempotency_key_key" ON "stock_transfer"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_organization_id_id_key" ON "stock_transfer"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_transfer_line_organization_id_transfer_id_idx" ON "stock_transfer_line"("organization_id", "transfer_id");

-- CreateIndex
CREATE INDEX "stock_transfer_line_organization_id_variant_id_idx" ON "stock_transfer_line"("organization_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_line_organization_id_id_key" ON "stock_transfer_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_count_organization_id_branch_id_status_idx" ON "stock_count"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_organization_id_number_key" ON "stock_count"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_organization_id_id_key" ON "stock_count"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_count_line_organization_id_count_id_idx" ON "stock_count_line"("organization_id", "count_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_line_organization_id_id_key" ON "stock_count_line"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "replenishment_rule_organization_id_warehouse_id_variant_id_key" ON "replenishment_rule"("organization_id", "warehouse_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "replenishment_rule_organization_id_id_key" ON "replenishment_rule"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_organization_id_operation_id_fkey" FOREIGN KEY ("organization_id", "operation_id") REFERENCES "stock_operation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movement_serial" ADD CONSTRAINT "stock_movement_serial_organization_id_movement_id_fkey" FOREIGN KEY ("organization_id", "movement_id") REFERENCES "stock_movement"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movement_serial" ADD CONSTRAINT "stock_movement_serial_organization_id_serial_id_fkey" FOREIGN KEY ("organization_id", "serial_id") REFERENCES "stock_serial"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfer_line" ADD CONSTRAINT "stock_transfer_line_organization_id_transfer_id_fkey" FOREIGN KEY ("organization_id", "transfer_id") REFERENCES "stock_transfer"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_organization_id_count_id_fkey" FOREIGN KEY ("organization_id", "count_id") REFERENCES "stock_count"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- =============================================================================
-- Ajustes manuales
-- =============================================================================

-- Ubicación y lote son opcionales: NULL cuenta como un valor más en la clave del saldo.
CREATE UNIQUE INDEX stock_balance_key ON stock_balance
  (organization_id, warehouse_id, location_id, variant_id, lot_id, status) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX stock_count_line_key ON stock_count_line
  (organization_id, count_id, variant_id, location_id, lot_id) NULLS NOT DISTINCT;

-- Relaciones compuestas por organización (sin back-relations en Prisma).
ALTER TABLE stock_lot ADD CONSTRAINT stock_lot_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_serial ADD CONSTRAINT stock_serial_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_serial ADD CONSTRAINT stock_serial_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_serial ADD CONSTRAINT stock_serial_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE stock_balance ADD CONSTRAINT stock_balance_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_balance ADD CONSTRAINT stock_balance_location_fkey
  FOREIGN KEY (organization_id, location_id) REFERENCES location (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_balance ADD CONSTRAINT stock_balance_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_balance ADD CONSTRAINT stock_balance_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE stock_operation ADD CONSTRAINT stock_operation_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_operation ADD CONSTRAINT stock_operation_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_operation ADD CONSTRAINT stock_operation_reversal_fkey
  FOREIGN KEY (organization_id, reversal_of_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_operation ADD CONSTRAINT stock_operation_transfer_fkey
  FOREIGN KEY (organization_id, transfer_id) REFERENCES stock_transfer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_operation ADD CONSTRAINT stock_operation_count_fkey
  FOREIGN KEY (organization_id, count_id) REFERENCES stock_count (organization_id, id) ON DELETE RESTRICT;
-- Una operación se revierte una sola vez.
CREATE UNIQUE INDEX stock_operation_reversal_once ON stock_operation (organization_id, reversal_of_id)
  WHERE reversal_of_id IS NOT NULL;

ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_location_fkey
  FOREIGN KEY (organization_id, location_id) REFERENCES location (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_quantity_nonzero CHECK (quantity <> 0);

ALTER TABLE stock_reservation ADD CONSTRAINT stock_reservation_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_reservation ADD CONSTRAINT stock_reservation_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_reservation ADD CONSTRAINT stock_reservation_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_reservation ADD CONSTRAINT stock_reservation_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_reservation ADD CONSTRAINT stock_reservation_quantity_positive CHECK (quantity > 0);

ALTER TABLE stock_transfer ADD CONSTRAINT stock_transfer_origin_fkey
  FOREIGN KEY (organization_id, origin_warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer ADD CONSTRAINT stock_transfer_destination_fkey
  FOREIGN KEY (organization_id, destination_warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer ADD CONSTRAINT stock_transfer_origin_branch_fkey
  FOREIGN KEY (organization_id, origin_branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer ADD CONSTRAINT stock_transfer_destination_branch_fkey
  FOREIGN KEY (organization_id, destination_branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer ADD CONSTRAINT stock_transfer_distinct_warehouses
  CHECK (origin_warehouse_id <> destination_warehouse_id);

ALTER TABLE stock_transfer_line ADD CONSTRAINT stock_transfer_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer_line ADD CONSTRAINT stock_transfer_line_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer_line ADD CONSTRAINT stock_transfer_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_transfer_line ADD CONSTRAINT stock_transfer_line_quantities CHECK (
  quantity > 0 AND dispatched_quantity >= 0 AND received_quantity >= 0 AND short_quantity >= 0
  AND received_quantity + short_quantity <= dispatched_quantity);

ALTER TABLE stock_count ADD CONSTRAINT stock_count_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count ADD CONSTRAINT stock_count_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count ADD CONSTRAINT stock_count_category_fkey
  FOREIGN KEY (organization_id, category_id) REFERENCES category (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count_line ADD CONSTRAINT stock_count_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count_line ADD CONSTRAINT stock_count_line_location_fkey
  FOREIGN KEY (organization_id, location_id) REFERENCES location (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count_line ADD CONSTRAINT stock_count_line_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_count_line ADD CONSTRAINT stock_count_line_counted_nonnegative
  CHECK (counted_quantity IS NULL OR counted_quantity >= 0);

ALTER TABLE replenishment_rule ADD CONSTRAINT replenishment_rule_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE replenishment_rule ADD CONSTRAINT replenishment_rule_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE replenishment_rule ADD CONSTRAINT replenishment_rule_quantities
  CHECK (min_quantity >= 0 AND target_quantity >= min_quantity);

ALTER TABLE inventory_settings ADD CONSTRAINT inventory_settings_values
  CHECK (adjustment_approval_units >= 0 AND (reservation_hours IS NULL OR reservation_hours > 0));
ALTER TABLE document_sequence ADD CONSTRAINT document_sequence_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;

-- Un movimiento confirmado no se edita ni se elimina (02 §3, 05 §14): se revierte con otro.
CREATE FUNCTION app_forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER stock_movement_append_only BEFORE UPDATE OR DELETE ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER stock_movement_serial_append_only BEFORE UPDATE OR DELETE ON stock_movement_serial
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON inventory_settings, document_sequence, stock_lot, stock_serial,
  stock_balance, stock_operation, stock_reservation, stock_transfer, stock_transfer_line,
  stock_count, replenishment_rule TO commerce_app;
-- Las líneas de un recuento abierto se agregan y se quitan; las reglas se pueden eliminar.
GRANT SELECT, INSERT, UPDATE, DELETE ON stock_count_line TO commerce_app;
GRANT DELETE ON replenishment_rule TO commerce_app;
-- Libro de movimientos: sólo inserción.
GRANT SELECT, INSERT ON stock_movement, stock_movement_serial TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inventory_settings', 'document_sequence', 'stock_lot', 'stock_serial', 'stock_balance',
    'stock_operation', 'stock_movement', 'stock_movement_serial', 'stock_reservation',
    'stock_transfer', 'stock_transfer_line', 'stock_count', 'stock_count_line', 'replenishment_rule'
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
