'use client';

import type { InventorySettingsDto } from '@commerce/contracts';
import { Button, Card, Field, Input, PageHeader, Skeleton, Switch, toast } from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';

export function InventorySettingsPage() {
  const t = useTranslations('inventory');
  const settings = useQuery({
    queryKey: ['inventory', 'settings'],
    queryFn: () => api<InventorySettingsDto>('inventory/settings'),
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

function SettingsForm({ settings: s }: { settings: InventorySettingsDto }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const { locale } = useFormat();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [threshold, setThreshold] = useState(editableDecimal(s.adjustmentApprovalUnits, locale));
  const [expires, setExpires] = useState(s.reservationHours !== null);
  const [hours, setHours] = useState(String(s.reservationHours ?? 72));
  const save = useMutation({
    mutationFn: () =>
      api<InventorySettingsDto>('inventory/settings', {
        method: 'PATCH',
        body: {
          adjustmentApprovalUnits: decimalField(threshold) ?? threshold,
          reservationHours: expires ? Number.parseInt(hours, 10) || 0 : null,
          version: s.version,
        },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['inventory', 'settings'], d);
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
        <Field
          label={t('settings.approvalUnits')}
          hint={t('settings.approvalUnitsHint')}
          error={errorOf('adjustmentApprovalUnits')}
        >
          <Input
            value={threshold}
            inputMode="decimal"
            className="w-32"
            onChange={(e) => setThreshold(e.target.value)}
          />
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            {t('settings.reservationsExpire')}
            <span className="text-ink-3 block text-xs">{t('settings.reservationsExpireHint')}</span>
          </span>
          <Switch checked={expires} onCheckedChange={setExpires} />
        </label>
        {expires ? (
          <Field label={t('settings.reservationHours')} error={errorOf('reservationHours')}>
            <Input
              value={hours}
              inputMode="numeric"
              className="w-32"
              onChange={(e) => setHours(e.target.value)}
            />
          </Field>
        ) : null}
      </div>
    </Card>
  );
}
