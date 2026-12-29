import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { PaymentsPage } from '@/components/payments/payments';

export async function generateMetadata() {
  return { title: (await getTranslations('payments'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['payments.view']}>
      <PaymentsPage />
    </Gate>
  );
}
