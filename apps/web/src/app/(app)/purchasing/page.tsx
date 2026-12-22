import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { OrdersPage } from '@/components/purchasing/orders';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('orders.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['purchasing.view']}>
      <OrdersPage />
    </Gate>
  );
}
