'use client';

import type { PermissionKey } from '@commerce/contracts';
import { cn } from '@commerce/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';

export interface SectionTab {
  id: string;
  href: string;
  anyOf?: PermissionKey[];
}

/**
 * Secciones de un módulo como enlaces (cada una con su URL). La primera pestaña es la raíz del
 * módulo y sólo se marca activa en su ruta exacta.
 */
export function SectionNav({
  ns,
  tabs,
  query = '',
}: {
  ns: string;
  tabs: SectionTab[];
  /** Se agrega a cada enlace (por ejemplo, para conservar filtros). */
  query?: string;
}) {
  const t = useTranslations(ns);
  const pathname = usePathname();
  const { can } = useSession();
  const root = tabs[0]?.href;
  const active = (href: string) =>
    href === root ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav
      aria-label={t('label')}
      className="border-line mb-5 flex gap-4 overflow-x-auto overflow-y-hidden border-b"
    >
      {tabs
        .filter((tab) => !tab.anyOf || can(...tab.anyOf))
        .map((tab) => (
          <Link
            key={tab.id}
            href={`${tab.href}${query}`}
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

export function CashNav() {
  return (
    <SectionNav
      ns="cash.tabs"
      tabs={[
        { id: 'registers', href: '/cash' },
        { id: 'treasury', href: '/cash/treasury' },
        { id: 'transfers', href: '/cash/transfers' },
        { id: 'settings', href: '/cash/settings', anyOf: ['cash.treasury.manage'] },
      ]}
    />
  );
}

export function PaymentsNav() {
  return (
    <SectionNav
      ns="payments.tabs"
      tabs={[
        { id: 'transactions', href: '/payments' },
        { id: 'settlements', href: '/payments/settlements' },
        { id: 'reversals', href: '/payments/reversals' },
        {
          id: 'providers',
          href: '/payments/providers',
          anyOf: ['payments.providers.manage'],
        },
      ]}
    />
  );
}

export function FinanceNav() {
  return (
    <SectionNav
      ns="finance.tabs"
      tabs={[
        { id: 'overview', href: '/finance' },
        { id: 'obligations', href: '/finance/obligations' },
        { id: 'payments', href: '/finance/payments' },
        { id: 'expenses', href: '/finance/expenses' },
        { id: 'incomes', href: '/finance/incomes' },
        { id: 'accounts', href: '/finance/accounts' },
        { id: 'reconciliation', href: '/finance/reconciliation' },
        { id: 'rates', href: '/finance/rates' },
      ]}
    />
  );
}
