import type { PermissionKey } from '@commerce/contracts';
import { buttonClass, Card, EmptyState, PageHeader } from '@commerce/ui';
import { ChevronRight, House, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { SetupChecklist } from '@/components/home/setup-checklist';
import { getAccess, getMe, getOrganizationSettings, getSetupProgress } from '@/lib/api';
import { visibleSettings } from '@/lib/navigation';

export default async function HomePage() {
  const [me, access] = await Promise.all([getMe(), getAccess()]);
  if (!me?.ok || !access?.ok) return null;
  const t = await getTranslations();
  const can = (...anyOf: PermissionKey[]) =>
    anyOf.some((key) => (access.data.permissions[key] ?? 'none') !== 'none');
  const admin = can('settings.organization.manage');
  const [settings, progress] = admin
    ? await Promise.all([getOrganizationSettings(), getSetupProgress()])
    : [null, null];
  const onboardingPending = settings?.ok === true && settings.data.onboardingCompletedAt === null;
  const setupPending = progress?.ok === true && !progress.data.completed;
  const setup = visibleSettings(can)
    .filter((g) => g.id !== 'personal')
    .flatMap((g) => g.entries);
  return (
    <>
      <PageHeader
        title={t('home.greeting', { name: me.data.member.displayName })}
        description={me.data.organization.name}
      />
      <div className="flex flex-col gap-4">
        {setupPending ? (
          <SetupChecklist progress={progress.data} />
        ) : onboardingPending ? (
          <Card>
            <EmptyState
              icon={Sparkles}
              title={t('home.onboardingTitle')}
              description={t('home.onboardingBody')}
              actions={
                <Link href="/settings/organization" className={buttonClass('primary')}>
                  {t('home.onboardingAction')}
                </Link>
              }
            />
          </Card>
        ) : (
          <Card>
            <EmptyState
              icon={House}
              title={t('home.emptyTitle')}
              description={t('home.emptyBody')}
            />
          </Card>
        )}
        {setup.length > 0 ? (
          <Card title={t('home.setupTitle')}>
            <ul className="-mx-2 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {setup.map((e) => (
                <li key={e.id}>
                  <Link
                    href={e.href}
                    className="hover:bg-muted flex h-10 items-center justify-between rounded-sm px-2 text-sm"
                  >
                    {t(`settings.${e.id}`)}
                    <ChevronRight size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}
