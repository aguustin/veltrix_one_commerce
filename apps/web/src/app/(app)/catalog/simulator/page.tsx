import { getTranslations } from 'next-intl/server';
import { SimulatorPage } from '@/components/catalog/simulator';

export async function generateMetadata() {
  return { title: (await getTranslations('catalog'))('simulator.title') };
}

export default function Page() {
  return <SimulatorPage />;
}
