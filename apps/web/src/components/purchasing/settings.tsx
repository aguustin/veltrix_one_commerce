'use client';

import type { PurchasingSettingsDto } from '@commerce/contracts';
import { Button, Card, Field, Input, PageHeader, Skeleton, Switch, toast } from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { editableDecimal } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { dec, useBaseCurrency } from './common';

export function PurchasingSettingsPage() {
  const t = useTranslations('purchasing');
  const settings = useQuery({
    queryKey: ['purchasing', 'settings'],
    queryFn: () => api<PurchasingSettingsDto>('purchasing/settings'),
  });
  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.description')} />
      {settings.error ? (
        <LoadError error={settings.error} retry={settings.refetch} />
      ) : settings.data ? (
        <SettingsForm key={settings.data.version} settings={settings.data} />
      ) : (
        <Skeleton className="h-48" />
      )}
    </>
  );
}

function SettingsForm({ settings: s }: { settings: PurchasingSettingsDto }) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const { locale } = useFormat();
  const base = useBaseCurrency();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [approval, setApproval] = useState(s.approvalThreshold !== null);
  const [threshold, setThreshold] = useState(editableDecimal(s.approvalThreshold ?? '0', locale));
  const [term, setTerm] = useState(String(s.defaultPaymentTermDays));
  const save = useMutation({
    mutationFn: () =>
      api<PurchasingSettingsDto>('purchasing/settings', {
        method: 'PATCH',
        body: {
          approvalThreshold: approval ? dec(threshold || '0', 2) : null,
          defaultPaymentTermDays: Number.parseInt(term, 10) || 0,
          version: s.version,
        },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['purchasing', 'settings'], d);
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  return (
    <Card
      footer={
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
          {tc('common.save')}
        </Button>
      }
    >
      <div className="flex max-w-120 flex-col gap-5">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            {t('settings.requireApproval')}
            <span className="text-ink-3 block text-xs">{t('settings.requireApprovalHint')}</span>
          </span>
          <Switch checked={approval} onCheckedChange={setApproval} />
        </label>
        {approval ? (
          <Field
            label={t('settings.threshold', { currency: base ?? '' })}
            hint={t('settings.thresholdHint')}
            error={errorOf('approvalThreshold')}
          >
            <Input
              value={threshold}
              inputMode="decimal"
              className="w-40"
              onChange={(e) => setThreshold(e.target.value)}
            />
          </Field>
        ) : null}
        <Field
          label={t('settings.defaultTerm')}
          hint={t('settings.defaultTermHint')}
          error={errorOf('defaultPaymentTermDays')}
        >
          <Input
            value={term}
            inputMode="numeric"
            className="w-24"
            onChange={(e) => setTerm(e.target.value)}
          />
        </Field>
      </div>
    </Card>
  );
}
