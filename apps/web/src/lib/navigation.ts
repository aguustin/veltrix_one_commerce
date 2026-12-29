import type { PermissionKey } from '@commerce/contracts';
import {
  BarChart3,
  Boxes,
  House,
  Landmark,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Truck,
  UsersRound,
  Wallet,
  CreditCard,
  type LucideIcon,
} from 'lucide-react';

export type ModuleId =
  | 'home'
  | 'sales'
  | 'pos'
  | 'customers'
  | 'catalog'
  | 'inventory'
  | 'purchasing'
  | 'cash'
  | 'payments'
  | 'reports'
  | 'finance'
  | 'settings';

export interface AppModule {
  id: ModuleId;
  href: string;
  icon: LucideIcon;
  group: 'general' | 'commercial' | 'operations' | 'management' | 'config';
  permission?: PermissionKey;
  /** Habilitación del plan. Sin ella el módulo no aparece (03, habilitaciones). */
  feature?: string;
  /** Atajo: G y después esta letra. */
  key?: string;
  /** En la barra inferior móvil. */
  mobile?: boolean;
  /** Abre fuera del panel administrativo (04 §8: el POS tiene experiencia propia). */
  standalone?: boolean;
}

/**
 * Navegación lateral agrupada de 04 §4. "Notificaciones" se agrega cuando exista el módulo:
 * no se muestran ítems sin destino.
 */
export const MODULES: AppModule[] = [
  { id: 'home', href: '/home', icon: House, group: 'general', key: 'h', mobile: true },
  {
    id: 'sales',
    href: '/sales',
    icon: ReceiptText,
    group: 'commercial',
    permission: 'sales.view',
    key: 'v',
    mobile: true,
  },
  {
    id: 'pos',
    href: '/pos',
    icon: ShoppingCart,
    group: 'commercial',
    permission: 'pos.use',
    key: 'p',
    mobile: true,
    standalone: true,
  },
  {
    id: 'customers',
    href: '/customers',
    icon: UsersRound,
    group: 'commercial',
    permission: 'customers.view',
    key: 'c',
  },
  {
    id: 'catalog',
    href: '/catalog',
    icon: Package,
    group: 'commercial',
    permission: 'catalog.view',
    key: 'a',
    mobile: true,
  },
  {
    id: 'inventory',
    href: '/inventory',
    icon: Boxes,
    group: 'operations',
    permission: 'inventory.view',
    key: 'i',
  },
  {
    id: 'purchasing',
    href: '/purchasing',
    icon: Truck,
    group: 'operations',
    permission: 'purchasing.view',
    key: 'o',
  },
  { id: 'cash', href: '/cash', icon: Wallet, group: 'operations', permission: 'cash.view' },
  {
    id: 'payments',
    href: '/payments',
    icon: CreditCard,
    group: 'operations',
    permission: 'payments.view',
  },
  {
    id: 'reports',
    href: '/reports',
    icon: BarChart3,
    group: 'management',
    permission: 'reports.view',
  },
  {
    id: 'finance',
    href: '/finance',
    icon: Landmark,
    group: 'management',
    permission: 'finance.view',
  },
  { id: 'settings', href: '/settings', icon: Settings, group: 'config' },
];

export const NAV_GROUPS: AppModule['group'][] = [
  'general',
  'commercial',
  'operations',
  'management',
  'config',
];

export interface AccessView {
  can: (...anyOf: PermissionKey[]) => boolean;
  hasFeature: (feature: string) => boolean;
}

export const visibleModules = ({ can, hasFeature }: AccessView): AppModule[] =>
  MODULES.filter(
    (m) => (!m.permission || can(m.permission)) && (!m.feature || hasFeature(m.feature)),
  );

export type SettingsPage =
  | 'me'
  | 'organization'
  | 'branches'
  | 'integrations'
  | 'users'
  | 'roles'
  | 'overrides'
  | 'audit'
  | 'salesSettings'
  | 'fiscal'
  | 'priceLists'
  | 'promotions'
  | 'inventorySettings'
  | 'purchasingSettings'
  | 'cashSettings'
  | 'paymentProviders'
  | 'financeSettings'
  | 'financeAccounts';

export interface SettingsEntry {
  id: SettingsPage;
  href: string;
  /** Basta con uno. Vacío: cualquier usuario. */
  anyOf: PermissionKey[];
}

export const SETTINGS_GROUPS: { id: string; entries: SettingsEntry[] }[] = [
  { id: 'personal', entries: [{ id: 'me', href: '/settings/me', anyOf: [] }] },
  {
    id: 'general',
    entries: [
      {
        id: 'organization',
        href: '/settings/organization',
        anyOf: ['settings.organization.manage'],
      },
      { id: 'branches', href: '/settings/branches', anyOf: ['settings.branches.manage'] },
      {
        id: 'integrations',
        href: '/settings/integrations',
        anyOf: ['settings.organization.manage'],
      },
    ],
  },
  // Configuraciones comerciales y reglas operativas: viven en cada módulo (su dueño), acá se reúnen.
  {
    id: 'operation',
    entries: [
      { id: 'salesSettings', href: '/sales/settings', anyOf: ['settings.organization.manage'] },
      { id: 'fiscal', href: '/sales/fiscal', anyOf: ['settings.organization.manage'] },
      { id: 'priceLists', href: '/catalog/price-lists', anyOf: ['catalog.prices.manage'] },
      { id: 'promotions', href: '/catalog/promotions', anyOf: ['catalog.promotions.manage'] },
      {
        id: 'inventorySettings',
        href: '/inventory/settings',
        anyOf: ['settings.organization.manage'],
      },
      {
        id: 'purchasingSettings',
        href: '/purchasing/settings',
        anyOf: ['settings.organization.manage'],
      },
      { id: 'cashSettings', href: '/cash/settings', anyOf: ['cash.treasury.manage'] },
      {
        id: 'paymentProviders',
        href: '/payments/providers',
        anyOf: ['payments.providers.manage'],
      },
      { id: 'financeSettings', href: '/finance', anyOf: ['finance.manage'] },
      { id: 'financeAccounts', href: '/finance/accounts', anyOf: ['finance.accounts.manage'] },
    ],
  },
  {
    id: 'access',
    entries: [
      { id: 'users', href: '/settings/users', anyOf: ['members.manage'] },
      { id: 'roles', href: '/settings/roles', anyOf: ['roles.manage', 'members.manage'] },
      { id: 'overrides', href: '/settings/roles/overrides', anyOf: ['roles.manage'] },
    ],
  },
  { id: 'control', entries: [{ id: 'audit', href: '/settings/audit', anyOf: ['audit.view'] }] },
];

export const visibleSettings = (can: AccessView['can']) =>
  SETTINGS_GROUPS.map((g) => ({
    ...g,
    entries: g.entries.filter((e) => e.anyOf.length === 0 || can(...e.anyOf)),
  })).filter((g) => g.entries.length > 0);

/** `/settings/roles/overrides` no debe marcar también `/settings/roles`. */
export const activeSetting = (pathname: string): SettingsEntry | undefined =>
  SETTINGS_GROUPS.flatMap((g) => g.entries)
    .filter((e) => pathname === e.href || pathname.startsWith(`${e.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
