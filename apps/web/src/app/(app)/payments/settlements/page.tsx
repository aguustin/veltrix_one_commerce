import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SettlementsPage } from '@/components/payments/settlements';

export async function generateMetadata() {
  return { title: (await getTranslations('payments'))('settlements.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['payments.view']}>
      <SettlementsPage />
    </Gate>
  );
}
