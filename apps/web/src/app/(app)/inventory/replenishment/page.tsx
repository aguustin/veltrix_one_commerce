import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReplenishmentPage } from '@/components/inventory/replenishment';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('replenishment.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <ReplenishmentPage />
    </Gate>
  );
}
