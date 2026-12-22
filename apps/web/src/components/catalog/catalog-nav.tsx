'use client';

import type { PermissionKey } from '@commerce/contracts';
import { cn } from '@commerce/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';

const TABS: { id: string; href: string; anyOf: PermissionKey[] }[] = [
  { id: 'products', href: '/catalog', anyOf: ['catalog.view'] },
  { id: 'priceLists', href: '/catalog/price-lists', anyOf: ['catalog.view'] },
  { id: 'promotions', href: '/catalog/promotions', anyOf: ['catalog.view'] },
  { id: 'classification', href: '/catalog/classification', anyOf: ['catalog.view'] },
  { id: 'simulator', href: '/catalog/simulator', anyOf: ['catalog.view'] },
  { id: 'exchange', href: '/catalog/exchange', anyOf: ['catalog.import', 'catalog.export'] },
];

/** Secciones del catálogo como enlaces: cada una tiene su URL. */
export function CatalogNav() {
  const t = useTranslations('catalog.tabs');
  const pathname = usePathname();
  const { can } = useSession();
  const active = (href: string) =>
    href === '/catalog'
      ? pathname === '/catalog' || pathname.startsWith('/catalog/products')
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
