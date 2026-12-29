import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { OrdersPage } from '@/components/sales/sales';

export async function generateMetadata() {
  return { title: (await getTranslations('sales'))('orders.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['sales.view']}>
      <OrdersPage />
    </Gate>
  );
}
