import { getTranslations } from 'next-intl/server';
import { TreasuryPage } from '@/components/cash/treasury';

export async function generateMetadata() {
  return { title: (await getTranslations('cash'))('treasury.title') };
}

export default function Page() {
  return <TreasuryPage />;
}
