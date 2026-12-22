import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CountsPage } from '@/components/inventory/counts';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('counts.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <CountsPage />
    </Gate>
  );
}
