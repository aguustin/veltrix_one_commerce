'use client';

import type { IntegrationsDto } from '@commerce/contracts';
import { Badge, Card, PageHeader, Skeleton, Tabs, type Tone } from '@commerce/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';
import { ClientsTab, EventsTab, PlanTab, WebhooksTab } from './integrations-admin';

const TABS = ['status', 'clients', 'webhooks', 'events', 'plan'] as const;
type Tab = (typeof TABS)[number];

type Item = IntegrationsDto['items'][number];

const TONE: Record<Item['status'], Tone> = {
  active: 'ok',
  simulated: 'warn',
  not_configured: 'neutral',
  planned: 'neutral',
};

/**
 * Administración > Integraciones: estado, clientes del ecosistema Veltrix, webhooks, consola de
 * eventos y plan. La pestaña va en la URL (`?tab=`) para poder enlazarla desde avisos.
 */
export function IntegrationsPage() {
  const t = useTranslations('settings.integrationsPage');
  const ta = useTranslations('integrationsAdmin');
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = params.get('tab');
  const tab: Tab = TABS.includes(current as Tab) ? (current as Tab) : 'status';
  const content: Record<Tab, ReactNode> = {
    status: <StatusTab />,
    clients: <ClientsTab />,
    webhooks: <WebhooksTab />,
    events: <EventsTab />,
    plan: <PlanTab />,
  };
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Tabs
        label={t('title')}
        value={tab}
        onChange={(v) => router.replace(v === 'status' ? pathname : `${pathname}?tab=${v}`)}
        items={TABS.map((v) => ({ value: v, label: ta(`tabs.${v}`), content: content[v] }))}
      />
    </>
  );
}

/** Estado de las integraciones. Nunca muestra credenciales: sólo si están cargadas. */
function StatusTab() {
  const t = useTranslations('settings.integrationsPage');
  const { can } = useSession();
  const format = useFormat();
  const query = useQuery({
    queryKey: ['settings', 'integrations'],
    queryFn: () => api<IntegrationsDto>('settings/integrations'),
  });
  const detail = (key: string, v: string | number | boolean | null) => {
    if (v === null || v === '') return '—';
    if (typeof v === 'boolean') return t(v ? 'loaded' : 'missing');
    if (key.endsWith('On') && typeof v === 'string') return format.day(v);
    if (key.endsWith('At') && typeof v === 'string') return format.relative(v);
    if (key === 'environment' || key === 'adapter')
      return t.has(`values.${v}`) ? t(`values.${v}`) : String(v);
    return String(v);
  };
  return (
    <>
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : query.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {query.data.items.map((i) => (
            <Card
              key={i.id}
              title={t(`items.${i.id}.name`)}
              description={t(`items.${i.id}.description`)}
              action={<Badge tone={TONE[i.status]}>{t(`status.${i.status}`)}</Badge>}
            >
              {Object.keys(i.detail).length ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  {Object.entries(i.detail).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-ink-3">{t(`detail.${k}`)}</dt>
                      <dd className="truncate">{detail(k, v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-ink-3 text-sm">{t('plannedHint')}</p>
              )}
              {i.href && can('settings.organization.manage', 'payments.providers.manage') ? (
                <Link href={i.href} className="text-accent-ink mt-3 inline-block text-sm">
                  {t('configure')}
                </Link>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
