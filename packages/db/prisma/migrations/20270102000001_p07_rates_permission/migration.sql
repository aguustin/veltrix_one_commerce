-- P07 (D108): permiso nuevo `finance.rates.manage`. Los roles que ya gestionan Finanzas lo
-- reciben, para que nadie pierda la posibilidad de cargar cotizaciones al actualizar. Las
-- plantillas nuevas ya lo traen (packages/contracts, ROLE_TEMPLATES).
INSERT INTO role_permission (organization_id, role_id, permission_key, scope)
SELECT organization_id, role_id, 'finance.rates.manage', 'org'
FROM role_permission
WHERE permission_key = 'finance.manage' AND scope = 'org'
ON CONFLICT (role_id, permission_key) DO NOTHING;
