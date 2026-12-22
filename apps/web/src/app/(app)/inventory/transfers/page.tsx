import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { TransfersPage } from '@/components/inventory/transfers';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('transfers.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <TransfersPage />
    </Gate>
  );
}
