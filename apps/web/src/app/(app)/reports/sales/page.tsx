import { getTranslations } from 'next-intl/server';
import { SalesReportPage } from '@/components/reports/commercial';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.sales') };
}

export default function Page() {
  return <SalesReportPage />;
}
