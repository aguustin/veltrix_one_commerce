import { getTranslations } from 'next-intl/server';
import { FinancePaymentsPage } from '@/components/finance/payments';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('payments.title') };
}

export default function Page() {
  return <FinancePaymentsPage />;
}
