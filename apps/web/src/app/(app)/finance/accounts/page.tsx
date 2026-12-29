import { getTranslations } from 'next-intl/server';
import { AccountsPage } from '@/components/finance/accounts';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('accounts.title') };
}

export default function Page() {
  return <AccountsPage />;
}
