'use client';

import type {
  FinancePaymentDto,
  FinancePaymentPage,
  ObligationDirection,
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
  Segmented,
  Select,
  Skeleton,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, HandCoins, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency } from '../purchasing/common';
import { RegisterSelect } from '../sales/common';
import {
  AccountSelect,
  allocationBody,
  AllocationPicker,
  allocationTotal,
  emptyParty,
  partyBody,
  PartyFields,
  partyReady,
  ReasonDialog,
  today,
  useFinanceRefresh,
  type Allocations,
  type Party,
} from './common';

/** Pagos a acreedores y cobros de lo que nos deben, con sus imputaciones y anticipos. */
export function FinancePaymentsPage() {
  const t = useTranslations('finance.payments');
  const format = useFormat();
  const { can } = useSession();
  const [direction, setDirection] = useState('');
  const [status, setStatus] = useState('recorded');
  const [unapplied, setUnapplied] = useState(false);
  const [creating, setCreating] = useState<ObligationDirection | null>(null);
  const [compensating, setCompensating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['finance', 'payments', { direction, status, unapplied }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (direction) p.set('direction', direction);
      if (status) p.set('status', status);
      if (unapplied) p.set('unapplied', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api<FinancePaymentPage>(`finance/payments?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<FinancePaymentDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{p.number}</span>
            <span className="text-ink-3 text-xs">{format.day(p.occurredOn)}</span>
          </span>
        ),
      },
      {
        id: 'counterparty',
        header: t('fields.counterparty'),
        meta: { label: t('fields.counterparty') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span>{p.counterparty.name}</span>
            <span className="text-ink-3 text-xs">{t(`direction.${p.direction}`)}</span>
          </span>
        ),
      },
      {
        id: 'method',
        header: t('fields.method'),
        meta: { label: t('fields.method') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span>{t(`methods.${p.method}`)}</span>
            <span className="text-ink-3 text-xs">
              {p.account?.name ?? (p.shift ? `${p.shift.register.name} · ${p.shift.number}` : '')}
            </span>
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col items-end">
            <span className={`tabular-nums ${p.status === 'cancelled' ? 'line-through' : ''}`}>
              {format.money(p.amount, p.currency)}
            </span>
            {Number(p.unapplied) > 0 && p.status === 'recorded' ? (
              <span className="text-accent text-xs">
                {t('advance', { amount: format.money(p.unapplied, p.currency) })}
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
          <Badge tone={p.status === 'recorded' ? 'ok' : 'neutral'}>{t(`status.${p.status}`)}</Badge>
        ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('finance.pay') ? (
            <div className="flex gap-2">
              <Button icon={ArrowLeftRight} onClick={() => setCompensating(true)}>
                {t('compensate')}
              </Button>
              <Button icon={HandCoins} onClick={() => setCreating('receivable')}>
                {t('newCollection')}
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setCreating('payable')}>
                {t('newPayment')}
              </Button>
            </div>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select
          className="w-44"
          aria-label={t('fields.direction')}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="">{t('allDirections')}</option>
          <option value="payable">{t('direction.payable')}</option>
          <option value="receivable">{t('direction.receivable')}</option>
        </Select>
        <Select
          className="w-40"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="recorded">{t('status.recorded')}</option>
          <option value="cancelled">{t('status.cancelled')}</option>
          <option value="">{t('allStatuses')}</option>
        </Select>
        <Button
          variant={unapplied ? 'primary' : 'secondary'}
          onClick={() => setUnapplied(!unapplied)}
        >
          {t('onlyAdvances')}
        </Button>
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
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState icon={HandCoins} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {creating ? (
        <PayDialog
          preset={{ direction: creating }}
          onClose={() => setCreating(null)}
          onDone={(id) => {
            setCreating(null);
            setOpenId(id);
          }}
        />
      ) : null}
      {compensating ? <CompensationDialog onClose={() => setCompensating(false)} /> : null}
      {openId ? <FinancePaymentDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

export interface PayPreset {
  direction: ObligationDirection;
  party?: Party;
  currency?: string;
  obligation?: { id: string; outstanding: string };
}

/** Pago o cobro desde una cuenta o una caja, imputado a obligaciones (el resto queda de anticipo). */
export function PayDialog({
  preset,
  onClose,
  onDone,
}: {
  preset: PayPreset;
  onClose: () => void;
  onDone?: (id: string) => void;
}) {
  const t = useTranslations('finance.payments');
  const tc = useTranslations();
  const format = useFormat();
  const base = useBaseCurrency();
  const { can } = useSession();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [party, setParty] = useState<Party>(preset.party ?? emptyParty);
  const [currency, setCurrency] = useState(preset.currency ?? base ?? 'ARS');
  const [method, setMethod] = useState<'account' | 'cash'>('account');
  const [accountId, setAccountId] = useState('');
  const [registerId, setRegisterId] = useState<string | null>(null);
  const [value, setValue] = useState(preset.obligation?.outstanding ?? '');
  const [occurredOn, setOccurredOn] = useState(today());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [allocations, setAllocations] = useState<Allocations>(
    preset.obligation ? { [preset.obligation.id]: preset.obligation.outstanding } : {},
  );
  const amount = Number(decimalField(value, 2) ?? 0);
  const allocated = allocationTotal(allocations);
  const save = useMutation({
    mutationFn: () =>
      api<FinancePaymentDto>('finance/payments', {
        method: 'POST',
        body: {
          direction: preset.direction,
          ...partyBody(party),
          method,
          accountId: method === 'account' ? accountId || null : null,
          registerId: method === 'cash' ? registerId : null,
          currency,
          amount: decimalField(value, 2) ?? value,
          occurredOn,
          reference: reference.trim() || null,
          note: note.trim() || null,
          allocations: allocationBody(allocations),
        },
      }),
    onSuccess: (p) => {
      refresh();
      toast({ title: t('saved', { number: p.number }) });
      onDone?.(p.id);
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t(preset.direction === 'payable' ? 'payTitle' : 'collectTitle')}
      description={t('payHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={
              !partyReady(party) ||
              amount <= 0 ||
              allocated > amount + 0.001 ||
              (method === 'account' ? !accountId : !registerId)
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t(preset.direction === 'payable' ? 'pay' : 'collect')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <PartyFields
          value={party}
          onChange={(p) => {
            setParty(p);
            if (!preset.obligation) setAllocations({});
          }}
          required
          error={errorOf('counterpartyName')}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('fields.currency')} error={errorOf('currency')}>
            <Input
              value={currency}
              maxLength={3}
              disabled={!!preset.obligation}
              onChange={(e) => {
                setCurrency(e.target.value.toUpperCase());
                setAllocations({});
              }}
            />
          </Field>
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label={t('fields.occurredOn')} required error={errorOf('occurredOn')}>
            <Input type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
          </Field>
        </div>
        <Segmented
          label={t('fields.method')}
          value={method}
          onChange={setMethod}
          options={[
            { value: 'account', label: t('methods.account') },
            ...(can('cash.operate') ? [{ value: 'cash' as const, label: t('methods.cash') }] : []),
          ]}
        />
        {method === 'account' ? (
          <Field label={t('fields.account')} required error={errorOf('accountId')}>
            <AccountSelect
              label={t('fields.account')}
              value={accountId}
              onChange={setAccountId}
              currency={currency}
            />
          </Field>
        ) : (
          <Field
            label={t('fields.register')}
            required
            hint={t('cashHint')}
            error={errorOf('registerId') ?? errorOf('amount')}
          >
            <RegisterSelect value={registerId} onChange={setRegisterId} />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.reference')} error={errorOf('reference')}>
            <Input
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field label={t('fields.note')}>
            <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">{t('allocationsTitle')}</p>
          <AllocationPicker
            direction={preset.direction}
            currency={currency}
            party={party}
            value={allocations}
            onChange={setAllocations}
            limit={amount}
          />
          {errorOf('allocations') ? (
            <p className="text-danger text-xs">{errorOf('allocations')}</p>
          ) : null}
          <p className={`text-xs ${allocated > amount + 0.001 ? 'text-danger' : 'text-ink-3'}`}>
            {t('allocationSummary', {
              allocated: format.money(String(allocated), currency),
              advance: format.money(String(Math.max(amount - allocated, 0)), currency),
            })}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

export function FinancePaymentDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('finance.payments');
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { showError } = useErrors();
  const [applying, setApplying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const payment = useQuery({
    queryKey: ['finance', 'payment', id],
    queryFn: () => api<FinancePaymentDto>(`finance/payments/${id}`),
  });
  const p = payment.data;
  const cancel = useMutation({
    mutationFn: (reason: string) =>
      api(`finance/payments/${id}/cancel`, {
        method: 'POST',
        body: { reason, version: p!.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('cancelled', { number: p!.number }) });
      setCancelling(false);
    },
    onError: showError,
  });
  const money = (v: string) => (p ? format.money(v, p.currency) : '');
  return (
    <Drawer
      open
      width={640}
      onOpenChange={(v) => !v && onClose()}
      title={p ? `${p.number} · ${p.counterparty.name}` : t('title')}
      footer={
        p && (p.can.apply || p.can.cancel) ? (
          <div className="flex justify-end gap-2">
            {p.can.cancel ? (
              <Button variant="tertiary" onClick={() => setCancelling(true)}>
                {t('cancel')}
              </Button>
            ) : null}
            {p.can.apply ? (
              <Button variant="primary" onClick={() => setApplying(true)}>
                {t('apply')}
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
          <div className="flex flex-wrap gap-2">
            <Badge tone={p.status === 'recorded' ? 'ok' : 'neutral'}>
              {t(`status.${p.status}`)}
            </Badge>
            <Badge tone="neutral">{t(`direction.${p.direction}`)}</Badge>
            <Badge tone="accent">{t(`methods.${p.method}`)}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt className="text-ink-3">{t('fields.amount')}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(p.amount)}</dd>
            <dt className="text-ink-3">{t('fields.applied')}</dt>
            <dd className="text-right tabular-nums">{money(p.appliedAmount)}</dd>
            {p.method !== 'compensation' ? (
              <>
                <dt className="text-ink-3">{t('fields.unapplied')}</dt>
                <dd className="text-right tabular-nums">{money(p.unapplied)}</dd>
              </>
            ) : null}
            <dt className="text-ink-3">{t('fields.occurredOn')}</dt>
            <dd className="text-right">{format.day(p.occurredOn)}</dd>
            {p.account ? (
              <>
                <dt className="text-ink-3">{t('fields.account')}</dt>
                <dd className="text-right">
                  {p.account.name}
                  {p.movement ? ` · ${p.movement.number}` : ''}
                </dd>
              </>
            ) : null}
            {p.shift ? (
              <>
                <dt className="text-ink-3">{t('fields.register')}</dt>
                <dd className="text-right">
                  {p.shift.register.name} · {p.shift.number}
                </dd>
              </>
            ) : null}
            {p.reference ? (
              <>
                <dt className="text-ink-3">{t('fields.reference')}</dt>
                <dd className="text-right">{p.reference}</dd>
              </>
            ) : null}
          </dl>
          {p.note ? <p className="text-ink-2">{p.note}</p> : null}
          {p.cancelReason ? (
            <p className="text-ink-3">{t('cancelledReason', { reason: p.cancelReason })}</p>
          ) : null}
          <div>
            <p className="mb-2 font-semibold">{t('allocationsTitle')}</p>
            {p.allocations.length ? (
              <ul className="border-line divide-line divide-y rounded-md border">
                {p.allocations.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="flex flex-col">
                      <span className="font-medium tabular-nums">{a.obligation.number}</span>
                      <span className="text-ink-3 text-xs">
                        {a.obligation.description} · {t(`direction.${a.obligation.direction}`)}
                      </span>
                    </span>
                    <span className="tabular-nums">{money(a.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-3">{t('noAllocations')}</p>
            )}
          </div>
        </div>
      )}
      {applying && p ? <ApplyDialog payment={p} onClose={() => setApplying(false)} /> : null}
      {cancelling && p ? (
        <ReasonDialog
          title={t('cancelTitle', { number: p.number })}
          description={t(p.method === 'cash' ? 'cancelCashHint' : 'cancelHint')}
          action={t('cancel')}
          min={5}
          loading={cancel.isPending}
          onConfirm={(r) => cancel.mutate(r)}
          onClose={() => setCancelling(false)}
        />
      ) : null}
    </Drawer>
  );
}

function ApplyDialog({ payment, onClose }: { payment: FinancePaymentDto; onClose: () => void }) {
  const t = useTranslations('finance.payments');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [allocations, setAllocations] = useState<Allocations>({});
  const limit = Number(payment.unapplied);
  const total = allocationTotal(allocations);
  const party: Party =
    payment.counterparty.type === 'supplier'
      ? { supplier: { id: payment.counterparty.id!, name: payment.counterparty.name }, name: '' }
      : { supplier: null, name: payment.counterparty.name };
  const save = useMutation({
    mutationFn: () =>
      api(`finance/payments/${payment.id}/apply`, {
        method: 'POST',
        body: { allocations: allocationBody(allocations), version: payment.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('applied') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('applyTitle', { number: payment.number })}
      description={t('applyHint', { amount: format.money(payment.unapplied, payment.currency) })}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={total <= 0 || total > limit + 0.001}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('apply')}
          </Button>
        </>
      }
    >
      <AllocationPicker
        direction={payment.direction}
        currency={payment.currency}
        party={party}
        value={allocations}
        onChange={setAllocations}
        limit={limit}
      />
      {errorOf('allocations') ? (
        <p className="text-danger mt-2 text-xs">{errorOf('allocations')}</p>
      ) : null}
    </Dialog>
  );
}

/** Compensa notas de crédito u otros saldos a favor contra deudas del mismo proveedor. */
function CompensationDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('finance.payments');
  const tc = useTranslations();
  const format = useFormat();
  const base = useBaseCurrency();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [party, setParty] = useState<Party>(emptyParty);
  const [currency, setCurrency] = useState(base ?? 'ARS');
  const [occurredOn, setOccurredOn] = useState(today());
  const [note, setNote] = useState('');
  const [payables, setPayables] = useState<Allocations>({});
  const [receivables, setReceivables] = useState<Allocations>({});
  const pay = allocationTotal(payables);
  const rec = allocationTotal(receivables);
  const save = useMutation({
    mutationFn: () =>
      api<FinancePaymentDto>('finance/compensations', {
        method: 'POST',
        body: {
          supplierId: party.supplier?.id,
          currency,
          occurredOn,
          payables: allocationBody(payables),
          receivables: allocationBody(receivables),
          note: note.trim() || null,
        },
      }),
    onSuccess: (p) => {
      refresh();
      toast({ title: t('saved', { number: p.number }) });
      onClose();
    },
    onError: fromApi,
  });
  const balanced = pay > 0 && Math.abs(pay - rec) < 0.005;
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('compensateTitle')}
      description={t('compensateHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!party.supplier || !balanced}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('compensate')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <PartyFields
          value={party}
          supplierOnly
          required
          onChange={(p) => {
            setParty(p);
            setPayables({});
            setReceivables({});
          }}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('fields.currency')}>
            <Input
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </Field>
          <Field label={t('fields.occurredOn')} required>
            <Input type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
          </Field>
          <Field label={t('fields.note')}>
            <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <p className="text-sm font-semibold">{t('debts')}</p>
        <AllocationPicker
          direction="payable"
          currency={currency}
          party={party}
          value={payables}
          onChange={setPayables}
          limit={rec || undefined}
        />
        <p className="text-sm font-semibold">{t('credits')}</p>
        <AllocationPicker
          direction="receivable"
          currency={currency}
          party={party}
          value={receivables}
          onChange={setReceivables}
          limit={pay || undefined}
        />
        <p className={`text-xs ${balanced || !pay ? 'text-ink-3' : 'text-danger'}`}>
          {t('compensateSummary', {
            debts: format.money(String(pay), currency),
            credits: format.money(String(rec), currency),
          })}
        </p>
        {errorOf('receivables') ? (
          <p className="text-danger text-xs">{errorOf('receivables')}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
