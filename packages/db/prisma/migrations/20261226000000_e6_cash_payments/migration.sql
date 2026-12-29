-- CreateEnum
CREATE TYPE "cash_register_kind" AS ENUM ('pos', 'central');

-- CreateEnum
CREATE TYPE "cash_difference_status" AS ENUM ('none', 'pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "cash_transfer_status" AS ENUM ('in_transit', 'received', 'cancelled');

-- CreateEnum
CREATE TYPE "payment_provider_kind" AS ENUM ('card_processor', 'bank', 'wallet', 'gateway', 'other');

-- CreateEnum
CREATE TYPE "settlement_status" AS ENUM ('open', 'partially_credited', 'credited', 'cancelled');

-- CreateEnum
CREATE TYPE "settlement_difference_status" AS ENUM ('none', 'pending', 'resolved');

-- CreateEnum
CREATE TYPE "payment_reversal_kind" AS ENUM ('refund', 'chargeback');

-- CreateEnum
CREATE TYPE "payment_reversal_status" AS ENUM ('done', 'open', 'won', 'lost');

-- CreateEnum
CREATE TYPE "expense_status" AS ENUM ('recorded', 'cancelled');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "cash_movement_kind" ADD VALUE 'income';
ALTER TYPE "cash_movement_kind" ADD VALUE 'withdrawal';
ALTER TYPE "cash_movement_kind" ADD VALUE 'expense';
ALTER TYPE "cash_movement_kind" ADD VALUE 'deposit';
ALTER TYPE "cash_movement_kind" ADD VALUE 'transfer_out';
ALTER TYPE "cash_movement_kind" ADD VALUE 'transfer_in';
ALTER TYPE "cash_movement_kind" ADD VALUE 'adjustment';

-- AlterTable
ALTER TABLE "cash_register" ADD COLUMN     "kind" "cash_register_kind" NOT NULL DEFAULT 'pos';

-- AlterTable
ALTER TABLE "cash_shift" ADD COLUMN     "difference_decided_at" TIMESTAMPTZ(6),
ADD COLUMN     "difference_decided_by" UUID,
ADD COLUMN     "difference_note" VARCHAR(500),
ADD COLUMN     "difference_reason" VARCHAR(500),
ADD COLUMN     "difference_status" "cash_difference_status" NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "cash_shift_count" ADD COLUMN     "remaining" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "withdrawn" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "cash_movement" ADD COLUMN     "reference" VARCHAR(100);

-- AlterTable
ALTER TABLE "payment_transaction" ADD COLUMN     "condition_id" UUID,
ADD COLUMN     "fee_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "financial_cost" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "net_expected" DECIMAL(18,4),
ADD COLUMN     "provider_id" UUID,
ADD COLUMN     "refund_of_id" UUID,
ADD COLUMN     "reversed_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "settlement_expected_on" DATE,
ADD COLUMN     "settlement_id" UUID,
ADD COLUMN     "withholding_amount" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "cash_settings" (
    "organization_id" UUID NOT NULL,
    "difference_tolerance" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "cash_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "cash_audit" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "shift_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "status" "cash_difference_status" NOT NULL,
    "reason" VARCHAR(500),
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "cash_audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_audit_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "audit_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "expected" DECIMAL(18,4) NOT NULL,
    "declared" DECIMAL(18,4) NOT NULL,
    "difference" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "cash_audit_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closure_correction" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "previous_declared" DECIMAL(18,4) NOT NULL,
    "declared" DECIMAL(18,4) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "cash_closure_correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_transfer" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "status" "cash_transfer_status" NOT NULL,
    "from_register_id" UUID NOT NULL,
    "from_shift_id" UUID NOT NULL,
    "to_register_id" UUID NOT NULL,
    "to_shift_id" UUID,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "cash_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_provider" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "kind" "payment_provider_kind" NOT NULL,
    "methods" "payment_method"[],
    "default_for" "payment_method"[],
    "integration" VARCHAR(40) NOT NULL DEFAULT 'manual',
    "credentials" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "payment_provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_condition" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "method" "payment_method",
    "card_brand" CITEXT,
    "installments_from" INTEGER,
    "installments_to" INTEGER,
    "branch_id" UUID,
    "fee_percent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "fixed_fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "financial_cost_percent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "withholding_percent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "settlement_days" INTEGER NOT NULL DEFAULT 0,
    "valid_from" DATE,
    "valid_until" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_condition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_settlement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "provider_id" UUID NOT NULL,
    "reference" VARCHAR(100),
    "source" VARCHAR(20) NOT NULL DEFAULT 'manual',
    "currency" CHAR(3) NOT NULL,
    "settled_on" DATE NOT NULL,
    "gross" DECIMAL(18,4) NOT NULL,
    "fees" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "financial_costs" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "withholdings" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "adjustments" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net" DECIMAL(18,4) NOT NULL,
    "expected_net" DECIMAL(18,4) NOT NULL,
    "credited_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "status" "settlement_status" NOT NULL,
    "difference_status" "settlement_difference_status" NOT NULL DEFAULT 'none',
    "difference_note" VARCHAR(500),
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "payment_settlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_settlement_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "payment_id" UUID,
    "reference" VARCHAR(100),
    "occurred_on" DATE,
    "gross" DECIMAL(18,4) NOT NULL,
    "fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net" DECIMAL(18,4) NOT NULL,
    "expected_net" DECIMAL(18,4),
    "match" VARCHAR(20) NOT NULL,

    CONSTRAINT "payment_settlement_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_settlement_credit" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "credited_on" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "reference" VARCHAR(100),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "payment_settlement_credit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_reversal" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "payment_id" UUID NOT NULL,
    "kind" "payment_reversal_kind" NOT NULL,
    "status" "payment_reversal_status" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "refund_payment_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "payment_reversal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_expense_category" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_expense_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_expense" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "status" "expense_status" NOT NULL,
    "category_id" UUID,
    "branch_id" UUID,
    "supplier_id" UUID,
    "description" VARCHAR(300) NOT NULL,
    "receipt" VARCHAR(100),
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "issued_on" DATE NOT NULL,
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "finance_expense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_audit_organization_id_shift_id_idx" ON "cash_audit"("organization_id", "shift_id");

-- CreateIndex
CREATE INDEX "cash_audit_organization_id_status_idx" ON "cash_audit"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "cash_audit_organization_id_number_key" ON "cash_audit"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "cash_audit_organization_id_id_key" ON "cash_audit"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_audit_line_organization_id_audit_id_currency_key" ON "cash_audit_line"("organization_id", "audit_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "cash_audit_line_organization_id_id_key" ON "cash_audit_line"("organization_id", "id");

-- CreateIndex
CREATE INDEX "cash_closure_correction_organization_id_shift_id_created_at_idx" ON "cash_closure_correction"("organization_id", "shift_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closure_correction_organization_id_id_key" ON "cash_closure_correction"("organization_id", "id");

-- CreateIndex
CREATE INDEX "cash_transfer_organization_id_status_to_register_id_idx" ON "cash_transfer"("organization_id", "status", "to_register_id");

-- CreateIndex
CREATE INDEX "cash_transfer_organization_id_from_register_id_created_at_idx" ON "cash_transfer"("organization_id", "from_register_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transfer_organization_id_number_key" ON "cash_transfer"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transfer_organization_id_id_key" ON "cash_transfer"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_organization_id_name_key" ON "payment_provider"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_organization_id_id_key" ON "payment_provider"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_condition_organization_id_provider_id_idx" ON "payment_condition"("organization_id", "provider_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_condition_organization_id_id_key" ON "payment_condition"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_settlement_organization_id_provider_id_settled_on_idx" ON "payment_settlement"("organization_id", "provider_id", "settled_on");

-- CreateIndex
CREATE UNIQUE INDEX "payment_settlement_organization_id_number_key" ON "payment_settlement"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_settlement_organization_id_id_key" ON "payment_settlement"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_settlement_line_organization_id_settlement_id_idx" ON "payment_settlement_line"("organization_id", "settlement_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_settlement_line_organization_id_id_key" ON "payment_settlement_line"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_settlement_credit_organization_id_id_key" ON "payment_settlement_credit"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_reversal_organization_id_payment_id_idx" ON "payment_reversal"("organization_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_reversal_organization_id_kind_status_idx" ON "payment_reversal"("organization_id", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversal_organization_id_number_key" ON "payment_reversal"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversal_organization_id_id_key" ON "payment_reversal"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_expense_category_organization_id_name_key" ON "finance_expense_category"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "finance_expense_category_organization_id_id_key" ON "finance_expense_category"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_expense_organization_id_issued_on_idx" ON "finance_expense"("organization_id", "issued_on");

-- CreateIndex
CREATE INDEX "finance_expense_organization_id_category_id_idx" ON "finance_expense"("organization_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_expense_organization_id_number_key" ON "finance_expense"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "finance_expense_organization_id_id_key" ON "finance_expense"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_transaction_organization_id_provider_id_settlement__idx" ON "payment_transaction"("organization_id", "provider_id", "settlement_id");

-- AddForeignKey
ALTER TABLE "cash_audit_line" ADD CONSTRAINT "cash_audit_line_organization_id_audit_id_fkey" FOREIGN KEY ("organization_id", "audit_id") REFERENCES "cash_audit"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_settlement_line" ADD CONSTRAINT "payment_settlement_line_organization_id_settlement_id_fkey" FOREIGN KEY ("organization_id", "settlement_id") REFERENCES "payment_settlement"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_settlement_credit" ADD CONSTRAINT "payment_settlement_credit_organization_id_settlement_id_fkey" FOREIGN KEY ("organization_id", "settlement_id") REFERENCES "payment_settlement"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- =============================================================================
-- Ajustes manuales
-- =============================================================================

-- Caja --------------------------------------------------------------------------
ALTER TABLE cash_settings ADD CONSTRAINT cash_settings_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE cash_settings ADD CONSTRAINT cash_settings_values CHECK (difference_tolerance >= 0);

ALTER TABLE cash_shift_count ADD CONSTRAINT cash_shift_count_withdrawn CHECK (
  withdrawn >= 0 AND remaining >= 0 AND withdrawn <= declared);
ALTER TABLE cash_shift ADD CONSTRAINT cash_shift_difference CHECK (
  difference_status IN ('none', 'pending') OR difference_decided_at IS NOT NULL);

ALTER TABLE cash_audit ADD CONSTRAINT cash_audit_shift_fkey
  FOREIGN KEY (organization_id, shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_audit ADD CONSTRAINT cash_audit_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_audit_line ADD CONSTRAINT cash_audit_line_declared CHECK (declared >= 0);

ALTER TABLE cash_closure_correction ADD CONSTRAINT cash_closure_correction_shift_fkey
  FOREIGN KEY (organization_id, shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_closure_correction ADD CONSTRAINT cash_closure_correction_values CHECK (
  declared >= 0 AND declared <> previous_declared);

ALTER TABLE cash_transfer ADD CONSTRAINT cash_transfer_from_register_fkey
  FOREIGN KEY (organization_id, from_register_id) REFERENCES cash_register (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_transfer ADD CONSTRAINT cash_transfer_to_register_fkey
  FOREIGN KEY (organization_id, to_register_id) REFERENCES cash_register (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_transfer ADD CONSTRAINT cash_transfer_from_shift_fkey
  FOREIGN KEY (organization_id, from_shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_transfer ADD CONSTRAINT cash_transfer_to_shift_fkey
  FOREIGN KEY (organization_id, to_shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE cash_transfer ADD CONSTRAINT cash_transfer_values CHECK (
  amount > 0 AND from_register_id <> to_register_id
  AND (status <> 'received' OR (to_shift_id IS NOT NULL AND received_at IS NOT NULL))
  AND (status <> 'cancelled' OR cancelled_at IS NOT NULL));

-- Pagos -------------------------------------------------------------------------
ALTER TABLE payment_provider ADD CONSTRAINT payment_provider_default_for CHECK (default_for <@ methods);
ALTER TABLE payment_condition ADD CONSTRAINT payment_condition_provider_fkey
  FOREIGN KEY (organization_id, provider_id) REFERENCES payment_provider (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_condition ADD CONSTRAINT payment_condition_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_condition ADD CONSTRAINT payment_condition_values CHECK (
  fee_percent BETWEEN 0 AND 100 AND financial_cost_percent BETWEEN 0 AND 100
  AND withholding_percent BETWEEN 0 AND 100 AND fixed_fee >= 0
  AND settlement_days BETWEEN 0 AND 365
  AND (installments_from IS NULL OR installments_from BETWEEN 1 AND 60)
  AND (installments_to IS NULL OR installments_to BETWEEN 1 AND 60)
  AND (installments_from IS NULL OR installments_to IS NULL OR installments_from <= installments_to)
  AND (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until));

ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_provider_fkey
  FOREIGN KEY (organization_id, provider_id) REFERENCES payment_provider (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_condition_fkey
  FOREIGN KEY (organization_id, condition_id) REFERENCES payment_condition (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_settlement_fkey
  FOREIGN KEY (organization_id, settlement_id) REFERENCES payment_settlement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_refund_of_fkey
  FOREIGN KEY (organization_id, refund_of_id) REFERENCES payment_transaction (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_costs CHECK (
  fee_amount >= 0 AND financial_cost >= 0 AND withholding_amount >= 0
  AND reversed_amount >= 0 AND reversed_amount <= amount
  AND (refund_of_id IS NULL OR refund_of_id <> id));

ALTER TABLE payment_settlement ADD CONSTRAINT payment_settlement_provider_fkey
  FOREIGN KEY (organization_id, provider_id) REFERENCES payment_provider (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_settlement ADD CONSTRAINT payment_settlement_values CHECK (
  fees >= 0 AND financial_costs >= 0 AND withholdings >= 0 AND credited_amount >= 0
  AND source IN ('manual', 'import')
  AND (status <> 'cancelled' OR credited_amount = 0));
ALTER TABLE payment_settlement_line ADD CONSTRAINT payment_settlement_line_payment_fkey
  FOREIGN KEY (organization_id, payment_id) REFERENCES payment_transaction (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_settlement_line ADD CONSTRAINT payment_settlement_line_match CHECK (
  match IN ('ok', 'amount_difference', 'unmatched', 'missing')
  AND (match <> 'unmatched' OR payment_id IS NULL)
  AND (match = 'unmatched' OR payment_id IS NOT NULL));
ALTER TABLE payment_settlement_credit ADD CONSTRAINT payment_settlement_credit_amount CHECK (amount > 0);

ALTER TABLE payment_reversal ADD CONSTRAINT payment_reversal_payment_fkey
  FOREIGN KEY (organization_id, payment_id) REFERENCES payment_transaction (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_reversal ADD CONSTRAINT payment_reversal_refund_payment_fkey
  FOREIGN KEY (organization_id, refund_payment_id) REFERENCES payment_transaction (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_reversal ADD CONSTRAINT payment_reversal_values CHECK (
  amount > 0
  AND (kind = 'refund' AND status = 'done' OR kind = 'chargeback' AND status IN ('open', 'won', 'lost')));

-- Finanzas ----------------------------------------------------------------------
ALTER TABLE finance_expense ADD CONSTRAINT finance_expense_category_fkey
  FOREIGN KEY (organization_id, category_id) REFERENCES finance_expense_category (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_expense ADD CONSTRAINT finance_expense_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_expense ADD CONSTRAINT finance_expense_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_expense ADD CONSTRAINT finance_expense_values CHECK (
  amount > 0 AND (status <> 'cancelled' OR cancelled_at IS NOT NULL));

-- Libros de sólo inserción.
CREATE TRIGGER cash_audit_line_append_only BEFORE UPDATE OR DELETE ON cash_audit_line
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER cash_closure_correction_append_only BEFORE UPDATE OR DELETE ON cash_closure_correction
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();
CREATE TRIGGER payment_settlement_credit_append_only BEFORE UPDATE OR DELETE ON payment_settlement_credit
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON cash_settings, cash_audit, cash_transfer, payment_provider,
  payment_condition, payment_settlement, payment_settlement_line, payment_reversal,
  finance_expense_category, finance_expense TO commerce_app;
GRANT SELECT, INSERT ON cash_audit_line, cash_closure_correction, payment_settlement_credit TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'cash_settings', 'cash_audit', 'cash_audit_line', 'cash_closure_correction', 'cash_transfer',
    'payment_provider', 'payment_condition', 'payment_settlement', 'payment_settlement_line',
    'payment_settlement_credit', 'payment_reversal', 'finance_expense_category', 'finance_expense'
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