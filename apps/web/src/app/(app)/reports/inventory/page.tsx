import { getTranslations } from 'next-intl/server';
import { InventoryReportPage } from '@/components/reports/operations';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.inventory') };
}

export default function Page() {
  return <InventoryReportPage />;
}
