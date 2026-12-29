-- Etapa 5: Clientes y cuenta corriente, ventas, pedidos y POS, caja y pagos mínimos (P01) y facturación electrónica con ARCA (P02).

-- CreateEnum
CREATE TYPE "customer_kind" AS ENUM ('person', 'company');

-- CreateEnum
CREATE TYPE "customer_doc_type" AS ENUM ('cuit', 'cuil', 'dni', 'passport', 'other');

-- CreateEnum
CREATE TYPE "account_entry_kind" AS ENUM ('charge', 'payment', 'credit', 'adjustment');

-- CreateEnum
CREATE TYPE "cash_shift_status" AS ENUM ('open', 'closed');

-- CreateEnum
CREATE TYPE "cash_movement_kind" AS ENUM ('opening', 'sale', 'refund', 'account_payment');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('cash', 'debit_card', 'credit_card', 'transfer', 'qr', 'wallet', 'other');

-- CreateEnum
CREATE TYPE "payment_direction" AS ENUM ('inbound', 'refund');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('pending', 'confirmed', 'rejected');

-- CreateEnum
CREATE TYPE "sale_status" AS ENUM ('draft', 'confirmed', 'cancelled');

-- CreateEnum
CREATE TYPE "delivery_mode" AS ENUM ('immediate', 'pickup', 'delivery');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('pending', 'partial', 'delivered');

-- CreateEnum
CREATE TYPE "sale_payment_status" AS ENUM ('unpaid', 'partial', 'paid');

-- CreateEnum
CREATE TYPE "refund_mode" AS ENUM ('payment', 'account', 'exchange', 'none');

-- CreateEnum
CREATE TYPE "fiscal_environment" AS ENUM ('simulated', 'homologation', 'production');

-- CreateEnum
CREATE TYPE "fiscal_document_kind" AS ENUM ('invoice', 'credit_note');

-- CreateEnum
CREATE TYPE "fiscal_document_status" AS ENUM ('pending', 'authorized', 'rejected');

-- AlterEnum
ALTER TYPE "price_list_scope" ADD VALUE 'customer';

-- AlterEnum
ALTER TYPE "stock_operation_kind" ADD VALUE 'sale';

-- CreateTable
CREATE TABLE "customer_group" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "price_list_id" UUID,
    "discount_percent" DECIMAL(7,4),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "customer_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "customer_kind" NOT NULL DEFAULT 'person',
    "name" VARCHAR(200) NOT NULL,
    "trade_name" VARCHAR(200),
    "code" CITEXT,
    "doc_type" "customer_doc_type",
    "doc_number" VARCHAR(20),
    "tax_condition" "tax_condition",
    "email" CITEXT,
    "phone" VARCHAR(40),
    "address" VARCHAR(300),
    "city" VARCHAR(120),
    "notes" VARCHAR(2000),
    "group_id" UUID,
    "price_list_id" UUID,
    "discount_percent" DECIMAL(7,4),
    "credit_enabled" BOOLEAN NOT NULL DEFAULT false,
    "credit_limit" DECIMAL(18,4),
    "credit_term_days" INTEGER NOT NULL DEFAULT 30,
    "block_on_overdue" BOOLEAN NOT NULL DEFAULT true,
    "crm_contact_id" VARCHAR(100),
    "merged_into_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_account_entry" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "kind" "account_entry_kind" NOT NULL,
    "side" VARCHAR(6) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "open_amount" DECIMAL(18,4) NOT NULL,
    "issued_on" DATE NOT NULL,
    "due_on" DATE,
    "description" VARCHAR(300) NOT NULL,
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "branch_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "customer_account_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_account_allocation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "debit_entry_id" UUID NOT NULL,
    "credit_entry_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "customer_account_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_register" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "cash_register_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_shift" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "register_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "status" "cash_shift_status" NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "opened_by" UUID NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "note" VARCHAR(1000),
    "close_note" VARCHAR(1000),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "cash_shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_shift_count" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "expected" DECIMAL(18,4) NOT NULL,
    "declared" DECIMAL(18,4) NOT NULL,
    "difference" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "cash_shift_count_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_movement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "kind" "cash_movement_kind" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "payment_id" UUID,
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "cash_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transaction" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "direction" "payment_direction" NOT NULL,
    "method" "payment_method" NOT NULL,
    "status" "payment_status" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "tendered" DECIMAL(18,4),
    "change" DECIMAL(18,4),
    "reference" VARCHAR(100),
    "card_brand" VARCHAR(40),
    "installments" INTEGER,
    "source_type" VARCHAR(40) NOT NULL,
    "source_id" UUID NOT NULL,
    "customer_id" UUID,
    "branch_id" UUID NOT NULL,
    "shift_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "payment_transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_settings" (
    "organization_id" UUID NOT NULL,
    "max_discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 10,
    "reserve_orders" BOOLEAN NOT NULL DEFAULT true,
    "order_validity_days" INTEGER DEFAULT 7,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "sales_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "sale" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20),
    "order_number" VARCHAR(20),
    "status" "sale_status" NOT NULL,
    "held" BOOLEAN NOT NULL DEFAULT false,
    "held_label" VARCHAR(80),
    "channel" VARCHAR(20) NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "customer_id" UUID,
    "customer_snapshot" JSONB,
    "currency" CHAR(3) NOT NULL,
    "global_discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "gross_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "paid_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "pending_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returned_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "payment_status" "sale_payment_status" NOT NULL DEFAULT 'unpaid',
    "delivery_mode" "delivery_mode" NOT NULL DEFAULT 'immediate',
    "delivery_status" "delivery_status" NOT NULL DEFAULT 'pending',
    "delivery_address" VARCHAR(300),
    "delivery_on" DATE,
    "reserved" BOOLEAN NOT NULL DEFAULT false,
    "note" VARCHAR(1000),
    "exchange_of_return_id" UUID,
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "confirmed_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "presentation_id" UUID NOT NULL,
    "item" JSONB NOT NULL,
    "factor" DECIMAL(18,6) NOT NULL,
    "factor_version" INTEGER NOT NULL,
    "tracks_stock" BOOLEAN NOT NULL,
    "iva_rate" "iva_rate",
    "quantity" DECIMAL(18,4) NOT NULL,
    "list_price" DECIMAL(18,4),
    "price_list_id" UUID,
    "tax_included" BOOLEAN NOT NULL,
    "unit_price" DECIMAL(18,4) NOT NULL,
    "price_overridden" BOOLEAN NOT NULL DEFAULT false,
    "promotion_discount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "promotions" JSONB NOT NULL DEFAULT '[]',
    "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net" DECIMAL(18,4) NOT NULL,
    "tax" DECIMAL(18,4) NOT NULL,
    "total" DECIMAL(18,4) NOT NULL,
    "delivered_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reservation_id" UUID,
    "lot_id" UUID,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "sale_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_delivery" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "sale_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "operation_id" UUID,
    "note" VARCHAR(300),
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "sale_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_delivery_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "sale_line_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "lot_id" UUID,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "sale_delivery_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "sale_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "customer_id" UUID,
    "reason" VARCHAR(40) NOT NULL,
    "note" VARCHAR(1000),
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "refund_mode" "refund_mode" NOT NULL,
    "operation_id" UUID,
    "exchange_sale_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "sale_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "sale_line_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "status" "stock_status",
    "amount" DECIMAL(18,4) NOT NULL,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "sale_return_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_settings" (
    "organization_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "environment" "fiscal_environment" NOT NULL DEFAULT 'simulated',
    "cuit" VARCHAR(11),
    "legal_name" VARCHAR(200),
    "tax_condition" "tax_condition",
    "gross_income" VARCHAR(40),
    "activity_start" DATE,
    "address" VARCHAR(300),
    "anonymous_limit" DECIMAL(18,4),
    "certificate" TEXT,
    "private_key" TEXT,
    "certificate_expires_at" TIMESTAMPTZ(6),
    "access_ticket" TEXT,
    "access_ticket_expires_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "fiscal_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "fiscal_point_of_sale" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_point_of_sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_document" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_type" VARCHAR(40) NOT NULL,
    "source_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "environment" "fiscal_environment" NOT NULL,
    "kind" "fiscal_document_kind" NOT NULL,
    "letter" CHAR(1) NOT NULL,
    "type_code" INTEGER NOT NULL,
    "point_of_sale" INTEGER NOT NULL,
    "number" INTEGER,
    "status" "fiscal_document_status" NOT NULL,
    "issued_on" DATE NOT NULL,
    "receiver" JSONB NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "net_taxed" DECIMAL(18,2) NOT NULL,
    "net_untaxed" DECIMAL(18,2) NOT NULL,
    "exempt" DECIMAL(18,2) NOT NULL,
    "tax_total" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "taxes" JSONB NOT NULL DEFAULT '[]',
    "associated_id" UUID,
    "cae" VARCHAR(20),
    "cae_due_on" DATE,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(1000),
    "observations" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "authorized_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "fiscal_document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_group_organization_id_name_key" ON "customer_group"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "customer_group_organization_id_id_key" ON "customer_group"("organization_id", "id");

-- CreateIndex
CREATE INDEX "customer_organization_id_is_active_name_idx" ON "customer"("organization_id", "is_active", "name");

-- CreateIndex
CREATE INDEX "customer_organization_id_doc_number_idx" ON "customer"("organization_id", "doc_number");

-- CreateIndex
CREATE UNIQUE INDEX "customer_organization_id_code_key" ON "customer"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "customer_organization_id_id_key" ON "customer"("organization_id", "id");

-- CreateIndex
CREATE INDEX "customer_account_entry_organization_id_customer_id_currency_idx" ON "customer_account_entry"("organization_id", "customer_id", "currency", "issued_on");

-- CreateIndex
CREATE INDEX "customer_account_entry_organization_id_source_type_source_i_idx" ON "customer_account_entry"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_account_entry_organization_id_number_key" ON "customer_account_entry"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "customer_account_entry_organization_id_id_key" ON "customer_account_entry"("organization_id", "id");

-- CreateIndex
CREATE INDEX "customer_account_allocation_organization_id_debit_entry_id_idx" ON "customer_account_allocation"("organization_id", "debit_entry_id");

-- CreateIndex
CREATE INDEX "customer_account_allocation_organization_id_credit_entry_id_idx" ON "customer_account_allocation"("organization_id", "credit_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_account_allocation_organization_id_id_key" ON "customer_account_allocation"("organization_id", "id");

-- CreateIndex
CREATE INDEX "cash_register_organization_id_branch_id_idx" ON "cash_register"("organization_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_register_organization_id_code_key" ON "cash_register"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "cash_register_organization_id_id_key" ON "cash_register"("organization_id", "id");

-- CreateIndex
CREATE INDEX "cash_shift_organization_id_register_id_status_idx" ON "cash_shift"("organization_id", "register_id", "status");

-- CreateIndex
CREATE INDEX "cash_shift_organization_id_branch_id_opened_at_idx" ON "cash_shift"("organization_id", "branch_id", "opened_at");

-- CreateIndex
CREATE UNIQUE INDEX "cash_shift_organization_id_number_key" ON "cash_shift"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "cash_shift_organization_id_id_key" ON "cash_shift"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_shift_count_organization_id_shift_id_currency_key" ON "cash_shift_count"("organization_id", "shift_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "cash_shift_count_organization_id_id_key" ON "cash_shift_count"("organization_id", "id");

-- CreateIndex
CREATE INDEX "cash_movement_organization_id_shift_id_created_at_idx" ON "cash_movement"("organization_id", "shift_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "cash_movement_organization_id_id_key" ON "cash_movement"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_transaction_organization_id_source_type_source_id_idx" ON "payment_transaction"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "payment_transaction_organization_id_status_created_at_idx" ON "payment_transaction"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "payment_transaction_organization_id_branch_id_created_at_idx" ON "payment_transaction"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transaction_organization_id_number_key" ON "payment_transaction"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transaction_organization_id_id_key" ON "payment_transaction"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_organization_id_status_created_at_idx" ON "sale"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "sale_organization_id_branch_id_created_at_idx" ON "sale"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "sale_organization_id_customer_id_created_at_idx" ON "sale"("organization_id", "customer_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sale_organization_id_number_key" ON "sale"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_organization_id_order_number_key" ON "sale"("organization_id", "order_number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_organization_id_idempotency_key_key" ON "sale"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sale_organization_id_id_key" ON "sale"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_line_organization_id_sale_id_idx" ON "sale_line"("organization_id", "sale_id");

-- CreateIndex
CREATE INDEX "sale_line_organization_id_variant_id_idx" ON "sale_line"("organization_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_line_organization_id_id_key" ON "sale_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_delivery_organization_id_sale_id_idx" ON "sale_delivery"("organization_id", "sale_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_delivery_organization_id_number_key" ON "sale_delivery"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_delivery_organization_id_idempotency_key_key" ON "sale_delivery"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sale_delivery_organization_id_id_key" ON "sale_delivery"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_delivery_line_organization_id_delivery_id_idx" ON "sale_delivery_line"("organization_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_delivery_line_organization_id_id_key" ON "sale_delivery_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_return_organization_id_sale_id_idx" ON "sale_return"("organization_id", "sale_id");

-- CreateIndex
CREATE INDEX "sale_return_organization_id_branch_id_created_at_idx" ON "sale_return"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_organization_id_number_key" ON "sale_return"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_organization_id_idempotency_key_key" ON "sale_return"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_organization_id_id_key" ON "sale_return"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sale_return_line_organization_id_return_id_idx" ON "sale_return_line"("organization_id", "return_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_line_organization_id_id_key" ON "sale_return_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "fiscal_point_of_sale_organization_id_branch_id_idx" ON "fiscal_point_of_sale"("organization_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_point_of_sale_organization_id_number_key" ON "fiscal_point_of_sale"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_point_of_sale_organization_id_id_key" ON "fiscal_point_of_sale"("organization_id", "id");

-- CreateIndex
CREATE INDEX "fiscal_document_organization_id_status_next_attempt_at_idx" ON "fiscal_document"("organization_id", "status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "fiscal_document_organization_id_branch_id_issued_on_idx" ON "fiscal_document"("organization_id", "branch_id", "issued_on");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_document_organization_id_source_type_source_id_key" ON "fiscal_document"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_document_organization_id_id_key" ON "fiscal_document"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "cash_shift_count" ADD CONSTRAINT "cash_shift_count_organization_id_shift_id_fkey" FOREIGN KEY ("organization_id", "shift_id") REFERENCES "cash_shift"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_organization_id_sale_id_fkey" FOREIGN KEY ("organization_id", "sale_id") REFERENCES "sale"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_delivery_line" ADD CONSTRAINT "sale_delivery_line_organization_id_delivery_id_fkey" FOREIGN KEY ("organization_id", "delivery_id") REFERENCES "sale_delivery"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_organization_id_return_id_fkey" FOREIGN KEY ("organization_id", "return_id") REFERENCES "sale_return"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- =============================================================================
-- Ajustes manuales
-- =============================================================================

-- Clientes ---------------------------------------------------------------------
ALTER TABLE customer_group ADD CONSTRAINT customer_group_price_list_fkey
  FOREIGN KEY (organization_id, price_list_id) REFERENCES price_list (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_group ADD CONSTRAINT customer_group_discount
  CHECK (discount_percent IS NULL OR discount_percent BETWEEN 0 AND 100);

ALTER TABLE customer ADD CONSTRAINT customer_group_fkey
  FOREIGN KEY (organization_id, group_id) REFERENCES customer_group (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer ADD CONSTRAINT customer_price_list_fkey
  FOREIGN KEY (organization_id, price_list_id) REFERENCES price_list (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer ADD CONSTRAINT customer_merged_into_fkey
  FOREIGN KEY (organization_id, merged_into_id) REFERENCES customer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer ADD CONSTRAINT customer_values CHECK (
  (discount_percent IS NULL OR discount_percent BETWEEN 0 AND 100)
  AND (credit_limit IS NULL OR credit_limit >= 0)
  AND credit_term_days BETWEEN 0 AND 365
  AND (merged_into_id IS NULL OR (merged_into_id <> id AND NOT is_active)));

ALTER TABLE customer_account_entry ADD CONSTRAINT customer_account_entry_customer_fkey
  FOREIGN KEY (organization_id, customer_id) REFERENCES customer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_account_entry ADD CONSTRAINT customer_account_entry_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_account_entry ADD CONSTRAINT customer_account_entry_values CHECK (
  amount > 0 AND open_amount >= 0 AND open_amount <= amount AND side IN ('debit', 'credit'));

ALTER TABLE customer_account_allocation ADD CONSTRAINT customer_account_allocation_customer_fkey
  FOREIGN KEY (organization_id, customer_id) REFERENCES customer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_account_allocation ADD CONSTRAINT customer_account_allocation_debit_fkey
  FOREIGN KEY (organization_id, debit_entry_id) REFERENCES customer_account_entry (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_account_allocation ADD CONSTRAINT customer_account_allocation_credit_fkey
  FOREIGN KEY (organization_id, credit_entry_id) REFERENCES customer_account_entry (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE customer_account_allocation ADD CONSTRAINT customer_account_allocation_amount CHECK (amount > 0);

-- Del movimiento de cuenta sólo puede cambiar su saldo abierto.
CREATE FUNCTION app_account_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'customer_account_entry is append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.customer_id, NEW.number, NEW.kind, NEW.side, NEW.currency,
      NEW.amount, NEW.issued_on, NEW.due_on, NEW.description, NEW.source_type, NEW.source_id,
      NEW.branch_id, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.customer_id, OLD.number, OLD.kind, OLD.side, OLD.currency,
      OLD.amount, OLD.issued_on, OLD.due_on, OLD.description, OLD.source_type, OLD.source_id,
      OLD.branch_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'only open_amount can change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER customer_account_entry_guard BEFORE UPDATE OR DELETE ON customer_account_entry
  FOR EACH ROW EXECUTE FUNCTION app_account_entry_guard();

-- Caja --------------------------------------------------------------------------
ALTER TABLE cash_register ADD CONSTRAINT cash_register_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_shift ADD CONSTRAINT cash_shift_register_fkey
  FOREIGN KEY (organization_id, register_id) REFERENCES cash_register (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_shift ADD CONSTRAINT cash_shift_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_shift ADD CONSTRAINT cash_shift_closed CHECK (
  (status = 'open' AND closed_at IS NULL) OR (status = 'closed' AND closed_at IS NOT NULL));
-- Un solo turno abierto por caja.
CREATE UNIQUE INDEX cash_shift_one_open ON cash_shift (organization_id, register_id) WHERE status = 'open';
ALTER TABLE cash_movement ADD CONSTRAINT cash_movement_shift_fkey
  FOREIGN KEY (organization_id, shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_movement ADD CONSTRAINT cash_movement_payment_fkey
  FOREIGN KEY (organization_id, payment_id) REFERENCES payment_transaction (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_movement ADD CONSTRAINT cash_movement_amount CHECK (amount <> 0 OR kind = 'opening');
ALTER TABLE cash_shift_count ADD CONSTRAINT cash_shift_count_values CHECK (expected IS NOT NULL AND declared >= 0);

-- Pagos -------------------------------------------------------------------------
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_customer_fkey
  FOREIGN KEY (organization_id, customer_id) REFERENCES customer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_shift_fkey
  FOREIGN KEY (organization_id, shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_values CHECK (
  amount > 0 AND (tendered IS NULL OR tendered >= amount) AND (change IS NULL OR change >= 0)
  AND (installments IS NULL OR installments BETWEEN 1 AND 60)
  AND (method <> 'cash' OR shift_id IS NOT NULL));

-- Ventas ------------------------------------------------------------------------
ALTER TABLE sales_settings ADD CONSTRAINT sales_settings_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE sales_settings ADD CONSTRAINT sales_settings_values CHECK (
  max_discount_percent BETWEEN 0 AND 100
  AND (order_validity_days IS NULL OR order_validity_days BETWEEN 1 AND 365));

ALTER TABLE sale ADD CONSTRAINT sale_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale ADD CONSTRAINT sale_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale ADD CONSTRAINT sale_customer_fkey
  FOREIGN KEY (organization_id, customer_id) REFERENCES customer (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale ADD CONSTRAINT sale_values CHECK (
  global_discount_percent BETWEEN 0 AND 100 AND gross_total >= 0 AND discount_total >= 0
  AND net_total >= 0 AND tax_total >= 0 AND total >= 0 AND paid_amount >= 0
  AND pending_amount >= 0 AND credit_amount >= 0 AND returned_amount >= 0
  AND (status <> 'confirmed' OR number IS NOT NULL));

ALTER TABLE sale_line ADD CONSTRAINT sale_line_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_line ADD CONSTRAINT sale_line_presentation_fkey
  FOREIGN KEY (organization_id, presentation_id) REFERENCES presentation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_line ADD CONSTRAINT sale_line_reservation_fkey
  FOREIGN KEY (organization_id, reservation_id) REFERENCES stock_reservation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_line ADD CONSTRAINT sale_line_values CHECK (
  quantity > 0 AND unit_price >= 0 AND promotion_discount >= 0 AND discount_percent BETWEEN 0 AND 100
  AND discount_amount >= 0 AND total >= 0 AND delivered_quantity >= 0
  AND delivered_quantity <= quantity AND returned_quantity >= 0 AND returned_quantity <= quantity);

ALTER TABLE sale_delivery ADD CONSTRAINT sale_delivery_sale_fkey
  FOREIGN KEY (organization_id, sale_id) REFERENCES sale (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_delivery ADD CONSTRAINT sale_delivery_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_delivery ADD CONSTRAINT sale_delivery_operation_fkey
  FOREIGN KEY (organization_id, operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_delivery_line ADD CONSTRAINT sale_delivery_line_sale_line_fkey
  FOREIGN KEY (organization_id, sale_line_id) REFERENCES sale_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_delivery_line ADD CONSTRAINT sale_delivery_line_quantity CHECK (quantity > 0);

ALTER TABLE sale_return ADD CONSTRAINT sale_return_sale_fkey
  FOREIGN KEY (organization_id, sale_id) REFERENCES sale (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return ADD CONSTRAINT sale_return_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return ADD CONSTRAINT sale_return_warehouse_fkey
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouse (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return ADD CONSTRAINT sale_return_operation_fkey
  FOREIGN KEY (organization_id, operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return ADD CONSTRAINT sale_return_exchange_fkey
  FOREIGN KEY (organization_id, exchange_sale_id) REFERENCES sale (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return ADD CONSTRAINT sale_return_amount CHECK (amount >= 0);
ALTER TABLE sale_return_line ADD CONSTRAINT sale_return_line_sale_line_fkey
  FOREIGN KEY (organization_id, sale_line_id) REFERENCES sale_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE sale_return_line ADD CONSTRAINT sale_return_line_values CHECK (quantity > 0 AND amount >= 0);

-- Facturación -------------------------------------------------------------------
ALTER TABLE fiscal_settings ADD CONSTRAINT fiscal_settings_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE fiscal_settings ADD CONSTRAINT fiscal_settings_values CHECK (
  (cuit IS NULL OR cuit ~ '^\d{11}$') AND (anonymous_limit IS NULL OR anonymous_limit >= 0));
ALTER TABLE fiscal_point_of_sale ADD CONSTRAINT fiscal_point_of_sale_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE fiscal_point_of_sale ADD CONSTRAINT fiscal_point_of_sale_number CHECK (number BETWEEN 1 AND 99998);
-- Un punto de venta activo por sucursal.
CREATE UNIQUE INDEX fiscal_point_of_sale_branch_active ON fiscal_point_of_sale (organization_id, branch_id)
  WHERE is_active;
ALTER TABLE fiscal_document ADD CONSTRAINT fiscal_document_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE fiscal_document ADD CONSTRAINT fiscal_document_associated_fkey
  FOREIGN KEY (organization_id, associated_id) REFERENCES fiscal_document (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE fiscal_document ADD CONSTRAINT fiscal_document_values CHECK (
  letter IN ('A', 'B', 'C') AND total >= 0
  AND (status <> 'authorized' OR (cae IS NOT NULL AND number IS NOT NULL)));
-- El número autorizado es único por punto de venta y tipo.
CREATE UNIQUE INDEX fiscal_document_number ON fiscal_document
  (organization_id, environment, point_of_sale, type_code, number) WHERE number IS NOT NULL;

-- Libros de sólo inserción.
CREATE TRIGGER customer_account_allocation_append_only BEFORE UPDATE OR DELETE ON customer_account_allocation
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER cash_movement_append_only BEFORE UPDATE OR DELETE ON cash_movement
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER cash_shift_count_append_only BEFORE UPDATE OR DELETE ON cash_shift_count
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER sale_delivery_line_append_only BEFORE UPDATE OR DELETE ON sale_delivery_line
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER sale_return_line_append_only BEFORE UPDATE OR DELETE ON sale_return_line
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON customer_group, customer, customer_account_entry, cash_register,
  cash_shift, payment_transaction, sales_settings, sale, sale_line, sale_delivery, sale_return,
  fiscal_settings, fiscal_point_of_sale, fiscal_document TO commerce_app;
-- Las líneas de una venta en borrador se reemplazan.
GRANT DELETE ON sale_line TO commerce_app;
GRANT SELECT, INSERT ON customer_account_allocation, cash_movement, cash_shift_count,
  sale_delivery_line, sale_return_line TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customer_group', 'customer', 'customer_account_entry', 'customer_account_allocation',
    'cash_register', 'cash_shift', 'cash_shift_count', 'cash_movement', 'payment_transaction',
    'sales_settings', 'sale', 'sale_line', 'sale_delivery', 'sale_delivery_line', 'sale_return',
    'sale_return_line', 'fiscal_settings', 'fiscal_point_of_sale', 'fiscal_document'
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
