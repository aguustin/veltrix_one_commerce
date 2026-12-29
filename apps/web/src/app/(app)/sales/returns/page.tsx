import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReturnsPage } from '@/components/sales/returns';

export async function generateMetadata() {
  return { title: (await getTranslations('sales'))('returns.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['sales.view']}>
      <ReturnsPage />
    </Gate>
  );
}
