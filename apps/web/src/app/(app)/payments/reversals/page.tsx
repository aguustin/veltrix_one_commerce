import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReversalsPage } from '@/components/payments/reversals';

export async function generateMetadata() {
  return { title: (await getTranslations('payments'))('reversals.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['payments.view']}>
      <ReversalsPage />
    </Gate>
  );
}
