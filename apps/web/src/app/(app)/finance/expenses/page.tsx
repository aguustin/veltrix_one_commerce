import { getTranslations } from 'next-intl/server';
import { ExpensesPage } from '@/components/finance/expenses';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('expenses.title') };
}

export default function Page() {
  return <ExpensesPage />;
}
