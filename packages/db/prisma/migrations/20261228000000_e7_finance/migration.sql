-- CreateEnum
CREATE TYPE "finance_category_kind" AS ENUM ('expense', 'income');

-- CreateEnum
CREATE TYPE "finance_account_kind" AS ENUM ('bank', 'wallet', 'other');

-- CreateEnum
CREATE TYPE "finance_movement_kind" AS ENUM ('opening', 'income', 'expense', 'obligation_payment', 'collection', 'transfer_out', 'transfer_in', 'settlement_credit', 'cash_deposit', 'bank_fee', 'adjustment', 'reversal');

-- CreateEnum
CREATE TYPE "finance_payment_method" AS ENUM ('account', 'cash', 'compensation');

-- CreateEnum
CREATE TYPE "finance_payment_status" AS ENUM ('recorded', 'cancelled');

-- CreateEnum
CREATE TYPE "finance_statement_line_status" AS ENUM ('unmatched', 'matched', 'ignored');

-- AlterEnum
ALTER TYPE "cash_movement_kind" ADD VALUE 'finance_payment';

-- DropIndex
DROP INDEX "finance_expense_category_organization_id_name_key";

-- AlterTable
ALTER TABLE "finance_obligation" ADD COLUMN     "counterparty_name" VARCHAR(120),
ADD COLUMN     "due_soon_notified_at" TIMESTAMPTZ(6),
ADD COLUMN     "overdue_notified_at" TIMESTAMPTZ(6),
ALTER COLUMN "supplier_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payment_provider" ADD COLUMN     "account_id" UUID;

-- AlterTable
ALTER TABLE "payment_settlement_credit" ADD COLUMN     "account_id" UUID;

-- AlterTable
ALTER TABLE "finance_expense_category" ADD COLUMN     "kind" "finance_category_kind" NOT NULL DEFAULT 'expense';

-- CreateTable
CREATE TABLE "finance_settings" (
    "organization_id" UUID NOT NULL,
    "due_soon_days" INTEGER NOT NULL DEFAULT 7,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "finance_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "finance_account" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "kind" "finance_account_kind" NOT NULL,
    "bank_name" VARCHAR(120),
    "identifier" VARCHAR(60),
    "currency" CHAR(3) NOT NULL,
    "branch_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "finance_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_movement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "finance_movement_kind" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "occurred_on" DATE NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "reference" VARCHAR(100),
    "category_id" UUID,
    "supplier_id" UUID,
    "counterparty_name" VARCHAR(120),
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "group_id" UUID,
    "reversal_of_id" UUID,
    "reconciled_at" TIMESTAMPTZ(6),
    "reconciled_by" UUID,
    "statement_line_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "finance_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_payment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "direction" "obligation_direction" NOT NULL,
    "method" "finance_payment_method" NOT NULL,
    "status" "finance_payment_status" NOT NULL,
    "supplier_id" UUID,
    "counterparty_name" VARCHAR(120),
    "account_id" UUID,
    "movement_id" UUID,
    "shift_id" UUID,
    "cash_movement_id" UUID,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "applied_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "occurred_on" DATE NOT NULL,
    "reference" VARCHAR(100),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "finance_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_allocation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "obligation_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "finance_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_statement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "account_id" UUID NOT NULL,
    "reference" VARCHAR(100),
    "period_from" DATE,
    "period_to" DATE,
    "closing_balance" DECIMAL(18,4),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "finance_statement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_statement_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "occurred_on" DATE NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "reference" VARCHAR(100),
    "amount" DECIMAL(18,4) NOT NULL,
    "status" "finance_statement_line_status" NOT NULL DEFAULT 'unmatched',
    "movement_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,

    CONSTRAINT "finance_statement_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finance_account_organization_id_name_key" ON "finance_account"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "finance_account_organization_id_id_key" ON "finance_account"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_movement_organization_id_account_id_occurred_on_idx" ON "finance_movement"("organization_id", "account_id", "occurred_on");

-- CreateIndex
CREATE INDEX "finance_movement_organization_id_source_type_source_id_idx" ON "finance_movement"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "finance_movement_organization_id_group_id_idx" ON "finance_movement"("organization_id", "group_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_movement_organization_id_number_key" ON "finance_movement"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "finance_movement_organization_id_id_key" ON "finance_movement"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_movement_organization_id_reversal_of_id_key" ON "finance_movement"("organization_id", "reversal_of_id");

-- CreateIndex
CREATE INDEX "finance_payment_organization_id_supplier_id_currency_idx" ON "finance_payment"("organization_id", "supplier_id", "currency");

-- CreateIndex
CREATE INDEX "finance_payment_organization_id_occurred_on_idx" ON "finance_payment"("organization_id", "occurred_on");

-- CreateIndex
CREATE UNIQUE INDEX "finance_payment_organization_id_number_key" ON "finance_payment"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "finance_payment_organization_id_id_key" ON "finance_payment"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_allocation_organization_id_obligation_id_idx" ON "finance_allocation"("organization_id", "obligation_id");

-- CreateIndex
CREATE INDEX "finance_allocation_organization_id_payment_id_idx" ON "finance_allocation"("organization_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_allocation_organization_id_id_key" ON "finance_allocation"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_statement_organization_id_account_id_idx" ON "finance_statement"("organization_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_statement_organization_id_number_key" ON "finance_statement"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "finance_statement_organization_id_id_key" ON "finance_statement"("organization_id", "id");

-- CreateIndex
CREATE INDEX "finance_statement_line_organization_id_statement_id_positio_idx" ON "finance_statement_line"("organization_id", "statement_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "finance_statement_line_organization_id_id_key" ON "finance_statement_line"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_statement_line_organization_id_movement_id_key" ON "finance_statement_line"("organization_id", "movement_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_expense_category_organization_id_kind_name_key" ON "finance_expense_category"("organization_id", "kind", "name");

-- AddForeignKey
ALTER TABLE "finance_allocation" ADD CONSTRAINT "finance_allocation_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "finance_payment"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "finance_statement_line" ADD CONSTRAINT "finance_statement_line_organization_id_statement_id_fkey" FOREIGN KEY ("organization_id", "statement_id") REFERENCES "finance_statement"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- =============================================================================
-- Ajustes manuales
-- =============================================================================

-- Obligaciones: proveedor o contraparte libre ---------------------------------
ALTER TABLE finance_obligation ADD CONSTRAINT finance_obligation_counterparty CHECK (
  supplier_id IS NOT NULL OR counterparty_name IS NOT NULL);
ALTER TABLE finance_obligation ADD CONSTRAINT finance_obligation_paid CHECK (
  paid_amount >= 0 AND paid_amount <= amount);

-- Pagos y Caja --------------------------------------------------------------------
ALTER TABLE payment_provider ADD CONSTRAINT payment_provider_account_fkey
  FOREIGN KEY (organization_id, account_id) REFERENCES finance_account (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE payment_settlement_credit ADD CONSTRAINT payment_settlement_credit_account_fkey
  FOREIGN KEY (organization_id, account_id) REFERENCES finance_account (organization_id, id) ON DELETE RESTRICT;

-- Configuración ---------------------------------------------------------------
ALTER TABLE finance_settings ADD CONSTRAINT finance_settings_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE finance_settings ADD CONSTRAINT finance_settings_values CHECK (due_soon_days BETWEEN 0 AND 90);

-- Cuentas y movimientos ---------------------------------------------------------
ALTER TABLE finance_account ADD CONSTRAINT finance_account_branch_fkey
  FOREIGN KEY (organization_id, branch_id) REFERENCES branch (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_account_fkey
  FOREIGN KEY (organization_id, account_id) REFERENCES finance_account (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_category_fkey
  FOREIGN KEY (organization_id, category_id) REFERENCES finance_expense_category (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_reversal_fkey
  FOREIGN KEY (organization_id, reversal_of_id) REFERENCES finance_movement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_line_fkey
  FOREIGN KEY (organization_id, statement_line_id) REFERENCES finance_statement_line (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_movement ADD CONSTRAINT finance_movement_values CHECK (
  amount <> 0
  AND (kind <> 'reversal' OR reversal_of_id IS NOT NULL)
  AND (reversal_of_id IS NULL OR kind = 'reversal')
  AND (reversal_of_id IS NULL OR reversal_of_id <> id)
  AND (kind NOT IN ('income', 'collection', 'transfer_in', 'settlement_credit', 'cash_deposit') OR amount > 0)
  AND (kind NOT IN ('expense', 'obligation_payment', 'transfer_out', 'bank_fee') OR amount < 0)
  AND (kind NOT IN ('transfer_in', 'transfer_out') OR group_id IS NOT NULL)
  AND (statement_line_id IS NULL OR reconciled_at IS NOT NULL));

-- Un movimiento no se edita ni se borra: sólo cambian los datos de conciliación.
CREATE FUNCTION finance_movement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'reconciled_at' - 'reconciled_by' - 'statement_line_id')
      IS DISTINCT FROM (to_jsonb(OLD) - 'reconciled_at' - 'reconciled_by' - 'statement_line_id') THEN
    RAISE EXCEPTION 'finance_movement is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_movement_immutable BEFORE UPDATE OR DELETE ON finance_movement
  FOR EACH ROW EXECUTE FUNCTION finance_movement_guard();

-- Pagos de obligaciones -----------------------------------------------------------
ALTER TABLE finance_payment ADD CONSTRAINT finance_payment_supplier_fkey
  FOREIGN KEY (organization_id, supplier_id) REFERENCES supplier (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_payment ADD CONSTRAINT finance_payment_account_fkey
  FOREIGN KEY (organization_id, account_id) REFERENCES finance_account (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_payment ADD CONSTRAINT finance_payment_movement_fkey
  FOREIGN KEY (organization_id, movement_id) REFERENCES finance_movement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_payment ADD CONSTRAINT finance_payment_shift_fkey
  FOREIGN KEY (organization_id, shift_id) REFERENCES cash_shift (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_payment ADD CONSTRAINT finance_payment_values CHECK (
  amount > 0 AND applied_amount >= 0 AND applied_amount <= amount
  AND (supplier_id IS NOT NULL OR counterparty_name IS NOT NULL)
  AND (method <> 'account' OR account_id IS NOT NULL)
  AND (method <> 'cash' OR shift_id IS NOT NULL)
  AND (method <> 'compensation' OR (account_id IS NULL AND shift_id IS NULL AND supplier_id IS NOT NULL))
  AND (status <> 'cancelled' OR cancelled_at IS NOT NULL));

ALTER TABLE finance_allocation ADD CONSTRAINT finance_allocation_obligation_fkey
  FOREIGN KEY (organization_id, obligation_id) REFERENCES finance_obligation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_allocation ADD CONSTRAINT finance_allocation_amount CHECK (amount > 0);

-- Extractos -----------------------------------------------------------------------
ALTER TABLE finance_statement ADD CONSTRAINT finance_statement_account_fkey
  FOREIGN KEY (organization_id, account_id) REFERENCES finance_account (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_statement ADD CONSTRAINT finance_statement_period CHECK (
  period_from IS NULL OR period_to IS NULL OR period_from <= period_to);
ALTER TABLE finance_statement_line ADD CONSTRAINT finance_statement_line_movement_fkey
  FOREIGN KEY (organization_id, movement_id) REFERENCES finance_movement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE finance_statement_line ADD CONSTRAINT finance_statement_line_values CHECK (
  amount <> 0 AND (status = 'matched') = (movement_id IS NOT NULL));

-- Libros de sólo inserción.
CREATE TRIGGER finance_allocation_append_only BEFORE UPDATE OR DELETE ON finance_allocation
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON finance_settings, finance_account, finance_movement, finance_payment,
  finance_statement, finance_statement_line TO commerce_app;
GRANT SELECT, INSERT ON finance_allocation TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'finance_settings', 'finance_account', 'finance_movement', 'finance_payment',
    'finance_allocation', 'finance_statement', 'finance_statement_line'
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
