import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReceiptsPage } from '@/components/purchasing/receipts';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('receipts.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['purchasing.view']}>
      <ReceiptsPage />
    </Gate>
  );
}
