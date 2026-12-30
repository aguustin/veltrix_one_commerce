-- P07: cotizaciones por organización (D108). Una por moneda y fecha, hacia la moneda base.

CREATE TABLE "exchange_rate" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "source" VARCHAR(40) NOT NULL DEFAULT 'manual',
    "note" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "exchange_rate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "exchange_rate_organization_id_currency_rate_date_key"
  ON "exchange_rate"("organization_id", "currency", "rate_date");

ALTER TABLE exchange_rate ADD CONSTRAINT exchange_rate_values CHECK (
  rate > 0 AND currency ~ '^[A-Z]{3}$' AND source ~ '^[a-z][a-z0-9_.-]*$'
);

GRANT SELECT, INSERT, UPDATE, DELETE ON exchange_rate TO commerce_app;

ALTER TABLE exchange_rate ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange_rate FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON exchange_rate TO commerce_app
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));

-- Cotización vigente de una moneda en una fecha: la del día o, si falta, la anterior más reciente
-- (misma regla que el CRM). NULL si no hay ninguna hasta esa fecha. Corre con los permisos de
-- quien la llama: RLS la limita a la organización actual.
CREATE FUNCTION app_fx_rate(p_currency text, p_on date) RETURNS numeric
  LANGUAGE sql STABLE PARALLEL SAFE SECURITY INVOKER
  SET search_path = public, pg_temp
AS $$
  SELECT rate FROM exchange_rate
  WHERE currency = p_currency AND rate_date <= p_on
  ORDER BY rate_date DESC
  LIMIT 1
$$;

GRANT EXECUTE ON FUNCTION app_fx_rate(text, date) TO commerce_app;
