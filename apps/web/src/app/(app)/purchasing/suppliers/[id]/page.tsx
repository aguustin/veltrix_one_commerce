import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SupplierDetailPage } from '@/components/purchasing/suppliers';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('suppliers.title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['purchasing.view']}>
      <SupplierDetailPage key={id} id={id} />
    </Gate>
  );
}
