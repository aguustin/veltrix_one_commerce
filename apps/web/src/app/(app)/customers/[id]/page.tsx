import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CustomerDetailPage } from '@/components/customers/customers';

export async function generateMetadata() {
  return { title: (await getTranslations('customers'))('title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['customers.view']}>
      <CustomerDetailPage key={id} id={id} />
    </Gate>
  );
}
