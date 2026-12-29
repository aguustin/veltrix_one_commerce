-- CreateEnum
CREATE TYPE "integration_client_status" AS ENUM ('active', 'revoked');

-- CreateEnum
CREATE TYPE "webhook_status" AS ENUM ('active', 'paused', 'disabled');

-- CreateEnum
CREATE TYPE "webhook_delivery_status" AS ENUM ('pending', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "file_status" AS ENUM ('pending', 'uploaded', 'clean', 'infected');

-- AlterEnum
ALTER TYPE "member_status" ADD VALUE 'integration';

-- AlterTable
ALTER TABLE "user_preference" ADD COLUMN     "notify_by_email" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "domain_event" ADD COLUMN     "correlation_id" VARCHAR(100);

-- AlterTable
ALTER TABLE "sale" ADD COLUMN     "origin" VARCHAR(20);

-- CreateTable
CREATE TABLE "integration_client" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "product" VARCHAR(20) NOT NULL,
    "client_id" VARCHAR(200) NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "integration_client_status" NOT NULL DEFAULT 'active',
    "last_used_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "integration_client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_subscription" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "url" VARCHAR(2000) NOT NULL,
    "description" VARCHAR(200),
    "events" TEXT[],
    "secret_ciphertext" TEXT NOT NULL,
    "secret_hint" VARCHAR(8) NOT NULL,
    "status" "webhook_status" NOT NULL DEFAULT 'active',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_delivery_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "webhook_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_delivery" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "webhook_delivery_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "response_status" INTEGER,
    "error" VARCHAR(500),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivered_at" TIMESTAMPTZ(6),
    "next_attempt_at" TIMESTAMPTZ(6),

    CONSTRAINT "webhook_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product" VARCHAR(20) NOT NULL,
    "entity_type" VARCHAR(30) NOT NULL,
    "local_id" UUID NOT NULL,
    "external_id" VARCHAR(200) NOT NULL,
    "external_type" VARCHAR(40),
    "label" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "external_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "href" VARCHAR(300),
    "dedupe_key" VARCHAR(200) NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "emailed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_object" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_type" VARCHAR(30) NOT NULL,
    "owner_id" UUID NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" VARCHAR(300) NOT NULL,
    "status" "file_status" NOT NULL DEFAULT 'pending',
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scanned_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "file_object_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_client_organization_id_id_key" ON "integration_client"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_client_organization_id_client_id_key" ON "integration_client"("organization_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_client_organization_id_member_id_key" ON "integration_client"("organization_id", "member_id");

-- CreateIndex
CREATE INDEX "webhook_subscription_organization_id_status_idx" ON "webhook_subscription"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_subscription_organization_id_id_key" ON "webhook_subscription"("organization_id", "id");

-- CreateIndex
CREATE INDEX "webhook_delivery_organization_id_status_next_attempt_at_idx" ON "webhook_delivery"("organization_id", "status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "webhook_delivery_organization_id_subscription_id_created_at_idx" ON "webhook_delivery"("organization_id", "subscription_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_delivery_organization_id_id_key" ON "webhook_delivery"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_delivery_subscription_id_event_id_key" ON "webhook_delivery"("subscription_id", "event_id");

-- CreateIndex
CREATE INDEX "external_link_organization_id_entity_type_local_id_idx" ON "external_link"("organization_id", "entity_type", "local_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_link_organization_id_id_key" ON "external_link"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "external_link_organization_id_product_entity_type_external__key" ON "external_link"("organization_id", "product", "entity_type", "external_id");

-- CreateIndex
CREATE INDEX "notification_organization_id_member_id_read_at_created_at_idx" ON "notification"("organization_id", "member_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_organization_id_id_key" ON "notification"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_organization_id_member_id_dedupe_key_key" ON "notification"("organization_id", "member_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "file_object_organization_id_owner_type_owner_id_idx" ON "file_object"("organization_id", "owner_type", "owner_id");

-- CreateIndex
CREATE INDEX "file_object_organization_id_status_created_at_idx" ON "file_object"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_object_organization_id_id_key" ON "file_object"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "webhook_subscription" ADD CONSTRAINT "webhook_subscription_organization_id_client_id_fkey" FOREIGN KEY ("organization_id", "client_id") REFERENCES "integration_client"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_organization_id_subscription_id_fkey" FOREIGN KEY ("organization_id", "subscription_id") REFERENCES "webhook_subscription"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- =============================================================================
-- Integridad (manual)
-- =============================================================================
ALTER TABLE integration_client ADD CONSTRAINT integration_client_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE integration_client ADD CONSTRAINT integration_client_member_fkey
  FOREIGN KEY (organization_id, member_id) REFERENCES member (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE integration_client ADD CONSTRAINT integration_client_product CHECK (
  product IN ('crm', 'projects', 'desk', 'flow', 'other'));
ALTER TABLE webhook_subscription ADD CONSTRAINT webhook_subscription_values CHECK (
  consecutive_failures >= 0 AND cardinality(events) > 0);
ALTER TABLE webhook_delivery ADD CONSTRAINT webhook_delivery_values CHECK (attempts >= 0);
ALTER TABLE external_link ADD CONSTRAINT external_link_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE external_link ADD CONSTRAINT external_link_values CHECK (
  product IN ('crm', 'projects', 'desk', 'flow', 'other')
  AND entity_type IN ('customer', 'sale', 'product') AND length(external_id) > 0);
ALTER TABLE notification ADD CONSTRAINT notification_member_fkey
  FOREIGN KEY (organization_id, member_id) REFERENCES member (organization_id, id) ON DELETE CASCADE;
ALTER TABLE file_object ADD CONSTRAINT file_object_org_fkey
  FOREIGN KEY (organization_id) REFERENCES organization_ref (id) ON DELETE RESTRICT;
ALTER TABLE file_object ADD CONSTRAINT file_object_values CHECK (
  size_bytes > 0 AND owner_type IN ('purchase_invoice', 'expense', 'sale', 'customer', 'product'));
ALTER TABLE sale ADD CONSTRAINT sale_origin CHECK (
  origin IS NULL OR origin IN ('crm', 'projects', 'desk', 'flow', 'other'));

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON integration_client, webhook_subscription, notification, file_object TO commerce_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON webhook_delivery TO commerce_app;
GRANT DELETE ON webhook_subscription, notification TO commerce_app;
GRANT SELECT, INSERT, DELETE ON external_link TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['integration_client', 'webhook_subscription', 'webhook_delivery',
    'external_link', 'notification', 'file_object'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO commerce_app '
      'USING (organization_id = (SELECT app_current_org())) '
      'WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END
$$;
