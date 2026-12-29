import { getTranslations } from 'next-intl/server';
import { FinanceReportPage } from '@/components/reports/operations';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.finance') };
}

export default function Page() {
  return <FinanceReportPage />;
}
