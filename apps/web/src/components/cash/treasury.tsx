'use client';

import type {
  CashSettingsDto,
  CashTransferPage,
  CashTransferStatus,
  TreasuryDto,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  toast,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Landmark } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { DecideDialog, ShiftDrawer, TransferList } from './shift';

/** Tesorería: saldo de cada caja, entregas en tránsito y diferencias por aprobar. */
export function TreasuryPage() {
  const t = useTranslations('cash');
  const format = useFormat();
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{
    item: TreasuryDto['pending'][number];
    what: 'approve' | 'reject';
  } | null>(null);
  const { can } = useSession();
  const data = useQuery({
    queryKey: ['cash', 'treasury'],
    queryFn: () => api<TreasuryDto>('cash/treasury'),
  });
  const d = data.data;
  return (
    <>
      <PageHeader title={t('treasury.title')} description={t('treasury.description')} />
      {data.error ? <LoadError error={data.error} retry={data.refetch} /> : null}
      {!d ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {d.totals.map((x) => (
              <Card key={x.currency} title={t('treasury.total', { currency: x.currency })}>
                <p className="text-2xl font-semibold tabular-nums">
                  {format.money(x.amount, x.currency)}
                </p>
                {Number(x.inTransit) ? (
                  <p className="text-ink-3 text-xs">
                    {t('treasury.inTransitAmount', {
                      amount: format.money(x.inTransit, x.currency),
                    })}
                  </p>
                ) : null}
              </Card>
            ))}
          </div>
          {d.pending.length ? (
            <section>
              <h2 className="mb-2 text-base font-semibold">{t('treasury.pending')}</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {d.pending.map((p) => (
                  <li
                    key={`${p.type}-${p.id}`}
                    className="border-line flex flex-wrap items-center gap-2 rounded-md border p-2"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span>
                        <span className="font-medium">
                          {t(`treasury.pendingKinds.${p.type}`)} {p.number}
                        </span>{' '}
                        · {p.register.name} · {p.branch.name}
                      </span>
                      <span className="text-ink-3 text-xs">
                        {p.lines
                          .filter((l) => Number(l.difference))
                          .map((l) => format.money(l.difference, l.currency))
                          .join(' · ')}
                        {' · '}
                        {p.createdBy?.name ?? ''} · {format.dateTime(p.createdAt)}
                        {p.reason ? ` · ${p.reason}` : ''}
                      </span>
                    </span>
                    <Button variant="tertiary" onClick={() => setShiftId(p.shiftId)}>
                      {t('viewShift')}
                    </Button>
                    {can('cash.difference.approve') ? (
                      <>
                        <Button
                          variant="tertiary"
                          onClick={() => setDeciding({ item: p, what: 'reject' })}
                        >
                          {t('reject')}
                        </Button>
                        <Button onClick={() => setDeciding({ item: p, what: 'approve' })}>
                          {t('approve')}
                        </Button>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <h2 className="mb-2 text-base font-semibold">{t('treasury.registers')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {d.registers.map((r) => (
                <Card
                  key={r.register.id}
                  title={
                    <span className="flex items-center gap-2">
                      {r.register.name}
                      <span className="text-ink-3 text-xs font-normal">
                        {r.register.code} · {r.register.branch.name}
                      </span>
                    </span>
                  }
                  description={t(`registerKinds.${r.register.kind}`)}
                  action={
                    r.openShift ? (
                      <Button variant="tertiary" onClick={() => setShiftId(r.openShift!.id)}>
                        {t('viewShift')}
                      </Button>
                    ) : undefined
                  }
                >
                  <div className="flex flex-col gap-1 text-sm">
                    <span>
                      {r.openShift ? (
                        <Badge tone="ok">{t('status.open')}</Badge>
                      ) : !r.isActive ? (
                        <Badge tone="neutral">{t('registers.inactive')}</Badge>
                      ) : (
                        <Badge tone="neutral">{t('status.closed')}</Badge>
                      )}{' '}
                      <span className="text-ink-3 text-xs">
                        {r.openShift
                          ? `${r.openShift.number} · ${r.openShift.openedBy?.name ?? ''}`
                          : r.lastClosedAt
                            ? t('treasury.lastClosed', { date: format.dateTime(r.lastClosedAt) })
                            : ''}
                      </span>
                    </span>
                    {r.balances.length ? (
                      r.balances.map((b) => (
                        <span key={b.currency} className="text-lg font-semibold tabular-nums">
                          {format.money(b.amount, b.currency)}
                        </span>
                      ))
                    ) : (
                      <span className="text-ink-3">{t('treasury.noBalance')}</span>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          </section>
          <section>
            <h2 className="mb-2 text-base font-semibold">{t('treasury.inTransit')}</h2>
            {d.inTransit.length ? (
              <TransferList items={d.inTransit} />
            ) : (
              <p className="text-ink-3 text-sm">{t('treasury.noTransit')}</p>
            )}
          </section>
        </div>
      )}
      {shiftId ? <ShiftDrawer id={shiftId} onClose={() => setShiftId(null)} /> : null}
      {deciding ? (
        <DecideDialog
          title={t(deciding.what === 'approve' ? 'approveTitle' : 'rejectTitle', {
            number: deciding.item.number,
          })}
          what={deciding.what}
          path={
            deciding.item.type === 'audit'
              ? `cash/audits/${deciding.item.id}/${deciding.what}`
              : `cash/shifts/${deciding.item.id}/difference/${deciding.what}`
          }
          version={deciding.item.version}
          shiftId={deciding.item.shiftId}
          onClose={() => setDeciding(null)}
        />
      ) : null}
    </>
  );
}

const STATUSES: CashTransferStatus[] = ['in_transit', 'received', 'cancelled'];

/** Historial de entregas de efectivo entre cajas. */
export function TransfersPage() {
  const t = useTranslations('cash');
  const [status, setStatus] = useState('');
  const list = useInfiniteQuery({
    queryKey: ['cash', 'transfers', { status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<CashTransferPage>(`cash/transfers?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  return (
    <>
      <PageHeader
        title={t('transfersPage.title')}
        description={t('transfersPage.description')}
        actions={
          <Select
            className="w-44"
            aria-label={t('fields.status')}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{t('allStatuses')}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`transferStatus.${s}`)}
              </option>
            ))}
          </Select>
        }
      />
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : list.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.length ? (
        <div className="text-sm">
          <TransferList items={rows} />
          {list.hasNextPage ? (
            <div className="mt-3">
              <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                {t('loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          icon={ArrowLeftRight}
          title={t('transfersPage.empty')}
          description={t('transfersPage.emptyBody')}
        />
      )}
    </>
  );
}

/** Configuración de caja: tolerancia de diferencias. */
export function CashSettingsPage() {
  const t = useTranslations('cash.settings');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const settings = useQuery({
    queryKey: ['cash', 'settings'],
    queryFn: () => api<CashSettingsDto>('cash/settings'),
  });
  const [tolerance, setTolerance] = useState('');
  useEffect(() => {
    if (settings.data) setTolerance(settings.data.differenceTolerance);
  }, [settings.data]);
  const save = useMutation({
    mutationFn: () =>
      api<CashSettingsDto>('cash/settings', {
        method: 'PATCH',
        body: {
          differenceTolerance: decimalField(tolerance, 2) ?? tolerance,
          version: settings.data!.version,
        },
      }),
    onSuccess: (s) => {
      queryClient.setQueryData(['cash', 'settings'], s);
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {settings.error ? <LoadError error={settings.error} retry={settings.refetch} /> : null}
      <Card
        title={t('differences')}
        description={t('differencesHint')}
        footer={
          <Button
            variant="primary"
            disabled={!settings.data}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        }
      >
        <Field
          label={t('tolerance')}
          hint={t('toleranceHint')}
          error={errorOf('differenceTolerance')}
        >
          <Input
            value={tolerance}
            inputMode="decimal"
            className="w-40"
            onChange={(e) => setTolerance(e.target.value)}
          />
        </Field>
      </Card>
      <p className="text-ink-3 mt-4 flex items-center gap-2 text-xs">
        <Landmark size={14} aria-hidden /> {t('registersHint')}
      </p>
    </>
  );
}
