'use client';

import { Button, PageHeader } from '@commerce/ui';
import { Plus, Tags } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { MovementDialog, MovementsTable } from './accounts';
import { CategoriesDialog } from './common';

/** Ingresos extraordinarios: dinero que entra a una cuenta sin venta ni cobro de por medio. */
export function IncomesPage() {
  const t = useTranslations('finance.incomes');
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const [categories, setCategories] = useState(false);
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('finance.manage') ? (
            <div className="flex gap-2">
              <Button icon={Tags} onClick={() => setCategories(true)}>
                {t('categories')}
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
                {t('new')}
              </Button>
            </div>
          ) : null
        }
      />
      <MovementsTable kind="income" />
      {creating ? (
        <MovementDialog preset={{ kind: 'income' }} onClose={() => setCreating(false)} />
      ) : null}
      {categories ? <CategoriesDialog kind="income" onClose={() => setCategories(false)} /> : null}
    </>
  );
}
