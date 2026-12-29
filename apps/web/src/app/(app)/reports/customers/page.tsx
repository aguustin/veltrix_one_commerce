import { getTranslations } from 'next-intl/server';
import { CustomersReportPage } from '@/components/reports/commercial';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.customers') };
}

export default function Page() {
  return <CustomersReportPage />;
}
