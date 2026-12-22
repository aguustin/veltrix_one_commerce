import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CountDetailPage } from '@/components/inventory/counts';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('counts.title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['inventory.view']}>
      <CountDetailPage key={id} id={id} />
    </Gate>
  );
}
