import { getTranslations } from 'next-intl/server';
import { IncomesPage } from '@/components/finance/incomes';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('incomes.title') };
}

export default function Page() {
  return <IncomesPage />;
}
