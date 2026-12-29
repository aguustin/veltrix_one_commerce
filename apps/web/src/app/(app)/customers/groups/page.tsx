import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CustomerGroupsPage } from '@/components/customers/customers';

export async function generateMetadata() {
  return { title: (await getTranslations('customers'))('groups.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.view']}>
      <CustomerGroupsPage />
    </Gate>
  );
}
