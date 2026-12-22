import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { PurchasingSettingsPage } from '@/components/purchasing/settings';

export async function generateMetadata() {
  return { title: (await getTranslations('purchasing'))('settings.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <PurchasingSettingsPage />
    </Gate>
  );
}
