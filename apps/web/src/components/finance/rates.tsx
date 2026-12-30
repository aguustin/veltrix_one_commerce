'use client';

import type { ExchangeRateEntry, ExchangeRatePage } from '@commerce/contracts';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Coins, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency } from '../purchasing/common';
import { today } from './common';

/** Invalida las cotizaciones y lo que se calcula con ellas (reportes, sugerencias). */
function useRatesRefresh() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['exchange-rates', 'reports'])
      void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

/** Cotizaciones por moneda y fecha (P07, D108): moneda base por unidad de cada moneda. */
export function RatesPage() {
  const t = useTranslations('finance.rates');
  const tc = useTranslations();
  const format = useFormat();
  const { can } = useSession();
  const { showError } = useErrors();
  const base = useBaseCurrency();
  const refresh = useRatesRefresh();
  const canManage = can('finance.rates.manage') && !!base;
  const [currency, setCurrency] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [editing, setEditing] = useState<ExchangeRateEntry | 'new' | null>(null);
  const [removing, setRemoving] = useState<ExchangeRateEntry | null>(null);
  const filterCurrency = /^[A-Z]{3}$/.test(currency) ? currency : '';
  const list = useInfiniteQuery({
    queryKey: ['exchange-rates', 'list', { currency: filterCurrency, from, to }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (filterCurrency) p.set('currency', filterCurrency);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<ExchangeRatePage>(`finance/exchange-rates?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const remove = useMutation({
    mutationFn: (r: ExchangeRateEntry) =>
      api(`finance/exchange-rates/${r.id}`, { method: 'DELETE', body: { version: r.version } }),
    onSuccess: () => {
      refresh();
      toast({ title: t('deleted') });
      setRemoving(null);
    },
    onError: showError,
  });
  const columns = useMemo<ColumnDef<ExchangeRateEntry>[]>(
    () => [
      {
        id: 'date',
        header: t('fields.rateDate'),
        meta: { label: t('fields.rateDate') },
        cell: ({ row: { original: r } }) => format.day(r.rateDate),
      },
      {
        id: 'currency',
        header: t('fields.currency'),
        meta: { label: t('fields.currency') },
        cell: ({ row: { original: r } }) => <span className="font-medium">{r.currency}</span>,
      },
      {
        id: 'rate',
        header: t('fields.rate'),
        meta: { label: t('fields.rate'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">
            {format.number(Number(r.rate))} {base}
          </span>
        ),
      },
      {
        id: 'source',
        header: t('fields.source'),
        meta: { label: t('fields.source') },
        cell: ({ row: { original: r } }) =>
          r.source === 'manual' ? (
            <Badge tone="neutral">{t('manual')}</Badge>
          ) : (
            <Badge tone="accent">{t('automatic', { source: r.source })}</Badge>
          ),
      },
      {
        id: 'note',
        header: t('fields.note'),
        meta: { label: t('fields.note') },
        cell: ({ row: { original: r } }) => (
          <span className="text-ink-2 line-clamp-2 text-sm">{r.note}</span>
        ),
      },
      {
        id: 'updated',
        header: t('fields.updated'),
        meta: { label: t('fields.updated') },
        cell: ({ row: { original: r } }) => (
          <span className="text-ink-3 flex flex-col text-xs">
            <span>{format.dateTime(r.updatedAt)}</span>
            {r.updatedBy ? <span>{r.updatedBy.name}</span> : null}
          </span>
        ),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: tc('common.actions'),
              meta: { label: tc('common.actions'), align: 'right' as const },
              cell: ({ row: { original: r } }: { row: { original: ExchangeRateEntry } }) => (
                <span className="flex justify-end gap-1">
                  <IconButton
                    icon={Pencil}
                    size="sm"
                    label={tc('common.edit')}
                    onClick={() => setEditing(r)}
                  />
                  <IconButton
                    icon={Trash2}
                    size="sm"
                    label={tc('common.delete')}
                    onClick={() => setRemoving(r)}
                  />
                </span>
              ),
            },
          ]
        : []),
    ],
    [t, tc, format, base, canManage],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={base ? t('description', { base }) : t('noBase')}
        actions={
          canManage ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Input
          className="w-44"
          aria-label={t('fields.currency')}
          placeholder={t('allCurrencies')}
          maxLength={3}
          value={currency}
          onChange={(e) => setCurrency(e.target.value.toUpperCase())}
        />
        <Input
          type="date"
          className="w-40"
          aria-label={tc('reports.filters.from')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          type="date"
          className="w-40"
          aria-label={tc('reports.filters.to')}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={<EmptyState icon={Coins} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {editing && base ? (
        <RateDialog
          base={base}
          rate={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            refresh();
            setEditing(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t('deleteTitle')}
        description={t('deleteBody')}
        confirmLabel={tc('common.delete')}
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </>
  );
}

function RateDialog({
  base,
  rate: entry,
  onClose,
  onDone,
}: {
  base: string;
  rate: ExchangeRateEntry | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('finance.rates');
  const tc = useTranslations();
  const format = useFormat();
  const locale = useLocale();
  const { errorOf, fromApi } = useFormErrors();
  const [currency, setCurrency] = useState(entry?.currency ?? '');
  const [rateDate, setRateDate] = useState(entry?.rateDate ?? today());
  const [value, setValue] = useState(editableDecimal(entry?.rate ?? null, locale));
  const [note, setNote] = useState(entry?.note ?? '');
  const parsed = decimalField(value, 6);
  const save = useMutation({
    mutationFn: () =>
      entry
        ? api(`finance/exchange-rates/${entry.id}`, {
            method: 'PATCH',
            body: { rate: parsed ?? value, note: note.trim() || null, version: entry.version },
          })
        : api('finance/exchange-rates', {
            method: 'POST',
            body: { currency, rateDate, rate: parsed ?? value, note: note.trim() || null },
          }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      onDone();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={
        entry
          ? t('editTitle', { currency: entry.currency, date: format.day(entry.rateDate) })
          : t('new')
      }
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!value.trim() || (!entry && (currency.length !== 3 || !rateDate))}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {entry ? null : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('fields.currency')} required error={errorOf('currency')}>
              <Input
                value={currency}
                maxLength={3}
                className="uppercase"
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </Field>
            <Field label={t('fields.rateDate')} required error={errorOf('rateDate')}>
              <Input type="date" value={rateDate} onChange={(e) => setRateDate(e.target.value)} />
            </Field>
          </div>
        )}
        <Field
          label={t('fields.rate')}
          hint={
            (entry?.currency ?? currency).length === 3
              ? t('rateHint', { base, currency: entry?.currency ?? currency })
              : undefined
          }
          required
          error={errorOf('rate')}
        >
          <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label={t('fields.note')} error={errorOf('note')}>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
