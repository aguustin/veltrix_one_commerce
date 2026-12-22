import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ObligationsPage } from '@/components/finance/obligations';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('obligations.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['finance.view']}>
      <ObligationsPage />
    </Gate>
  );
}
