import { getTranslations } from 'next-intl/server';
import { CashReportPage } from '@/components/reports/operations';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.cash') };
}

export default function Page() {
  return <CashReportPage />;
}
