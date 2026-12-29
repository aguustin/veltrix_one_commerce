import { getTranslations } from 'next-intl/server';
import { ReconciliationPage } from '@/components/finance/reconciliation';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('reconciliation.title') };
}

export default function Page() {
  return <ReconciliationPage />;
}
