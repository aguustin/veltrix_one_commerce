-- Etapa 4: Compras y proveedores (02 §4), obligación mínima de Finanzas (P01) y capas de costo (D07).


-- CreateEnum
CREATE TYPE "supplier_kind" AS ENUM ('company', 'person');

-- CreateEnum
CREATE TYPE "tax_condition" AS ENUM ('registered', 'monotax', 'exempt', 'final_consumer', 'not_responsible', 'uncategorized');

-- CreateEnum
CREATE TYPE "purchase_order_status" AS ENUM ('draft', 'pending_approval', 'approved', 'partially_received', 'received', 'closed', 'cancelled');

-- CreateEnum
CREATE TYPE "receipt_condition" AS ENUM ('accepted', 'quarantine', 'damaged', 'rejected');

-- CreateEnum
CREATE TYPE "purchase_receipt_status" AS ENUM ('posted', 'reversed');

-- CreateEnum
CREATE TYPE "purchase_invoice_kind" AS ENUM ('invoice', 'debit_note', 'credit_note');

-- CreateEnum
CREATE TYPE "purchase_invoice_status" AS ENUM ('posted', 'voided');

-- CreateEnum
CREATE TYPE "return_resolution" AS ENUM ('refund', 'replacement', 'credit');

-- CreateEnum
CREATE TYPE "purchase_return_status" AS ENUM ('open', 'settled');

-- CreateEnum
CREATE TYPE "obligation_direction" AS ENUM ('payable', 'receivable');

-- CreateEnum
CREATE TYPE "obligation_status" AS ENUM ('open', 'partially_paid', 'paid', 'cancelled');

-- AlterEnum
ALTER TYPE "stock_operation_kind" ADD VALUE 'return_out';

-- CreateTable
CREATE TABLE "stock_cost_layer" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "lot_id" UUID,
    "movement_id" UUID NOT NULL,
    "source_type" VARCHAR(40) NOT NULL,
    "source_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_cost" DECIMAL(18,6) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "unit_cost_base" DECIMAL(18,6),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_cost_layer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchasing_settings" (
    "organization_id" UUID NOT NULL,
    "approval_threshold" DECIMAL(18,4),
    "default_payment_term_days" INTEGER NOT NULL DEFAULT 30,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "purchasing_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "supplier_kind" NOT NULL DEFAULT 'company',
    "name" VARCHAR(200) NOT NULL,
    "trade_name" VARCHAR(200),
    "code" CITEXT,
    "tax_id" VARCHAR(11),
    "tax_condition" "tax_condition",
    "email" CITEXT,
    "phone" VARCHAR(40),
    "address" VARCHAR(300),
    "city" VARCHAR(120),
    "contact_name" VARCHAR(120),
    "currency" CHAR(3),
    "payment_term_days" INTEGER,
    "notes" VARCHAR(2000),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_product" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "supplier_code" VARCHAR(60),
    "cost" DECIMAL(18,4),
    "currency" CHAR(3) NOT NULL,
    "min_quantity" DECIMAL(18,4),
    "multiple" DECIMAL(18,4),
    "lead_time_days" INTEGER,
    "is_preferred" BOOLEAN NOT NULL DEFAULT false,
    "last_cost" DECIMAL(18,4),
    "last_cost_on" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "supplier_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "purchase_order_status" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,6),
    "expected_on" DATE,
    "payment_term_days" INTEGER,
    "note" VARCHAR(1000),
    "supplier_name" VARCHAR(200) NOT NULL,
    "net_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "idempotency_key" UUID,
    "rejection_note" VARCHAR(1000),
    "close_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "purchase_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "variant_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "factor_version" INTEGER NOT NULL,
    "supplier_code" VARCHAR(60),
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price" DECIMAL(18,4) NOT NULL,
    "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "iva_rate" "iva_rate",
    "line_net" DECIMAL(18,4) NOT NULL,
    "line_tax" DECIMAL(18,4) NOT NULL,
    "received_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "rejected_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipt" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "supplier_id" UUID NOT NULL,
    "order_id" UUID,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "purchase_receipt_status" NOT NULL,
    "received_on" DATE NOT NULL,
    "delivery_note" VARCHAR(40),
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,6),
    "note" VARCHAR(1000),
    "net_total" DECIMAL(18,4) NOT NULL,
    "charges_total" DECIMAL(18,4) NOT NULL,
    "operation_id" UUID,
    "reversal_operation_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "reversed_at" TIMESTAMPTZ(6),
    "reversed_by" UUID,
    "reversal_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "purchase_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipt_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID,
    "position" INTEGER NOT NULL,
    "variant_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "factor_version" INTEGER NOT NULL,
    "condition" "receipt_condition" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "lot_id" UUID,
    "location_id" UUID,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "unit_price" DECIMAL(18,4) NOT NULL,
    "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "iva_rate" "iva_rate",
    "line_net" DECIMAL(18,4) NOT NULL,
    "allocated_charges" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(18,6) NOT NULL,
    "unit_cost_base" DECIMAL(18,6),
    "invoiced_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_receipt_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipt_charge" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "description" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "purchase_receipt_charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_invoice" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" "purchase_invoice_kind" NOT NULL,
    "letter" CHAR(1),
    "document_number" VARCHAR(30) NOT NULL,
    "status" "purchase_invoice_status" NOT NULL,
    "issued_on" DATE NOT NULL,
    "due_on" DATE,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,6),
    "net_total" DECIMAL(18,4) NOT NULL,
    "tax_total" DECIMAL(18,4) NOT NULL,
    "other_taxes" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,4) NOT NULL,
    "order_id" UUID,
    "return_id" UUID,
    "obligation_id" UUID,
    "note" VARCHAR(1000),
    "idempotency_key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by" UUID,
    "void_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "purchase_invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_invoice_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "receipt_line_id" UUID,
    "variant_id" UUID,
    "presentation_id" UUID,
    "description" VARCHAR(200) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price" DECIMAL(18,4) NOT NULL,
    "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "iva_rate" "iva_rate",
    "line_net" DECIMAL(18,4) NOT NULL,
    "line_tax" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "purchase_invoice_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "receipt_id" UUID,
    "status" "purchase_return_status" NOT NULL,
    "resolution" "return_resolution" NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "note" VARCHAR(1000),
    "operation_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "settled_at" TIMESTAMPTZ(6),
    "settled_by" UUID,
    "settle_note" VARCHAR(1000),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "purchase_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "receipt_line_id" UUID,
    "position" INTEGER NOT NULL,
    "variant_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "factor_version" INTEGER NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "status" "stock_status" NOT NULL,
    "lot_id" UUID,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "purchase_return_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_obligation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "direction" "obligation_direction" NOT NULL,
    "status" "obligation_status" NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID,
    "source_type" VARCHAR(40) NOT NULL,
    "source_id" UUID NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "paid_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "issued_on" DATE NOT NULL,
    "due_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "finance_obligation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_cost_layer_organization_id_variant_id_occurred_at_idx" ON "stock_cost_layer"("organization_id", "variant_id", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_cost_layer_organization_id_source_type_source_id_idx" ON "stock_cost_layer"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_cost_layer_organization_id_id_key" ON "stock_cost_layer"("organization_id", "id");

-- CreateIndex
CREATE INDEX "supplier_organization_id_is_active_name_idx" ON "supplier"("organization_id", "is_active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_organization_id_code_key" ON "supplier"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_organization_id_tax_id_key" ON "supplier"("organization_id", "tax_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_organization_id_id_key" ON "supplier"("organization_id", "id");

-- CreateIndex
CREATE INDEX "supplier_product_organization_id_variant_id_idx" ON "supplier_product"("organization_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_product_organization_id_supplier_id_presentation_i_key" ON "supplier_product"("organization_id", "supplier_id", "presentation_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_product_organization_id_id_key" ON "supplier_product"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_order_organization_id_branch_id_created_at_idx" ON "purchase_order"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_order_organization_id_supplier_id_created_at_idx" ON "purchase_order"("organization_id", "supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_order_organization_id_status_idx" ON "purchase_order"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_organization_id_number_key" ON "purchase_order"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_organization_id_idempotency_key_key" ON "purchase_order"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_organization_id_id_key" ON "purchase_order"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_order_line_organization_id_order_id_idx" ON "purchase_order_line"("organization_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_line_organization_id_id_key" ON "purchase_order_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_receipt_organization_id_branch_id_created_at_idx" ON "purchase_receipt"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_receipt_organization_id_supplier_id_created_at_idx" ON "purchase_receipt"("organization_id", "supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_receipt_organization_id_order_id_idx" ON "purchase_receipt"("organization_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipt_organization_id_number_key" ON "purchase_receipt"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipt_organization_id_idempotency_key_key" ON "purchase_receipt"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipt_organization_id_id_key" ON "purchase_receipt"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_receipt_line_organization_id_receipt_id_idx" ON "purchase_receipt_line"("organization_id", "receipt_id");

-- CreateIndex
CREATE INDEX "purchase_receipt_line_organization_id_order_line_id_idx" ON "purchase_receipt_line"("organization_id", "order_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipt_line_organization_id_id_key" ON "purchase_receipt_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_receipt_charge_organization_id_receipt_id_idx" ON "purchase_receipt_charge"("organization_id", "receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipt_charge_organization_id_id_key" ON "purchase_receipt_charge"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_invoice_organization_id_supplier_id_issued_on_idx" ON "purchase_invoice"("organization_id", "supplier_id", "issued_on");

-- CreateIndex
CREATE INDEX "purchase_invoice_organization_id_branch_id_created_at_idx" ON "purchase_invoice"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoice_organization_id_number_key" ON "purchase_invoice"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoice_organization_id_idempotency_key_key" ON "purchase_invoice"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoice_organization_id_id_key" ON "purchase_invoice"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_invoice_line_organization_id_invoice_id_idx" ON "purchase_invoice_line"("organization_id", "invoice_id");

-- CreateIndex
CREATE INDEX "purchase_invoice_line_organization_id_receipt_line_id_idx" ON "purchase_invoice_line"("organization_id", "receipt_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoice_line_organization_id_id_key" ON "purchase_invoice_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_return_organization_id_supplier_id_created_at_idx" ON "purchase_return"("organization_id", "supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_return_organization_id_branch_id_created_at_idx" ON "purchase_return"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_organization_id_number_key" ON "purchase_return"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_organization_id_idempotency_key_key" ON "purchase_return"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_organization_id_id_key" ON "purchase_return"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_return_line_organization_id_return_id_idx" ON "purchase_return_line"("organization_id", "return_id");

-- CreateIndex
CREATE INDEX "purchase_return_line_organization_id_receipt_line_id_idx" ON "purchase_return_line"("organization_id", "receipt_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_line_organization_id_id_key" ON "purchase_return_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_obligation_organization_id_supplier_id_status_idx" ON "finance_obligation"("organization_id", "supplier_id", "status");

-- CreateIndex
CREATE INDEX "finance_obligation_organization_id_status_due_on_idx" ON "finance_obligation"("organization_id", "status", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "finance_obligation_organization_id_number_key" ON "finance_obligation"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "finance_obligation_organization_id_source_type_source_id_key" ON "finance_obligation"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_obligation_organization_id_id_key" ON "finance_obligation"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "supplier_product" ADD CONSTRAINT "supplier_product_organization_id_supplier_id_fkey" FOREIGN KEY ("organization_id", "supplier_id") REFERENCES "supplier"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_organization_id_order_id_fkey" FOREIGN KEY ("organization_id", "order_id") REFERENCES "purchase_order"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_receipt_line" ADD CONSTRAINT "purchase_receipt_line_organization_id_receipt_id_fkey" FOREIGN KEY ("organization_id", "receipt_id") REFERENCES "purchase_receipt"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_receipt_charge" ADD CONSTRAINT "purchase_receipt_charge_organization_id_receipt_id_fkey" FOREIGN KEY ("organization_id", "receipt_id") REFERENCES "purchase_receipt"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_invoice_line" ADD CONSTRAINT "purchase_invoice_line_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "purchase_invoice"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "purchase_return_line_organization_id_return_id_fkey" FOREIGN KEY ("organization_id", "return_id") REFERENCES "purchase_return"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- =============================================================================
-- Ajustes manuales
-- =============================================================================

-- Relaciones compuestas por organización (sin back-relations en Prisma).
ALTER TABLE purchasing_settings ADD CONSTRAINT purchasing_settings_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE purchasing_settings ADD CONSTRAINT purchasing_settings_values
  CHECK ((approval_threshold IS NULL OR approval_threshold >= 0)
    AND default_payment_term_days BETWEEN 0 AND 365);

ALTER TABLE supplier ADD CONSTRAINT supplier_payment_term
  CHECK (payment_term_days IS NULL OR payment_term_days BETWEEN 0 AND 365);

ALTER TABLE supplier_product ADD CONSTRAINT supplier_product_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE supplier_product ADD CONSTRAINT supplier_product_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE supplier_product ADD CONSTRAINT supplier_product_values CHECK (
  (cost IS NULL OR cost >= 0) AND (min_quantity IS NULL OR min_quantity > 0)
  AND (multiple IS NULL OR multiple > 0) AND (lead_time_days IS NULL OR lead_time_days >= 0));
-- Un solo proveedor preferido por variante.
CREATE UNIQUE INDEX supplier_product_preferred ON supplier_product (organization_id, variant_id)
  WHERE is_preferred;

ALTER TABLE purchase_order ADD CONSTRAINT purchase_order_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_order ADD CONSTRAINT purchase_order_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_order ADD CONSTRAINT purchase_order_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_order ADD CONSTRAINT purchase_order_values CHECK (
  (exchange_rate IS NULL OR exchange_rate > 0) AND net_total >= 0 AND tax_total >= 0 AND total >= 0);

ALTER TABLE purchase_order_line ADD CONSTRAINT purchase_order_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_order_line ADD CONSTRAINT purchase_order_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_order_line ADD CONSTRAINT purchase_order_line_values CHECK (
  quantity > 0 AND unit_price >= 0 AND discount_percent BETWEEN 0 AND 100
  AND received_quantity >= 0 AND rejected_quantity >= 0 AND returned_quantity >= 0);

ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_order_fkey
  FOREIGN KEY (organization_id, order_id) REFERENCES purchase_order (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_operation_fkey
  FOREIGN KEY (organization_id, operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_reversal_fkey
  FOREIGN KEY (organization_id, reversal_operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt ADD CONSTRAINT purchase_receipt_values CHECK (
  (exchange_rate IS NULL OR exchange_rate > 0) AND net_total >= 0 AND charges_total >= 0);

ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_order_line_fkey
  FOREIGN KEY (organization_id, order_line_id) REFERENCES purchase_order_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_location_fkey
  FOREIGN KEY (organization_id, location_id) REFERENCES location (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_receipt_line ADD CONSTRAINT purchase_receipt_line_values CHECK (
  quantity > 0 AND base_quantity > 0 AND unit_price >= 0 AND discount_percent BETWEEN 0 AND 100
  AND allocated_charges >= 0 AND unit_cost >= 0 AND invoiced_quantity >= 0
  AND returned_quantity >= 0 AND returned_quantity <= quantity);

ALTER TABLE purchase_receipt_charge ADD CONSTRAINT purchase_receipt_charge_amount CHECK (amount > 0);

ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_order_fkey
  FOREIGN KEY (organization_id, order_id) REFERENCES purchase_order (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_return_fkey
  FOREIGN KEY (organization_id, return_id) REFERENCES purchase_return (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_obligation_fkey
  FOREIGN KEY (organization_id, obligation_id) REFERENCES finance_obligation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice ADD CONSTRAINT purchase_invoice_values CHECK (
  (exchange_rate IS NULL OR exchange_rate > 0) AND net_total >= 0 AND tax_total >= 0
  AND other_taxes >= 0 AND total >= 0 AND (letter IS NULL OR letter IN ('A','B','C','M','E','X')));
-- Un comprobante del proveedor se registra una sola vez (salvo que se haya anulado).
CREATE UNIQUE INDEX purchase_invoice_document ON purchase_invoice
  (organization_id, supplier_id, kind, letter, document_number) NULLS NOT DISTINCT
  WHERE status <> 'voided';

ALTER TABLE purchase_invoice_line ADD CONSTRAINT purchase_invoice_line_receipt_line_fkey
  FOREIGN KEY (organization_id, receipt_line_id) REFERENCES purchase_receipt_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice_line ADD CONSTRAINT purchase_invoice_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice_line ADD CONSTRAINT purchase_invoice_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_invoice_line ADD CONSTRAINT purchase_invoice_line_values CHECK (
  quantity > 0 AND unit_price >= 0 AND discount_percent BETWEEN 0 AND 100);

ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_receipt_fkey
  FOREIGN KEY (organization_id, receipt_id) REFERENCES purchase_receipt (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_operation_fkey
  FOREIGN KEY (organization_id, operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return ADD CONSTRAINT purchase_return_amount CHECK (amount >= 0);

ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_receipt_line_fkey
  FOREIGN KEY (organization_id, receipt_line_id) REFERENCES purchase_receipt_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_values CHECK (
  quantity > 0 AND base_quantity > 0 AND unit_cost >= 0 AND amount >= 0);

ALTER TABLE stock_cost_layer ADD CONSTRAINT stock_cost_layer_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_cost_layer ADD CONSTRAINT stock_cost_layer_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_cost_layer ADD CONSTRAINT stock_cost_layer_lot_fkey
  FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lot (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_cost_layer ADD CONSTRAINT stock_cost_layer_movement_fkey
  FOREIGN KEY (organization_id, movement_id) REFERENCES stock_movement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_cost_layer ADD CONSTRAINT stock_cost_layer_values
  CHECK (quantity <> 0 AND unit_cost >= 0 AND (unit_cost_base IS NULL OR unit_cost_base >= 0));

ALTER TABLE finance_obligation ADD CONSTRAINT finance_obligation_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_obligation ADD CONSTRAINT finance_obligation_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_obligation ADD CONSTRAINT finance_obligation_values
  CHECK (amount > 0 AND paid_amount >= 0 AND paid_amount <= amount);

-- Libros de sólo inserción: capas de costo y líneas de documentos confirmados.
CREATE TRIGGER stock_cost_layer_append_only BEFORE UPDATE OR DELETE ON stock_cost_layer
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER purchase_receipt_charge_append_only BEFORE UPDATE OR DELETE ON purchase_receipt_charge
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER purchase_invoice_line_append_only BEFORE UPDATE OR DELETE ON purchase_invoice_line
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER purchase_return_line_append_only BEFORE UPDATE OR DELETE ON purchase_return_line
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON purchasing_settings, supplier, supplier_product, purchase_order,
  purchase_order_line, purchase_receipt, purchase_receipt_line, purchase_invoice, purchase_return,
  finance_obligation TO commerce_app;
-- La relación proveedor-producto se quita; las líneas de una orden en borrador se reemplazan.
GRANT DELETE ON supplier_product, purchase_order_line TO commerce_app;
GRANT SELECT, INSERT ON stock_cost_layer, purchase_receipt_charge, purchase_invoice_line,
  purchase_return_line TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'stock_cost_layer', 'purchasing_settings', 'supplier', 'supplier_product', 'purchase_order',
    'purchase_order_line', 'purchase_receipt', 'purchase_receipt_line', 'purchase_receipt_charge',
    'purchase_invoice', 'purchase_invoice_line', 'purchase_return', 'purchase_return_line',
    'finance_obligation'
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
