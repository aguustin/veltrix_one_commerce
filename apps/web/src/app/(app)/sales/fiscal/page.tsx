import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { FiscalDocumentsPage } from '@/components/sales/fiscal';

export async function generateMetadata() {
  return { title: (await getTranslations('fiscal'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['sales.view']}>
      <FiscalDocumentsPage />
    </Gate>
  );
}
