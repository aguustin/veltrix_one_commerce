-- Listas de precios de clientes (P03): sin sucursal ni canal; se asignan al cliente o a su grupo.
-- Migración aparte: el valor nuevo del enum no puede usarse en la misma transacción que lo agrega.
ALTER TABLE price_list DROP CONSTRAINT price_list_scope_fields;
ALTER TABLE price_list ADD CONSTRAINT price_list_scope_fields CHECK (
  (scope = 'general' AND branch_id IS NULL AND channel IS NULL) OR
  (scope = 'branch' AND branch_id IS NOT NULL AND channel IS NULL) OR
  (scope = 'channel' AND channel IS NOT NULL AND branch_id IS NULL) OR
  (scope = 'customer' AND branch_id IS NULL AND channel IS NULL));
