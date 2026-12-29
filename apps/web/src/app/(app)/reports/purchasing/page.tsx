import { getTranslations } from 'next-intl/server';
import { PurchasingReportPage } from '@/components/reports/operations';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.purchasing') };
}

export default function Page() {
  return <PurchasingReportPage />;
}
