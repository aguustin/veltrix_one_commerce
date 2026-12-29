import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SalesPage } from '@/components/sales/sales';

export async function generateMetadata() {
  return { title: (await getTranslations('sales'))('sales.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['sales.view']}>
      <SalesPage />
    </Gate>
  );
}
