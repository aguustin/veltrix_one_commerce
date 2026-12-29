'use client';

import {
  PaymentMethod,
  PaymentStatus,
  type PaymentDto,
  type PaymentPage,
  type PaymentReversalPage,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { PaymentStatusBadge, RegisterSelect, useSalesRefresh } from '../sales/common';
import { ReversalBadge, useProviders } from './common';

/** Transacciones de pago (02 §8): verificación de lo informado, costos y reversiones. */
export function PaymentsPage() {
  const t = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const providers = useProviders();
  const [status, setStatus] = useState<string>('');
  const [method, setMethod] = useState('');
  const [direction, setDirection] = useState('');
  const [providerId, setProviderId] = useState('');
  const [settlement, setSettlement] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ p: PaymentDto; what: 'confirm' | 'reject' } | null>(
    null,
  );
  const list = useInfiniteQuery({
    queryKey: ['payments', 'list', { status, method, direction, providerId, settlement }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (method) p.set('method', method);
      if (direction) p.set('direction', direction);
      if (providerId) p.set('providerId', providerId);
      if (settlement) p.set('settlement', settlement);
      if (pageParam) p.set('cursor', pageParam);
      return api<PaymentPage>(`payments?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<PaymentDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{p.number}</span>
            <span className="text-ink-3 text-xs">{format.dateTime(p.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'source',
        header: t('fields.source'),
        meta: { label: t('fields.source') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span>
              {t(`sources.${p.source.type}`)} {p.source.number ?? ''}
            </span>
            <span className="text-ink-3 text-xs">
              {[p.customer?.name, p.branch.name, p.shift?.number].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'method',
        header: t('fields.method'),
        meta: { label: t('fields.method') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span>
              {t(`methods.${p.method}`)}
              {p.direction === 'refund' ? (
                <span className="ml-1">
                  <Badge tone="neutral">{t('directions.refund')}</Badge>
                </span>
              ) : null}
            </span>
            <span className="text-ink-3 text-xs">
              {[p.provider?.name, p.reference].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col items-end tabular-nums">
            <span>{format.money(p.amount, p.currency)}</span>
            {p.netExpected !== null ? (
              <span className="text-ink-3 text-xs">
                {t('netShort', { amount: format.money(p.netExpected, p.currency) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-wrap gap-1">
            <PaymentStatusBadge status={p.status} />
            {p.settlement ? <Badge tone="ok">{t('settledBadge')}</Badge> : null}
            {Number(p.reversedAmount) ? <Badge tone="danger">{t('reversedBadge')}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: { label: tc('common.actions'), align: 'right' },
        cell: ({ row: { original: p } }) =>
          p.can.decide ? (
            <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              <Button variant="tertiary" onClick={() => setDeciding({ p, what: 'reject' })}>
                {t('reject')}
              </Button>
              <Button onClick={() => setDeciding({ p, what: 'confirm' })}>{t('confirm')}</Button>
            </span>
          ) : null,
      },
    ],
    [t, tc, format],
  );
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          className="w-44"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {PaymentStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-44"
          aria-label={t('fields.method')}
          value={method}
          onChange={(e) => setMethod(e.target.value)}
        >
          <option value="">{t('allMethods')}</option>
          {PaymentMethod.options.map((m) => (
            <option key={m} value={m}>
              {t(`methods.${m}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-44"
          aria-label={t('fields.direction')}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="">{t('allDirections')}</option>
          <option value="inbound">{t('directions.inbound')}</option>
          <option value="refund">{t('directions.refund')}</option>
        </Select>
        {providers.data?.length ? (
          <Select
            className="w-44"
            aria-label={t('fields.provider')}
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
          >
            <option value="">{t('allProviders')}</option>
            {providers.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        ) : null}
        <Select
          className="w-48"
          aria-label={t('fields.settlement')}
          value={settlement}
          onChange={(e) => setSettlement(e.target.value)}
        >
          <option value="">{t('allSettlement')}</option>
          <option value="pending">{t('settlementFilter.pending')}</option>
          <option value="settled">{t('settlementFilter.settled')}</option>
        </Select>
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
          onRowClick={(r) => setOpenId(r.id)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={<EmptyState icon={CreditCard} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {deciding ? (
        <DecidePaymentDialog
          payment={deciding.p}
          what={deciding.what}
          onClose={() => setDeciding(null)}
        />
      ) : null}
      {openId ? <PaymentDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function DecidePaymentDialog({
  payment,
  what,
  onClose,
}: {
  payment: PaymentDto;
  what: 'confirm' | 'reject';
  onClose: () => void;
}) {
  const t = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: () =>
      api<PaymentDto>(`payments/${payment.id}/${what}`, {
        method: 'POST',
        body: { version: payment.version, note: note.trim() || null },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t(what === 'confirm' ? 'confirmed' : 'rejected') });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(what === 'confirm' ? 'confirmTitle' : 'rejectTitle', {
        number: payment.number,
        amount: format.money(payment.amount, payment.currency),
      })}
      description={t(what === 'confirm' ? 'confirmBody' : 'rejectBody')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant={what === 'confirm' ? 'primary' : 'danger'}
            loading={decide.isPending}
            onClick={() => decide.mutate()}
          >
            {t(what)}
          </Button>
        </>
      }
    >
      <Field label={t('fields.note')}>
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

/** Detalle de una transacción: costos, liquidación y reversiones. */
export function PaymentDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('payments');
  const format = useFormat();
  const [action, setAction] = useState<'refund' | 'chargeback' | null>(null);
  const payment = useQuery({
    queryKey: ['payments', 'detail', id],
    queryFn: () => api<PaymentDto>(`payments/${id}`),
  });
  const reversals = useQuery({
    queryKey: ['payments', 'reversals', { paymentId: id }],
    queryFn: () => api<PaymentReversalPage>(`payments/reversals?paymentId=${id}`),
  });
  const p = payment.data;
  const money = (v: string | null) => (v === null || !p ? '—' : format.money(v, p.currency));
  return (
    <Drawer
      open
      width={560}
      onOpenChange={(v) => !v && onClose()}
      title={p ? `${p.number} · ${t(`methods.${p.method}`)}` : t('title')}
      footer={
        p && (p.can.refund || p.can.chargeback) ? (
          <div className="flex justify-end gap-2">
            {p.can.chargeback ? (
              <Button onClick={() => setAction('chargeback')}>{t('chargeback')}</Button>
            ) : null}
            {p.can.refund ? (
              <Button variant="primary" onClick={() => setAction('refund')}>
                {t('refund')}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {payment.error ? (
        <LoadError error={payment.error} retry={payment.refetch} />
      ) : !p ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <PaymentStatusBadge status={p.status} />
            {p.direction === 'refund' ? (
              <Badge tone="neutral">{t('directions.refund')}</Badge>
            ) : null}
            <span className="text-ink-3 text-xs">
              {format.dateTime(p.createdAt)} · {p.createdBy?.name ?? ''} · {p.branch.name}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <dt className="text-ink-2">{t('fields.source')}</dt>
            <dd className="text-right">
              {t(`sources.${p.source.type}`)} {p.source.number ?? ''}
            </dd>
            {p.customer ? (
              <>
                <dt className="text-ink-2">{t('fields.customer')}</dt>
                <dd className="text-right">{p.customer.name}</dd>
              </>
            ) : null}
            <dt className="text-ink-2">{t('fields.amount')}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(p.amount)}</dd>
            {p.reference ? (
              <>
                <dt className="text-ink-2">{t('fields.reference')}</dt>
                <dd className="text-right">{p.reference}</dd>
              </>
            ) : null}
            {p.cardBrand || p.installments ? (
              <>
                <dt className="text-ink-2">{t('fields.cardBrand')}</dt>
                <dd className="text-right">
                  {[p.cardBrand, p.installments ? t('installmentsN', { n: p.installments }) : null]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </>
            ) : null}
            {p.refundOf ? (
              <>
                <dt className="text-ink-2">{t('fields.refundOf')}</dt>
                <dd className="text-right tabular-nums">{p.refundOf.number}</dd>
              </>
            ) : null}
          </dl>
          {p.provider ? (
            <dl className="border-line grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border p-3">
              <dt className="col-span-2 font-semibold">{p.provider.name}</dt>
              <dt className="text-ink-2">{t('fields.fee')}</dt>
              <dd className="text-right tabular-nums">{money(p.feeAmount)}</dd>
              <dt className="text-ink-2">{t('fields.financialCost')}</dt>
              <dd className="text-right tabular-nums">{money(p.financialCost)}</dd>
              <dt className="text-ink-2">{t('fields.withholding')}</dt>
              <dd className="text-right tabular-nums">{money(p.withholdingAmount)}</dd>
              <dt className="font-semibold">{t('fields.netExpected')}</dt>
              <dd className="text-right font-semibold tabular-nums">{money(p.netExpected)}</dd>
              <dt className="text-ink-2">{t('fields.settlementExpectedOn')}</dt>
              <dd className="text-right">
                {p.settlementExpectedOn ? format.day(p.settlementExpectedOn) : '—'}
              </dd>
              <dt className="text-ink-2">{t('fields.settlement')}</dt>
              <dd className="text-right tabular-nums">
                {p.settlement?.number ?? t('settlementFilter.pending')}
              </dd>
            </dl>
          ) : null}
          {Number(p.reversedAmount) ? (
            <p className="text-danger">
              {t('reversedAmount', { amount: money(p.reversedAmount) })}
            </p>
          ) : null}
          {reversals.data?.items.length ? (
            <section>
              <h3 className="mb-2 font-semibold">{t('reversals.title')}</h3>
              <ul className="flex flex-col gap-1">
                {reversals.data.items.map((r) => (
                  <li key={r.id} className="border-line flex items-center gap-2 border-b py-1">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span>
                        {r.number} · {t(`reversals.kinds.${r.kind}`)}
                      </span>
                      <span className="text-ink-3 text-xs">
                        {format.dateTime(r.createdAt)} · {r.reason}
                      </span>
                    </span>
                    <ReversalBadge status={r.status} />
                    <span className="tabular-nums">{format.money(r.amount, r.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
      {p && action ? (
        <ReverseDialog payment={p} kind={action} onClose={() => setAction(null)} />
      ) : null}
    </Drawer>
  );
}

function ReverseDialog({
  payment,
  kind,
  onClose,
}: {
  payment: PaymentDto;
  kind: 'refund' | 'chargeback';
  onClose: () => void;
}) {
  const t = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const queryClient = useQueryClient();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const left = (Number(payment.amount) - Number(payment.reversedAmount)).toFixed(2);
  const [value, setValue] = useState(left);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [registerId, setRegisterId] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api(`payments/${payment.id}/${kind === 'refund' ? 'refund' : 'chargebacks'}`, {
        method: 'POST',
        body:
          kind === 'refund'
            ? {
                amount: decimalField(value, 2) ?? value,
                reason: reason.trim(),
                reference: reference.trim() || null,
                registerId,
                version: payment.version,
              }
            : {
                amount: decimalField(value, 2) ?? value,
                reason: reason.trim(),
                version: payment.version,
              },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      refresh();
      toast({ title: t(kind === 'refund' ? 'refunded' : 'chargebackOpened') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t(kind === 'refund' ? 'refundTitle' : 'chargebackTitle', { number: payment.number })}
      description={t(kind === 'refund' ? 'refundHint' : 'chargebackHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="danger"
            disabled={!value.trim() || !reason.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t(kind)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field
          label={t('fields.amount')}
          required
          error={errorOf('amount')}
          hint={t('available', { amount: format.money(left, payment.currency) })}
        >
          <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label={t('fields.reason')} required error={errorOf('reason')}>
          <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {kind === 'refund' ? (
          <>
            <Field label={t('fields.reference')}>
              <Input
                value={reference}
                maxLength={100}
                onChange={(e) => setReference(e.target.value)}
              />
            </Field>
            {payment.method === 'cash' ? (
              <Field
                label={t('fields.register')}
                required
                error={errorOf('registerId') ?? errorOf('refunds')}
              >
                <RegisterSelect
                  value={registerId}
                  onChange={setRegisterId}
                  branchId={payment.branch.id}
                />
              </Field>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
