import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProvidersPage } from '@/components/payments/providers';

export async function generateMetadata() {
  return { title: (await getTranslations('payments'))('providers.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['payments.providers.manage']}>
      <ProvidersPage />
    </Gate>
  );
}
