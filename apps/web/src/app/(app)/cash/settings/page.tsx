import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CashSettingsPage } from '@/components/cash/treasury';

export async function generateMetadata() {
  return { title: (await getTranslations('cash'))('settings.title') };
}

export default function Page() {
  return (
    <Gate anyOf={['cash.treasury.manage']}>
      <CashSettingsPage />
    </Gate>
  );
}
