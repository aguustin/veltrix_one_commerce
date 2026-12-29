/**
 * Datos sembrados de la plataforma simulada. Nombres ficticios.
 * Ids opacos con prefijo (la plataforma real puede usar otro formato: Commerce no lo supone).
 */
export function seed() {
  return {
    organizations: {
      org_acme: {
        id: 'org_acme',
        name: 'Moda Norte (demo)',
        status: 'active',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        products: { commerce: { enabled: true, plan: 'growth' } },
      },
      org_globex: {
        id: 'org_globex',
        name: 'Ferretería Sur (demo)',
        status: 'active',
        locale: 'en',
        timezone: 'America/New_York',
        products: { commerce: { enabled: true, plan: 'starter' } },
      },
      org_initech: {
        id: 'org_initech',
        name: 'Electro Centro (demo)',
        status: 'active',
        locale: 'es',
        timezone: 'America/Mexico_City',
        products: { commerce: { enabled: false, plan: null } },
      },
    },
    users: {
      usr_ana: {
        id: 'usr_ana',
        name: 'Ana Gómez',
        email: 'ana@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_bruno: {
        id: 'usr_bruno',
        name: 'Bruno Díaz',
        email: 'bruno@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_carla: {
        id: 'usr_carla',
        name: 'Carla Ruiz',
        email: 'carla@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_dan: {
        id: 'usr_dan',
        name: 'Dan Smith',
        email: 'dan@globex.test',
        locale: 'en',
        timezone: 'America/New_York',
        status: 'active',
      },
    },
    /** Membresías: roles globales y productos habilitados por usuario y organización. */
    memberships: [
      { orgId: 'org_acme', userId: 'usr_ana', roles: ['owner'], products: ['commerce'] },
      { orgId: 'org_acme', userId: 'usr_bruno', roles: ['member'], products: ['commerce'] },
      { orgId: 'org_acme', userId: 'usr_carla', roles: ['member'], products: [] },
      { orgId: 'org_globex', userId: 'usr_ana', roles: ['member'], products: ['commerce'] },
      { orgId: 'org_globex', userId: 'usr_dan', roles: ['admin'], products: ['commerce'] },
      { orgId: 'org_initech', userId: 'usr_dan', roles: ['owner'], products: ['commerce'] },
    ],
  };
}

/**
 * Planes SIMULADOS. Commerce no codifica límites comerciales (03 §7): los lee de la plataforma.
 * Estos valores sólo existen para desarrollar contra el adaptador de desarrollo.
 */
export const PLANS = {
  starter: {
    features: [],
    limits: { 'commerce.seats': 3, 'commerce.branches': 1 },
  },
  growth: {
    features: [],
    limits: { 'commerce.seats': 15, 'commerce.branches': 5 },
  },
  scale: {
    features: [],
    limits: { 'commerce.seats': 100, 'commerce.branches': 50 },
  },
};

/**
 * Clientes de servicio SIMULADOS (C09): otros productos Veltrix que llaman a Commerce con Client
 * Credentials. La plataforma real emitirá y administrará estas credenciales; acá son fijas para
 * desarrollar. Cada uno pertenece a una organización (claim conceptual `org_id`).
 */
export const SERVICE_CLIENTS = [
  { clientId: 'crm-acme', secret: 'dev-crm-acme-secret', orgId: 'org_acme', product: 'crm' },
  { clientId: 'flow-acme', secret: 'dev-flow-acme-secret', orgId: 'org_acme', product: 'flow' },
  { clientId: 'desk-acme', secret: 'dev-desk-acme-secret', orgId: 'org_acme', product: 'desk' },
  { clientId: 'crm-globex', secret: 'dev-crm-globex-secret', orgId: 'org_globex', product: 'crm' },
];
