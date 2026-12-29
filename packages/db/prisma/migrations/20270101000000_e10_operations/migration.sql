-- Etapa 10: estabilización y lanzamiento.
--
-- 1. Índices para claves foráneas consultadas por el código que no tenían índice propio
--    (relevamiento de la E10 sobre pg_constraint; las de tablas de configuración pequeñas quedan sin índice).
-- 2. Resumen operativo entre organizaciones para métricas (sólo conteos, sin datos de negocio).

CREATE INDEX "cash_movement_organization_id_payment_id_idx" ON "cash_movement"("organization_id", "payment_id");
CREATE INDEX "customer_organization_id_group_id_idx" ON "customer"("organization_id", "group_id");
CREATE INDEX "customer_account_allocation_organization_id_customer_id_idx" ON "customer_account_allocation"("organization_id", "customer_id");
CREATE INDEX "finance_movement_organization_id_statement_line_id_idx" ON "finance_movement"("organization_id", "statement_line_id");
CREATE INDEX "finance_movement_organization_id_supplier_id_idx" ON "finance_movement"("organization_id", "supplier_id");
CREATE INDEX "finance_payment_organization_id_account_id_idx" ON "finance_payment"("organization_id", "account_id");
CREATE INDEX "payment_transaction_organization_id_customer_id_idx" ON "payment_transaction"("organization_id", "customer_id");
CREATE INDEX "payment_transaction_organization_id_shift_id_idx" ON "payment_transaction"("organization_id", "shift_id");
CREATE INDEX "payment_transaction_organization_id_refund_of_id_idx" ON "payment_transaction"("organization_id", "refund_of_id");
CREATE INDEX "payment_transaction_organization_id_settlement_id_idx" ON "payment_transaction"("organization_id", "settlement_id");
CREATE INDEX "payment_settlement_line_organization_id_payment_id_idx" ON "payment_settlement_line"("organization_id", "payment_id");
CREATE INDEX "purchase_invoice_organization_id_order_id_idx" ON "purchase_invoice"("organization_id", "order_id");
CREATE INDEX "purchase_invoice_line_organization_id_variant_id_idx" ON "purchase_invoice_line"("organization_id", "variant_id");
CREATE INDEX "purchase_order_line_organization_id_variant_id_idx" ON "purchase_order_line"("organization_id", "variant_id");
CREATE INDEX "purchase_receipt_line_organization_id_variant_id_idx" ON "purchase_receipt_line"("organization_id", "variant_id");
CREATE INDEX "purchase_return_organization_id_receipt_id_idx" ON "purchase_return"("organization_id", "receipt_id");
CREATE INDEX "sale_line_organization_id_reservation_id_idx" ON "sale_line"("organization_id", "reservation_id");
CREATE INDEX "sale_delivery_line_organization_id_sale_line_id_idx" ON "sale_delivery_line"("organization_id", "sale_line_id");
CREATE INDEX "sale_return_line_organization_id_sale_line_id_idx" ON "sale_return_line"("organization_id", "sale_line_id");
CREATE INDEX "stock_balance_organization_id_lot_id_idx" ON "stock_balance"("organization_id", "lot_id");
CREATE INDEX "stock_cost_layer_organization_id_movement_id_idx" ON "stock_cost_layer"("organization_id", "movement_id");
CREATE INDEX "stock_cost_layer_organization_id_lot_id_idx" ON "stock_cost_layer"("organization_id", "lot_id");
CREATE INDEX "stock_movement_organization_id_lot_id_idx" ON "stock_movement"("organization_id", "lot_id");
CREATE INDEX "stock_reservation_organization_id_variant_id_idx" ON "stock_reservation"("organization_id", "variant_id");
CREATE INDEX "stock_serial_organization_id_lot_id_idx" ON "stock_serial"("organization_id", "lot_id");
CREATE INDEX "stock_valuation_entry_organization_id_operation_id_idx" ON "stock_valuation_entry"("organization_id", "operation_id");

-- Resumen operativo: lo usa /metrics. SECURITY DEFINER acotada, dueño commerce_system,
-- que sólo puede leer las columnas necesarias para contar.
GRANT SELECT ON webhook_subscription, webhook_delivery, platform_event_receipt TO commerce_system;
CREATE POLICY system_access ON webhook_subscription FOR SELECT TO commerce_system USING (true);
CREATE POLICY system_access ON webhook_delivery FOR SELECT TO commerce_system USING (true);

CREATE OR REPLACE FUNCTION app_ops_snapshot()
  RETURNS TABLE (metric text, value double precision)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT 'outbox_pending', count(*)::double precision
    FROM domain_event WHERE dispatched_at IS NULL
  UNION ALL
  SELECT 'outbox_oldest_pending_seconds',
         COALESCE(EXTRACT(EPOCH FROM now() - min(occurred_at)), 0)::double precision
    FROM domain_event WHERE dispatched_at IS NULL
  UNION ALL
  SELECT 'webhook_deliveries_pending', count(*)::double precision
    FROM webhook_delivery WHERE status = 'pending'
  UNION ALL
  SELECT 'webhook_deliveries_failed_24h', count(*)::double precision
    FROM webhook_delivery WHERE status = 'failed' AND created_at > now() - interval '24 hours'
  UNION ALL
  SELECT 'webhooks_disabled', count(*)::double precision
    FROM webhook_subscription WHERE status = 'disabled'
  UNION ALL
  SELECT 'platform_events_failed', count(*)::double precision
    FROM platform_event_receipt WHERE status = 'failed'
  UNION ALL
  SELECT 'organizations_active', count(*)::double precision
    FROM organization_ref WHERE status = 'active'
$$;

ALTER FUNCTION app_ops_snapshot() OWNER TO commerce_system;
REVOKE ALL ON FUNCTION app_ops_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_ops_snapshot() TO commerce_app;
