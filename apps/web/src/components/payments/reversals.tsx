'use client';

import type { PaymentReversalDto, PaymentReversalPage } from '@commerce/contracts';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useSalesRefresh } from '../sales/common';
import { ReversalBadge } from './common';
import { PaymentDrawer } from './payments';

/** Reembolsos y contracargos: los contracargos abiertos se resuelven acá. */
export function ReversalsPage() {
  const t = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [resolving, setResolving] = useState<PaymentReversalDto | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['payments', 'reversals', { kind, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (kind) p.set('kind', kind);
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<PaymentReversalPage>(`payments/reversals?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<PaymentReversalDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{r.number}</span>
            <span className="text-ink-3 text-xs">{format.dateTime(r.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'kind',
        header: t('reversals.kind'),
        meta: { label: t('reversals.kind') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span>{t(`reversals.kinds.${r.kind}`)}</span>
            <span className="text-ink-3 text-xs">{r.reason}</span>
          </span>
        ),
      },
      {
        id: 'payment',
        header: t('reversals.payment'),
        meta: { label: t('reversals.payment') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">
              {r.payment.number} · {t(`methods.${r.payment.method}`)}
            </span>
            <span className="text-ink-3 text-xs">
              {t(`sources.${r.payment.source.type}`)} {r.payment.source.number ?? ''}
            </span>
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">{format.money(r.amount, r.currency)}</span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col gap-1">
            <ReversalBadge status={r.status} />
            {r.decisionNote ? <span className="text-ink-3 text-xs">{r.decisionNote}</span> : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: { label: tc('common.actions'), align: 'right' },
        cell: ({ row: { original: r } }) =>
          r.can.resolve ? (
            <span onClick={(e) => e.stopPropagation()}>
              <Button onClick={() => setResolving(r)}>{t('reversals.resolve')}</Button>
            </span>
          ) : null,
      },
    ],
    [t, tc, format],
  );
  return (
    <>
      <PageHeader title={t('reversals.title')} description={t('reversals.description')} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          className="w-44"
          aria-label={t('reversals.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('reversals.allKinds')}</option>
          <option value="refund">{t('reversals.kinds.refund')}</option>
          <option value="chargeback">{t('reversals.kinds.chargeback')}</option>
        </Select>
        <Select
          className="w-44"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {(['done', 'open', 'won', 'lost'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`reversals.status.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('reversals.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => setOpenId(r.payment.id)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Undo2}
              title={t('reversals.empty')}
              description={t('reversals.emptyBody')}
            />
          }
        />
      )}
      {resolving ? (
        <ResolveChargebackDialog reversal={resolving} onClose={() => setResolving(null)} />
      ) : null}
      {openId ? <PaymentDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function ResolveChargebackDialog({
  reversal,
  onClose,
}: {
  reversal: PaymentReversalDto;
  onClose: () => void;
}) {
  const t = useTranslations('payments.reversals');
  const tc = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const [outcome, setOutcome] = useState<'won' | 'lost'>('won');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api(`payments/reversals/${reversal.id}/resolve`, {
        method: 'POST',
        body: { outcome, note: note.trim() || null, version: reversal.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('resolved') });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('resolveTitle', {
        number: reversal.number,
        amount: format.money(reversal.amount, reversal.currency),
      })}
      description={t('resolveHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant={outcome === 'lost' ? 'danger' : 'primary'}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('resolve')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Segmented
          label={t('outcome')}
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: 'won', label: t('status.won') },
            { value: 'lost', label: t('status.lost') },
          ]}
        />
        <p className="text-ink-3 text-xs">{t(`outcomeHints.${outcome}`)}</p>
        <Field label={t('note')}>
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
