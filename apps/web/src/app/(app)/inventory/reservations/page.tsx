import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReservationsPage } from '@/components/inventory/reservations';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('reservations.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <ReservationsPage />
    </Gate>
  );
}
