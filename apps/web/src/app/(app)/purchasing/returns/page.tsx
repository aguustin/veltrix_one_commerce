import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReturnsPage } from '@/components/purchasing/returns';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('returns.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['purchasing.view']}>
      <ReturnsPage />
    </Gate>
  );
}
