import { getTranslations } from 'next-intl/server';
import { ExchangePage } from '@/components/catalog/exchange';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('exchange.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['catalog.import', 'catalog.export']}>
      <ExchangePage />
    </Gate>
  );
}
