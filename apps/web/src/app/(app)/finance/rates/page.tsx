import { getTranslations } from 'next-intl/server';
import { RatesPage } from '@/components/finance/rates';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('rates.title') };
}

export default function Page() {
  return <RatesPage />;
}
