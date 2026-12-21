-- Roles de base de datos para desarrollo local.
-- En entornos gestionados, estos roles los crea el equipo de operación (ver docs/05-arquitectura-tecnica.md).
--
--   commerce_app       rol de grupo con los privilegios de la aplicación (sin BYPASSRLS, no dueño de tablas)
--   commerce_app_user  usuario de conexión de la API y el worker, miembro de commerce_app
--   postgres      dueño del esquema; ejecuta migraciones

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'commerce_app') THEN
    CREATE ROLE commerce_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'commerce_app_user') THEN
    CREATE ROLE commerce_app_user LOGIN PASSWORD 'commerce_app_dev' NOBYPASSRLS IN ROLE commerce_app;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE commerce TO commerce_app;
