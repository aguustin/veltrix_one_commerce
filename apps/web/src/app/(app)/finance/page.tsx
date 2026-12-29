import { getTranslations } from 'next-intl/server';
import { FinanceOverviewPage } from '@/components/finance/overview';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('overview.title') };
}

export default function Page() {
  return <FinanceOverviewPage />;
}
