import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { StockPageView } from '@/components/inventory/stock';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('stock.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['inventory.view']}>
      <StockPageView />
    </Gate>
  );
}
