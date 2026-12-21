'use client';

import { Menu, MenuItem, MenuSeparator } from '@commerce/ui';
import { ArrowLeftRight, Check, ChevronDown, Store } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useActiveBranch } from '@/components/branch-context';
import { useSession } from '@/components/session';

/**
 * Contexto de trabajo en el encabezado: organización activa y sucursal (04 §4). La organización
 * se cambia en la plataforma (03 §4–5); la sucursal, entre las disponibles para el usuario.
 */
export function BranchSwitcher() {
  const t = useTranslations('context');
  const { me } = useSession();
  const { branches, active, select } = useActiveBranch();

  return (
    <Menu
      align="start"
      className="w-72"
      trigger={
        <button
          type="button"
          aria-label={t('label')}
          className="hover:bg-muted flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-sm"
        >
          <Store size={16} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
          <span className="min-w-0 truncate max-sm:hidden">{me.organization.name}</span>
          {active ? (
            <>
              <span aria-hidden className="text-ink-3 max-sm:hidden">
                {'/'}
              </span>
              <span className="min-w-0 truncate font-medium">{active.name}</span>
            </>
          ) : null}
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
        </button>
      }
    >
      <div className="px-2 py-1.5">
        <p className="text-ink-3 text-xs">{t('organization')}</p>
        <p className="truncate text-sm font-medium">{me.organization.name}</p>
      </div>
      <MenuSeparator />
      <p className="text-ink-3 px-2 pt-1 pb-0.5 text-xs">{t('branch')}</p>
      {branches.length === 0 ? (
        <p className="text-ink-3 px-2 py-1.5 text-sm">{t('noBranches')}</p>
      ) : (
        branches.map((b) => (
          <MenuItem key={b.id} onSelect={() => select(b.id)}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="truncate">{b.name}</span>
              {b.id === active?.id ? (
                <Check size={16} strokeWidth={1.5} aria-label={t('current')} />
              ) : (
                <span className="text-ink-3 text-xs tabular-nums">{b.code}</span>
              )}
            </span>
          </MenuItem>
        ))
      )}
      <MenuSeparator />
      <MenuItem
        icon={ArrowLeftRight}
        onSelect={() => window.location.assign('/auth/login?switch=1&returnTo=/home')}
      >
        {t('switchOrganization')}
      </MenuItem>
    </Menu>
  );
}
