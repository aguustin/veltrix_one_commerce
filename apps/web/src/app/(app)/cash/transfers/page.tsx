import { getTranslations } from 'next-intl/server';
import { TransfersPage } from '@/components/cash/treasury';

export async function generateMetadata() {
  return { title: (await getTranslations('cash'))('transfersPage.title') };
}

export default function Page() {
  return <TransfersPage />;
}
