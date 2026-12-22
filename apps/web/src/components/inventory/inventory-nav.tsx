'use client';

import type { PermissionKey } from '@commerce/contracts';
import { cn } from '@commerce/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';

const TABS: { id: string; href: string; anyOf: PermissionKey[] }[] = [
  { id: 'stock', href: '/inventory', anyOf: ['inventory.view'] },
  { id: 'operations', href: '/inventory/operations', anyOf: ['inventory.view'] },
  { id: 'transfers', href: '/inventory/transfers', anyOf: ['inventory.view'] },
  { id: 'counts', href: '/inventory/counts', anyOf: ['inventory.view'] },
  { id: 'reservations', href: '/inventory/reservations', anyOf: ['inventory.view'] },
  { id: 'replenishment', href: '/inventory/replenishment', anyOf: ['inventory.view'] },
  { id: 'settings', href: '/inventory/settings', anyOf: ['settings.organization.manage'] },
];

/** Secciones del inventario como enlaces: cada una tiene su URL. */
export function InventoryNav() {
  const t = useTranslations('inventory.tabs');
  const pathname = usePathname();
  const { can } = useSession();
  const active = (href: string) =>
    href === '/inventory'
      ? pathname === href
      : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav
      aria-label={t('label')}
      className="border-line mb-5 flex gap-4 overflow-x-auto overflow-y-hidden border-b"
    >
      {TABS.filter((tab) => can(...tab.anyOf)).map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active(tab.href) ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex h-9 shrink-0 items-center border-b-2 text-sm font-medium whitespace-nowrap',
            active(tab.href)
              ? 'border-accent text-ink'
              : 'text-ink-2 hover:text-ink border-transparent',
          )}
        >
          {t(tab.id)}
        </Link>
      ))}
    </nav>
  );
}
