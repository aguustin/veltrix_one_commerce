import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { BranchesPage } from '@/components/settings/branches';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('branches') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.branches.manage']}>
      <BranchesPage />
    </Gate>
  );
}
