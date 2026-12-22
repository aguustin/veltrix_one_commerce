import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Gate } from '@/components/gate';
import { OperationsPage } from '@/components/inventory/operations';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('operations.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <Suspense>
        <OperationsPage />
      </Suspense>
    </Gate>
  );
}
