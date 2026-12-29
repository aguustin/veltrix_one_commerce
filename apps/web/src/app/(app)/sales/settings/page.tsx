import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SalesSettingsPage } from '@/components/sales/fiscal';

export async function generateMetadata() {
  return { title: (await getTranslations('sales'))('settings.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <SalesSettingsPage />
    </Gate>
  );
}
