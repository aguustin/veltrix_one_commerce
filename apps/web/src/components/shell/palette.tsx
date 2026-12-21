'use client';

import { CommandPalette, type CommandGroup } from '@commerce/ui';
import { LogOut, Monitor, Moon, Settings, Sun } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePreferences, useSession } from '@/components/session';
import { logout } from '@/lib/client-api';
import { visibleSettings, type AppModule } from '@/lib/navigation';

/**
 * Navegación y acciones del sistema. La búsqueda de productos, clientes y operaciones se suma
 * cuando existan esos módulos (E2 en adelante).
 */
export function Palette({
  open,
  onOpenChange,
  modules,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modules: AppModule[];
}) {
  const t = useTranslations();
  const router = useRouter();
  const { can } = useSession();
  const { save } = usePreferences();
  const [query, setQuery] = useState('');
  const go = (href: string) => () => router.push(href);

  const groups: CommandGroup[] = [
    {
      label: t('header.goTo'),
      items: [
        ...modules.map((m) => ({
          id: m.id,
          label: t(`nav.${m.id}`),
          icon: m.icon,
          ...(m.key ? { shortcut: `G ${m.key.toUpperCase()}` } : {}),
          run: go(m.href),
        })),
        ...visibleSettings(can)
          .flatMap((g) => g.entries)
          .map((e) => ({
            id: `settings-${e.id}`,
            label: `${t('settings.title')} › ${t(`settings.${e.id}`)}`,
            icon: Settings,
            run: go(e.href),
          })),
      ],
    },
    {
      label: t('header.commands'),
      items: [
        {
          id: 'theme-light',
          label: t('header.useLight'),
          icon: Sun,
          run: () => void save({ theme: 'light' }, { quiet: true }),
        },
        {
          id: 'theme-dark',
          label: t('header.useDark'),
          icon: Moon,
          run: () => void save({ theme: 'dark' }, { quiet: true }),
        },
        {
          id: 'theme-system',
          label: t('header.useSystem'),
          icon: Monitor,
          run: () => void save({ theme: 'system' }, { quiet: true }),
        },
        { id: 'logout', label: t('user.logout'), icon: LogOut, run: logout },
      ],
    },
  ];

  return (
    <CommandPalette
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery('');
        onOpenChange(next);
      }}
      label={t('header.searchLabel')}
      placeholder={t('header.search')}
      groups={groups}
      query={query}
      onQueryChange={setQuery}
    />
  );
}
