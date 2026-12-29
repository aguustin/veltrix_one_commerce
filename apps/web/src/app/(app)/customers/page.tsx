import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CustomersPage } from '@/components/customers/customers';

export async function generateMetadata() {
  return { title: (await getTranslations('customers'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.view']}>
      <CustomersPage />
    </Gate>
  );
}
