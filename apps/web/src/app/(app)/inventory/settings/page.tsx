import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { InventorySettingsPage } from '@/components/inventory/settings';

export async function generateMetadata() {
  return { title: (await getTranslations('inventory'))('settings.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <InventorySettingsPage />
    </Gate>
  );
}
