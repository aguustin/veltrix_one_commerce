import { getTranslations } from 'next-intl/server';
import { DashboardPage } from '@/components/reports/dashboard';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('areas.dashboard') };
}

export default function Page() {
  return <DashboardPage />;
}
