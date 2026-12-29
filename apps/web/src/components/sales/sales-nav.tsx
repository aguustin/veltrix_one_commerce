'use client';

import type { PermissionKey } from '@commerce/contracts';
import { cn } from '@commerce/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';

const TABS: { id: string; href: string; anyOf: PermissionKey[] }[] = [
  { id: 'sales', href: '/sales', anyOf: ['sales.view'] },
  { id: 'orders', href: '/sales/orders', anyOf: ['sales.view'] },
  { id: 'returns', href: '/sales/returns', anyOf: ['sales.view'] },
  { id: 'fiscal', href: '/sales/fiscal', anyOf: ['sales.view'] },
  { id: 'settings', href: '/sales/settings', anyOf: ['settings.organization.manage'] },
];

/** Secciones de ventas como enlaces: cada una tiene su URL. */
export function SalesNav() {
  const t = useTranslations('sales.tabs');
  const pathname = usePathname();
  const { can } = useSession();
  const active = (href: string) =>
    href === '/sales' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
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

/** Pestañas de clientes. */
export function CustomersNav() {
  const t = useTranslations('customers.tabs');
  const pathname = usePathname();
  const tabs = [
    { id: 'list', href: '/customers' },
    { id: 'groups', href: '/customers/groups' },
  ];
  const active = (href: string) =>
    href === '/customers'
      ? pathname === href ||
        (pathname.startsWith('/customers/') && !pathname.startsWith('/customers/groups'))
      : pathname.startsWith(href);
  return (
    <nav aria-label={t('label')} className="border-line mb-5 flex gap-4 border-b">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active(tab.href) ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex h-9 items-center border-b-2 text-sm font-medium',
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
