import { getTranslations } from 'next-intl/server';
import { ClassificationPage } from '@/components/catalog/classification';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('classification.title') };
}

export default function Page() {
  return <ClassificationPage />;
}
