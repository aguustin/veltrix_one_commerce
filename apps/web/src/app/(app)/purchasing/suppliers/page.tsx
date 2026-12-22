import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SuppliersPage } from '@/components/purchasing/suppliers';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('suppliers.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['purchasing.view']}>
      <SuppliersPage />
    </Gate>
  );
}
