import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { InvoicesPage } from '@/components/purchasing/invoices';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('invoices.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['purchasing.view']}>
      <InvoicesPage />
    </Gate>
  );
}
