import { getTranslations } from 'next-intl/server';
import { ObligationsPage } from '@/components/finance/obligations';

export async function generateMetadata() {
  return { title: (await getTranslations('finance'))('obligations.title') };
}

export default function Page() {
  return <ObligationsPage />;
}
