import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { PriceListsPage } from '@/components/catalog/price-lists';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('priceLists.title') };
}

export default function Page() {
  return (
    <Suspense>
      <PriceListsPage />
    </Suspense>
  );
}
