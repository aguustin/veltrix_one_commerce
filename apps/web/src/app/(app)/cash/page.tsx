import { getTranslations } from 'next-intl/server';
import { CashPage } from '@/components/cash/cash';

export async function generateMetadata() {
  return { title: (await getTranslations('cash'))('title') };
}

export default function Page() {
  return <CashPage />;
}
