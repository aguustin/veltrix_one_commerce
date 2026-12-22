import { getTranslations } from 'next-intl/server';
import { PromotionsPage } from '@/components/catalog/promotions';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('promotions.title') };
}

export default function Page() {
  return <PromotionsPage />;
}
