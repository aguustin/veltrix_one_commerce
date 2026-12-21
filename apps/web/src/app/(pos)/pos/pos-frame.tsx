'use client';

import { buttonClass } from '@commerce/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useSession } from '@/components/session';
import { BranchSwitcher } from '@/components/shell/branch-switcher';
import { BrandMark } from '@/components/shell/app-shell';

/** Marco del POS: barra mínima con contexto de trabajo y salida al panel. */
export function PosFrame({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const { me } = useSession();
  return (
    <div className="bg-sunken grid h-dvh grid-rows-[56px_minmax(0,1fr)]">
      <header className="border-line-strong bg-surface flex items-center gap-3 border-b px-3">
        <Link href="/home" className={buttonClass('tertiary')}>
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          {t('pos.exit')}
        </Link>
        <span className="flex items-center gap-2 font-semibold">
          <BrandMark />
          {t('nav.pos')}
        </span>
        <BranchSwitcher />
        <span className="text-ink-3 ml-auto truncate text-sm">{me.member.displayName}</span>
      </header>
      <main id="content" className="min-h-0 overflow-auto p-4">
        {children}
      </main>
    </div>
  );
}
