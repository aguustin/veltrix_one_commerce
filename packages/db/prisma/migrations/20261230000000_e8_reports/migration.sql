-- CreateTable
CREATE TABLE "stock_cost" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "average_cost" DECIMAL(18,6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_cost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_valuation_entry" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "kind" "stock_operation_kind" NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_cost" DECIMAL(18,6),
    "amount" DECIMAL(18,4),
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_valuation_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_cost_organization_id_id_key" ON "stock_cost"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_cost_organization_id_variant_id_key" ON "stock_cost"("organization_id", "variant_id");

-- CreateIndex
CREATE INDEX "stock_valuation_entry_organization_id_kind_occurred_at_idx" ON "stock_valuation_entry"("organization_id", "kind", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_valuation_entry_organization_id_variant_id_occurred_a_idx" ON "stock_valuation_entry"("organization_id", "variant_id", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_valuation_entry_organization_id_source_type_source_id_idx" ON "stock_valuation_entry"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_valuation_entry_organization_id_id_key" ON "stock_valuation_entry"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_valuation_entry_organization_id_movement_id_key" ON "stock_valuation_entry"("organization_id", "movement_id");


-- =============================================================================
-- Ajustes manuales
-- =============================================================================
ALTER TABLE stock_cost ADD CONSTRAINT stock_cost_variant_fkey
  FOREIGN KEY (organization_id, variant_id) REFERENCES variant (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_cost ADD CONSTRAINT stock_cost_average CHECK (average_cost IS NULL OR average_cost >= 0);

ALTER TABLE stock_valuation_entry ADD CONSTRAINT stock_valuation_entry_movement_fkey
  FOREIGN KEY (organization_id, movement_id) REFERENCES stock_movement (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_valuation_entry ADD CONSTRAINT stock_valuation_entry_operation_fkey
  FOREIGN KEY (organization_id, operation_id) REFERENCES stock_operation (organization_id, id) ON DELETE RESTRICT;
ALTER TABLE stock_valuation_entry ADD CONSTRAINT stock_valuation_entry_values CHECK (
  quantity <> 0 AND (unit_cost IS NULL) = (amount IS NULL) AND (unit_cost IS NULL OR unit_cost >= 0));

CREATE TRIGGER stock_valuation_entry_append_only BEFORE UPDATE OR DELETE ON stock_valuation_entry
  FOR EACH ROW EXECUTE FUNCTION app_forbid_change();

-- Carga inicial (P05): la existencia de cada artículo y, como promedio, el ponderado de las capas
-- de costo registradas hasta hoy.
INSERT INTO stock_cost (id, organization_id, variant_id, quantity, average_cost, updated_at)
SELECT gen_random_uuid(), v.organization_id, v.variant_id, COALESCE(b.quantity, 0),
  CASE WHEN l.quantity > 0 THEN round(l.value / l.quantity, 6) END, now()
FROM (
  SELECT organization_id, variant_id FROM stock_balance
  UNION SELECT organization_id, variant_id FROM stock_cost_layer
) v
LEFT JOIN (
  SELECT organization_id, variant_id, sum(quantity) AS quantity
  FROM stock_balance GROUP BY organization_id, variant_id
) b USING (organization_id, variant_id)
LEFT JOIN (
  SELECT organization_id, variant_id, sum(quantity) AS quantity, sum(quantity * unit_cost_base) AS value
  FROM stock_cost_layer WHERE unit_cost_base IS NOT NULL GROUP BY organization_id, variant_id
) l USING (organization_id, variant_id);

-- Movimientos ya confirmados: se valorizan con ese promedio (estimación al migrar).
INSERT INTO stock_valuation_entry (id, organization_id, movement_id, operation_id, kind, branch_id,
  warehouse_id, variant_id, quantity, unit_cost, amount, source_type, source_id, occurred_at)
SELECT gen_random_uuid(), m.organization_id, m.id, o.id, o.kind, o.branch_id, m.warehouse_id,
  m.variant_id, m.quantity, c.average_cost, round(m.quantity * c.average_cost, 4),
  o.source_type, o.source_id, COALESCE(o.posted_at, o.created_at)
FROM stock_movement m
JOIN stock_operation o ON o.organization_id = m.organization_id AND o.id = m.operation_id
LEFT JOIN stock_operation orig ON orig.organization_id = o.organization_id AND orig.id = o.reversal_of_id
LEFT JOIN stock_cost c ON c.organization_id = m.organization_id AND c.variant_id = m.variant_id
WHERE o.status IN ('posted', 'reversed') AND m.quantity <> 0
  AND o.kind NOT IN ('receipt', 'transfer_out', 'transfer_in', 'reclassify')
  AND (o.kind <> 'reversal' OR orig.kind NOT IN ('receipt', 'transfer_out', 'transfer_in', 'reclassify'));

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON stock_cost TO commerce_app;
GRANT SELECT, INSERT ON stock_valuation_entry TO commerce_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_cost', 'stock_valuation_entry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO commerce_app '
      'USING (organization_id = (SELECT app_current_org())) '
      'WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END
$$;
