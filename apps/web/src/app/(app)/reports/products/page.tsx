import { getTranslations } from 'next-intl/server';
import { ProductsReportPage } from '@/components/reports/commercial';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.products') };
}

export default function Page() {
  return <ProductsReportPage />;
}
