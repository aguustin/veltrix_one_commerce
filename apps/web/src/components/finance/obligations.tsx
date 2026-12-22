'use client';

import {
  ObligationStatus,
  type ObligationDto,
  type ObligationPage,
  type ObligationStatus as Status,
  type ObligationSummary,
} from '@commerce/contracts';
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  PageHeader,
  Select,
  Skeleton,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Landmark } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';
import { SupplierPicker } from '../purchasing/common';

const TONE: Record<Status, Tone> = {
  open: 'warn',
  partially_paid: 'accent',
  paid: 'ok',
  cancelled: 'neutral',
};

/**
 * Obligaciones (Etapa 4, P01): lo que se le debe a proveedores y lo que tienen a favor. Finanzas
 * es su única dueña; las originan los comprobantes de Compras. Los pagos llegan en etapas
 * posteriores.
 */
export function ObligationsPage() {
  const t = useTranslations('finance');
  const format = useFormat();
  const { can } = useSession();
  const [direction, setDirection] = useState('payable');
  const [status, setStatus] = useState('pending');
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const summary = useQuery({
    queryKey: ['finance', 'obligations', 'summary'],
    queryFn: () => api<ObligationSummary>('finance/obligations/summary'),
  });
  const list = useInfiniteQuery({
    queryKey: ['finance', 'obligations', { direction, status, supplier: supplier?.id }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (direction) p.set('direction', direction);
      if (status === 'overdue') p.set('overdue', 'true');
      else if (status === 'pending') p.set('status', 'open');
      else if (status) p.set('status', status);
      if (supplier) p.set('supplierId', supplier.id);
      if (pageParam) p.set('cursor', pageParam);
      return api<ObligationPage>(`finance/obligations?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ObligationDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{o.number}</span>
            <span className="text-ink-3 text-xs">{o.description}</span>
          </span>
        ),
      },
      {
        id: 'counterparty',
        header: t('fields.counterparty'),
        meta: { label: t('fields.counterparty') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span>{o.counterparty.name}</span>
            <span className="text-ink-3 text-xs">
              {[o.source.number, o.branch?.name].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'issued',
        header: t('fields.issuedOn'),
        meta: { label: t('fields.issuedOn') },
        cell: ({ row: { original: o } }) => format.day(o.issuedOn),
      },
      {
        id: 'due',
        header: t('fields.dueOn'),
        meta: { label: t('fields.dueOn') },
        cell: ({ row: { original: o } }) =>
          o.dueOn ? (
            <span className={o.overdue ? 'text-danger font-medium' : ''}>
              {format.day(o.dueOn)}
              {o.overdue ? ` · ${t('overdue')}` : ''}
            </span>
          ) : (
            ''
          ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: o } }) => (
          <span className="tabular-nums">{format.money(o.amount, o.currency)}</span>
        ),
      },
      {
        id: 'outstanding',
        header: t('fields.outstanding'),
        meta: { label: t('fields.outstanding'), align: 'right' },
        cell: ({ row: { original: o } }) =>
          o.status === 'cancelled' ? (
            ''
          ) : (
            <span className="font-medium tabular-nums">
              {format.money(o.outstanding, o.currency)}
            </span>
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: o } }) => (
          <Badge tone={TONE[o.status]}>{t(`status.${o.status}`)}</Badge>
        ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader title={t('obligations.title')} description={t('obligations.description')} />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.isPending ? (
          <Skeleton className="h-20 sm:col-span-2" />
        ) : summary.data?.items.length ? (
          summary.data.items.map((s) => (
            <Card key={s.currency}>
              <p className="text-ink-3 text-xs">{t('summary.payable', { currency: s.currency })}</p>
              <p className="text-xl font-semibold tabular-nums">
                {format.money(s.payable, s.currency)}
              </p>
              <p className="text-ink-3 text-xs">
                {Number(s.overdue) ? (
                  <span className="text-danger">
                    {t('summary.overdue', { amount: format.money(s.overdue, s.currency) })}
                  </span>
                ) : null}
                {Number(s.overdue) && Number(s.dueSoon) ? ' · ' : ''}
                {Number(s.dueSoon)
                  ? t('summary.dueSoon', { amount: format.money(s.dueSoon, s.currency) })
                  : ''}
              </p>
              {Number(s.receivable) ? (
                <p className="text-ok text-xs">
                  {t('summary.receivable', { amount: format.money(s.receivable, s.currency) })}
                </p>
              ) : null}
            </Card>
          ))
        ) : null}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          className="w-48"
          aria-label={t('fields.direction')}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="payable">{t('direction.payable')}</option>
          <option value="receivable">{t('direction.receivable')}</option>
          <option value="">{t('direction.all')}</option>
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="pending">{t('filters.pending')}</option>
          <option value="overdue">{t('filters.overdue')}</option>
          {ObligationStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
          <option value="">{t('filters.all')}</option>
        </Select>
        {can('purchasing.view') ? (
          <div className="w-64">
            <SupplierPicker
              value={supplier?.id ?? null}
              selectedLabel={supplier?.name}
              onChange={setSupplier}
              placeholder={t('filters.allSuppliers')}
            />
          </div>
        ) : null}
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('obligations.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Landmark}
              title={t('obligations.empty')}
              description={t('obligations.emptyBody')}
            />
          }
        />
      )}
    </>
  );
}
