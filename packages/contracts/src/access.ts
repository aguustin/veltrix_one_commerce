import { z } from 'zod';

/**
 * Autorización funcional de Commerce (03 §6, 05 §8). Los roles globales de plataforma no conceden
 * acceso a datos: solo cuentan los roles y permisos definidos aquí.
 */
export const PermissionScope = z.enum(['none', 'own', 'branch', 'org']);
export type PermissionScope = z.infer<typeof PermissionScope>;

/**
 * Orden de amplitud de los alcances (03 §6). `own`: lo que el miembro registró o tiene a cargo.
 * `branch`: lo de las sucursales asignadas al miembro. `org`: toda la organización.
 * Con `own` o `branch` sólo se registran operaciones nuevas en las sucursales asignadas.
 */
export const SCOPE_RANK: Record<PermissionScope, number> = { none: 0, own: 1, branch: 2, org: 3 };

export const maxScope = (a: PermissionScope, b: PermissionScope): PermissionScope =>
  SCOPE_RANK[a] >= SCOPE_RANK[b] ? a : b;
export const minScope = (a: PermissionScope, b: PermissionScope): PermissionScope =>
  SCOPE_RANK[a] <= SCOPE_RANK[b] ? a : b;

export interface PermissionDefinition {
  resource: string;
  /** `scoped`: none / own / branch / org. `flag`: sólo none (no concedido) u org (concedido). */
  kind: 'scoped' | 'flag';
  /** Permiso que lo limita: no se puede actuar más allá de lo que se puede ver. */
  requires?: string;
  /** Habilitación del plan (C04) necesaria. Sin ella sólo se permite leer (D40). */
  feature?: string;
  /** Operación excepcional (02 §12): requiere permiso explícito y queda auditada. */
  exception?: boolean;
}

const scoped = (resource: string, requires?: string): PermissionDefinition => ({
  resource,
  kind: 'scoped',
  ...(requires ? { requires } : {}),
});
const flag = (resource: string, requires?: string, extra?: Partial<PermissionDefinition>) =>
  ({ resource, kind: 'flag', ...(requires ? { requires } : {}), ...extra }) as PermissionDefinition;
const exception = (resource: string, requires: string): PermissionDefinition =>
  flag(resource, requires, { exception: true });

/**
 * Catálogo de permisos de Commerce. Fuente única para la API, la UI y las plantillas de roles.
 * Los módulos se declaran desde la Etapa 1 para que las plantillas sean estables; cada etapa
 * implementa las rutas que los usan (06).
 */
const CATALOG = {
  // Catálogo y precios (02 §2): datos de la organización, sin sucursal.
  'catalog.view': flag('catalog'),
  'catalog.manage': flag('catalog', 'catalog.view'),
  'catalog.prices.manage': flag('catalog', 'catalog.view'),
  'catalog.promotions.manage': flag('catalog', 'catalog.view'),
  'catalog.import': flag('catalog', 'catalog.manage'),
  'catalog.export': flag('catalog', 'catalog.view'),

  // Inventario (02 §3)
  'inventory.view': scoped('inventory'),
  'inventory.move': scoped('inventory', 'inventory.view'),
  'inventory.transfer': scoped('inventory', 'inventory.view'),
  'inventory.count': scoped('inventory', 'inventory.view'),
  'inventory.adjust.approve': scoped('inventory', 'inventory.view'),
  'inventory.negative_stock': exception('inventory', 'inventory.move'),

  // Compras y proveedores (02 §4)
  'purchasing.view': scoped('purchasing'),
  'purchasing.manage': scoped('purchasing', 'purchasing.view'),
  'purchasing.approve': scoped('purchasing', 'purchasing.view'),
  'purchasing.receive': scoped('purchasing', 'purchasing.view'),
  'suppliers.manage': flag('purchasing', 'purchasing.view'),

  // Ventas, pedidos y POS (02 §5)
  'sales.view': scoped('sales'),
  'sales.create': scoped('sales', 'sales.view'),
  'sales.cancel': scoped('sales', 'sales.view'),
  'sales.return': scoped('sales', 'sales.view'),
  'sales.discount': flag('sales', 'sales.create'),
  'sales.discount.exceed': exception('sales', 'sales.discount'),
  'sales.price.override': exception('sales', 'sales.create'),
  'pos.use': flag('sales', 'sales.create'),

  // Clientes y cuenta corriente (02 §6): datos de la organización.
  'customers.view': flag('customers'),
  'customers.manage': flag('customers', 'customers.view'),
  'customers.merge': flag('customers', 'customers.manage'),
  'customers.credit.manage': flag('customers', 'customers.view'),
  'customers.credit.exception': exception('customers', 'customers.view'),

  // Caja y tesorería (02 §7)
  'cash.view': scoped('cash'),
  'cash.operate': scoped('cash', 'cash.view'),
  'cash.difference.approve': scoped('cash', 'cash.view'),
  'cash.treasury.manage': flag('cash', 'cash.view'),
  'cash.closure.correct': exception('cash', 'cash.view'),

  // Pagos y conciliaciones (02 §8)
  'payments.view': scoped('payments'),
  'payments.reconcile': scoped('payments', 'payments.view'),
  'payments.refund': scoped('payments', 'payments.view'),
  'payments.providers.manage': flag('payments', 'payments.view'),

  // Finanzas (02 §9)
  'finance.view': flag('finance'),
  'finance.manage': flag('finance', 'finance.view'),
  'finance.pay': flag('finance', 'finance.view'),
  'finance.accounts.manage': flag('finance', 'finance.view'),
  'finance.reconcile': flag('finance', 'finance.view'),
  /** Cotizaciones de moneda (P07): cargar, corregir y borrar. Leerlas no requiere permiso. */
  'finance.rates.manage': flag('finance', 'finance.view'),

  // Reportes (02 §10)
  'reports.view': scoped('reports'),
  'reports.export': flag('reports', 'reports.view'),

  // Administración (02 §11)
  'audit.view': flag('audit'),
  'members.manage': flag('members'),
  'roles.manage': flag('roles'),
  'settings.organization.manage': flag('settings'),
  'settings.branches.manage': flag('settings'),
} satisfies Record<string, PermissionDefinition>;

export type PermissionKey = keyof typeof CATALOG;

export const PERMISSIONS: Record<PermissionKey, PermissionDefinition> = CATALOG;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export const isPermissionKey = (v: string): v is PermissionKey =>
  Object.prototype.hasOwnProperty.call(PERMISSIONS, v);

/** Los permisos `flag` sólo admiten los extremos. */
export const isScopeAllowed = (key: PermissionKey, scope: PermissionScope): boolean =>
  PERMISSIONS[key].kind === 'scoped' || scope === 'none' || scope === 'org';

/** Un permiso de lectura sigue disponible aunque el plan ya no incluya la funcionalidad (D40). */
export const isReadPermission = (key: PermissionKey): boolean => key.endsWith('.view');

export type PermissionGrants = Partial<Record<PermissionKey, PermissionScope>>;

// ── Plantillas de roles ────────────────────────────────────────
export const ADMIN_ROLE_KEY = 'commerce_admin';

export interface RoleTemplate {
  key: string;
  name: { es: string; en: string };
  /** El administrador tiene siempre todo el catálogo: no se edita ni se elimina. */
  locked?: boolean;
  grants: PermissionGrants;
}

/** Administrar accesos queda reservado al rol bloqueado "Administrador de Commerce". */
const ACCESS_ADMIN: readonly PermissionKey[] = ['roles.manage', 'members.manage'];

const ALL_OPERATIONS = Object.fromEntries(
  PERMISSION_KEYS.filter((k) => !PERMISSIONS[k].exception && !ACCESS_ADMIN.includes(k)).map((k) => [
    k,
    'org',
  ]),
) as PermissionGrants;

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'cashier',
    name: { es: 'Cajero/a', en: 'Cashier' },
    grants: {
      'catalog.view': 'org',
      'customers.view': 'org',
      'customers.manage': 'org',
      'inventory.view': 'branch',
      'sales.view': 'own',
      'sales.create': 'own',
      'sales.discount': 'org',
      'pos.use': 'org',
      'cash.view': 'own',
      'cash.operate': 'own',
      'payments.view': 'own',
    },
  },
  {
    key: 'seller',
    name: { es: 'Vendedor/a', en: 'Sales associate' },
    grants: {
      'catalog.view': 'org',
      'customers.view': 'org',
      'customers.manage': 'org',
      'inventory.view': 'org',
      'sales.view': 'own',
      'sales.create': 'own',
      'sales.discount': 'org',
      'pos.use': 'org',
      'reports.view': 'own',
    },
  },
  {
    key: 'stock_keeper',
    name: { es: 'Depósito', en: 'Stock keeper' },
    grants: {
      'catalog.view': 'org',
      'inventory.view': 'branch',
      'inventory.move': 'branch',
      'inventory.transfer': 'branch',
      'inventory.count': 'branch',
      'purchasing.view': 'branch',
      'purchasing.receive': 'branch',
    },
  },
  {
    key: 'branch_manager',
    name: { es: 'Encargado/a de sucursal', en: 'Branch manager' },
    grants: {
      'catalog.view': 'org',
      'customers.view': 'org',
      'customers.manage': 'org',
      'customers.credit.manage': 'org',
      'inventory.view': 'branch',
      'inventory.move': 'branch',
      'inventory.transfer': 'branch',
      'inventory.count': 'branch',
      'inventory.adjust.approve': 'branch',
      'purchasing.view': 'branch',
      'purchasing.manage': 'branch',
      'purchasing.receive': 'branch',
      'sales.view': 'branch',
      'sales.create': 'branch',
      'sales.cancel': 'branch',
      'sales.return': 'branch',
      'sales.discount': 'org',
      'pos.use': 'org',
      'cash.view': 'branch',
      'cash.operate': 'branch',
      'cash.difference.approve': 'branch',
      'payments.view': 'branch',
      'payments.refund': 'branch',
      'reports.view': 'branch',
      'reports.export': 'org',
    },
  },
  {
    key: 'management',
    name: { es: 'Gerencia', en: 'Management' },
    grants: { ...ALL_OPERATIONS },
  },
  {
    key: ADMIN_ROLE_KEY,
    name: { es: 'Administrador de Commerce', en: 'Commerce administrator' },
    locked: true,
    grants: {},
  },
  {
    key: 'read_only',
    name: { es: 'Solo lectura', en: 'Read only' },
    grants: Object.fromEntries(
      PERMISSION_KEYS.filter(isReadPermission).map((k) => [k, 'org']),
    ) as PermissionGrants,
  },
];

// ── API: entrada ───────────────────────────────────────────────
const LocalizedName = z.object({
  es: z.string().trim().min(1).max(80),
  en: z.string().trim().min(1).max(80).optional(),
});

const PermissionKeySchema = z.enum(PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]]);

const Grants = z
  .array(
    z
      .object({ permission: PermissionKeySchema, scope: PermissionScope })
      .refine((g) => isScopeAllowed(g.permission, g.scope), {
        message: 'Scope not allowed for this permission',
        path: ['scope'],
      }),
  )
  .max(500)
  .refine((g) => new Set(g.map((x) => x.permission)).size === g.length, {
    message: 'Duplicated permission',
  });

export const CreateRoleSchema = z
  .object({
    name: LocalizedName,
    description: z.string().trim().max(500).nullish(),
    grants: Grants,
  })
  .strict();

export const UpdateRoleSchema = z
  .object({
    name: LocalizedName.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    /** Reemplaza el conjunto completo de permisos del rol. */
    grants: Grants.optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const AssignRoleSchema = z
  .object({ roleId: z.string().uuid(), version: z.number().int().positive() })
  .strict();

export const CreateOverrideSchema = z
  .object({
    permission: PermissionKeySchema,
    effect: z.enum(['grant', 'restrict']),
    /** grant: eleva hasta este alcance. restrict: limita a este alcance (none = quita). */
    scope: PermissionScope,
    expiresAt: z.string().datetime({ offset: true }).nullish(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((o) => isScopeAllowed(o.permission, o.scope), {
    message: 'Scope not allowed for this permission',
    path: ['scope'],
  })
  .refine((o) => (o.effect === 'grant' ? o.scope !== 'none' : o.scope !== 'org'), {
    message: 'This scope has no effect',
    path: ['scope'],
  });

/** Reemplaza las sucursales asignadas al miembro (alcance `branch`). */
export const SetMemberBranchesSchema = z
  .object({
    branchIds: z
      .array(z.string().uuid())
      .max(500)
      .refine((b) => new Set(b).size === b.length, { message: 'Duplicated branch' }),
    defaultBranchId: z.string().uuid().nullable(),
    version: z.number().int().positive(),
  })
  .strict()
  .refine((v) => v.defaultBranchId === null || v.branchIds.includes(v.defaultBranchId), {
    message: 'Default branch must be assigned',
    path: ['defaultBranchId'],
  });

export const RecoverAdminSchema = z.object({ memberId: z.string().uuid().optional() }).strict();

// ── API: salida ────────────────────────────────────────────────
const RoleRef = z.object({ id: z.string().uuid(), key: z.string(), name: LocalizedName });

export const RoleSchema = RoleRef.extend({
  description: z.string().nullable(),
  isLocked: z.boolean(),
  isTemplateDerived: z.boolean(),
  memberCount: z.number().int(),
  grants: z.record(PermissionScope),
  version: z.number().int(),
});

export const AccessMemberSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string(),
  status: z.enum(['active', 'deactivated', 'no_commerce_access']),
  /** Informativo: no otorga acceso a datos (D37). */
  platformRoles: z.array(z.string()),
  /** null con acceso activo = "Pendiente de rol". */
  role: RoleRef.nullable(),
  branches: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  defaultBranchId: z.string().uuid().nullable(),
  lastSeenAt: z.string().nullable(),
  version: z.number().int(),
});

export const OverrideSchema = z.object({
  id: z.string().uuid(),
  permission: z.string(),
  effect: z.enum(['grant', 'restrict']),
  scope: PermissionScope,
  expiresAt: z.string().nullable(),
  reason: z.string(),
  grantedBy: z.string().uuid().nullable(),
  createdAt: z.string(),
});

/** "¿Qué puede hacer X?": valor final y de dónde sale. */
export const EffectivePermissionsSchema = z.object({
  memberId: z.string().uuid(),
  role: RoleRef.nullable(),
  permissions: z.array(
    z.object({
      permission: z.string(),
      scope: PermissionScope,
      roleScope: PermissionScope,
      /** override: hay una excepción vigente. requires: lo limita otro permiso. plan: no incluido. */
      limitedBy: z.array(z.enum(['override', 'requires', 'plan'])),
    }),
  ),
});

export const MyPermissionsSchema = z.object({
  role: RoleRef.nullable(),
  /** Sólo los concedidos. La UI los usa para mostrar u ocultar; la API es la única autoridad. */
  permissions: z.record(PermissionScope),
  /** Sucursales asignadas (alcance `branch`). */
  branchIds: z.array(z.string().uuid()),
  defaultBranchId: z.string().uuid().nullable(),
  /** No hay administrador de Commerce activo y este usuario puede recuperarlo (D37). */
  canRecoverAdmin: z.boolean(),
});

export type CreateRole = z.infer<typeof CreateRoleSchema>;
export type UpdateRole = z.infer<typeof UpdateRoleSchema>;
export type AssignRole = z.infer<typeof AssignRoleSchema>;
export type CreateOverride = z.infer<typeof CreateOverrideSchema>;
export type SetMemberBranches = z.infer<typeof SetMemberBranchesSchema>;
export type RecoverAdmin = z.infer<typeof RecoverAdminSchema>;
export type RoleDto = z.infer<typeof RoleSchema>;
export type AccessMemberDto = z.infer<typeof AccessMemberSchema>;
export type OverrideDto = z.infer<typeof OverrideSchema>;
export type EffectivePermissions = z.infer<typeof EffectivePermissionsSchema>;
export type MyPermissions = z.infer<typeof MyPermissionsSchema>;
