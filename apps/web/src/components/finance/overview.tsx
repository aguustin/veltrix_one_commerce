'use client';

import type {
  CashFlowDto,
  FinanceAlertsDto,
  FinanceAlertType,
  FinanceSettingsDto,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Skeleton,
  toast,
  type Tone,
} from '@commerce/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { LineChart, Settings } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useFinanceRefresh } from './common';

const ALERT_LINK: Record<FinanceAlertType, string> = {
  payable_overdue: '/finance/obligations',
  payable_due_soon: '/finance/obligations',
  receivable_overdue: '/finance/obligations',
  settlement_late: '/payments/settlements',
  account_negative: '/finance/accounts',
  statement_unmatched: '/finance/reconciliation',
};
const SEVERITY_TONE: Record<string, Tone> = { danger: 'danger', warn: 'warn', info: 'neutral' };

/** Visión financiera consolidada: alertas, dinero disponible y flujo de fondos proyectado. */
export function FinanceOverviewPage() {
  const t = useTranslations('finance.overview');
  const format = useFormat();
  const { can } = useSession();
  const [days, setDays] = useState('30');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const alerts = useQuery({
    queryKey: ['finance', 'alerts'],
    queryFn: () => api<FinanceAlertsDto>('finance/alerts'),
  });
  const flow = useQuery({
    queryKey: ['finance', 'cash-flow', days],
    queryFn: () => api<CashFlowDto>(`finance/cash-flow?days=${days}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('finance.manage') ? (
            <Button icon={Settings} onClick={() => setSettingsOpen(true)}>
              {t('settings')}
            </Button>
          ) : null
        }
      />
      <section aria-label={t('alerts')} className="mb-6">
        {alerts.error ? (
          <LoadError error={alerts.error} retry={alerts.refetch} />
        ) : alerts.isPending ? (
          <Skeleton className="h-20" />
        ) : !alerts.data.items.length ? (
          <p className="text-ink-3 text-sm">{t('noAlerts')}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {alerts.data.items.map((a) => (
              <Link key={a.type} href={ALERT_LINK[a.type]} className="block">
                <Card className="hover:border-accent h-full">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">
                      {t(`alertTypes.${a.type}`, { days: alerts.data.dueSoonDays })}
                    </p>
                    <Badge tone={SEVERITY_TONE[a.severity] ?? 'neutral'}>{a.count}</Badge>
                  </div>
                  {a.amounts.length ? (
                    <p className="text-ink-2 mt-1 text-sm tabular-nums">
                      {a.amounts.map((x) => format.money(x.amount, x.currency)).join(' · ')}
                    </p>
                  ) : null}
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-semibold">{t('flowTitle')}</h2>
        <Segmented
          label={t('horizon')}
          value={days}
          onChange={setDays}
          options={['30', '60', '90'].map((d) => ({ value: d, label: t('days', { days: d }) }))}
        />
      </div>
      {flow.error ? (
        <LoadError error={flow.error} retry={flow.refetch} />
      ) : flow.isPending ? (
        <Skeleton className="h-64" />
      ) : !flow.data.currencies.length ? (
        <EmptyState icon={LineChart} title={t('empty')} description={t('emptyBody')} />
      ) : (
        <div className="flex flex-col gap-6">
          {flow.data.currencies.map((c) => (
            <Card key={c.currency} title={t('currencyTitle', { currency: c.currency })}>
              <dl className="mb-4 grid gap-3 sm:grid-cols-3">
                {(['accounts', 'cash', 'total'] as const).map((k) => (
                  <div key={k} className="border-line rounded-md border p-3">
                    <dt className="text-ink-3 text-xs">{t(`available.${k}`)}</dt>
                    <dd
                      className={`text-lg font-semibold tabular-nums ${Number(c.available[k]) < 0 ? 'text-danger' : ''}`}
                    >
                      {format.money(c.available[k], c.currency)}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('flowTitle')}</caption>
                  <thead>
                    <tr className="text-ink-3 border-line border-b text-left text-xs">
                      <th className="py-2 pr-3 font-medium">{t('cols.period')}</th>
                      {(
                        [
                          'settlements',
                          'receivables',
                          'customers',
                          'payables',
                          'net',
                          'projected',
                        ] as const
                      ).map((k) => (
                        <th key={k} className="py-2 pr-3 text-right font-medium">
                          {t(`cols.${k}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {c.buckets.map((b) => (
                      <tr key={`${b.from}-${b.to}`} className="border-line border-b last:border-0">
                        <th scope="row" className="py-2 pr-3 text-left font-normal">
                          {b.from
                            ? t('range', { from: format.day(b.from), to: format.day(b.to) })
                            : t('overdue')}
                        </th>
                        {(['settlements', 'receivables', 'customers'] as const).map((k) => (
                          <td key={k} className="py-2 pr-3 text-right tabular-nums">
                            {Number(b[k]) ? format.money(b[k], c.currency) : '—'}
                          </td>
                        ))}
                        <td className="text-danger py-2 pr-3 text-right tabular-nums">
                          {Number(b.payables) ? format.money(`-${b.payables}`, c.currency) : '—'}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right font-medium tabular-nums ${Number(b.net) < 0 ? 'text-danger' : ''}`}
                        >
                          {format.money(b.net, c.currency)}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right font-semibold tabular-nums ${Number(b.projected) < 0 ? 'text-danger' : ''}`}
                        >
                          {format.money(b.projected, c.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
          <p className="text-ink-3 text-xs">{t('flowHint')}</p>
        </div>
      )}
      {settingsOpen ? <SettingsDialog onClose={() => setSettingsOpen(false)} /> : null}
    </>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('finance.overview');
  const tc = useTranslations();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const settings = useQuery({
    queryKey: ['finance', 'settings'],
    queryFn: () => api<FinanceSettingsDto>('finance/settings'),
  });
  const [value, setValue] = useState<string | null>(null);
  const days = value ?? String(settings.data?.dueSoonDays ?? '');
  const save = useMutation({
    mutationFn: () =>
      api('finance/settings', {
        method: 'PATCH',
        body: { dueSoonDays: Number(days), version: settings.data!.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('settings')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!settings.data || !/^\d{1,2}$/.test(days)}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      {settings.error ? (
        <LoadError error={settings.error} retry={settings.refetch} />
      ) : (
        <Field label={t('dueSoonDays')} hint={t('dueSoonHint')} error={errorOf('dueSoonDays')}>
          <Input
            value={days}
            inputMode="numeric"
            className="w-24"
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
      )}
    </Dialog>
  );
}
