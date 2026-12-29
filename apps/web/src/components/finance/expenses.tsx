'use client';

import type { ExpenseDto, ExpensePage } from '@commerce/contracts';
import {
  Badge,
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
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Receipt, Tags } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { decimalField } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { ShiftDrawer } from '../cash/shift';
import { useBaseCurrency } from '../purchasing/common';
import {
  AccountSelect,
  CategoriesDialog,
  emptyParty,
  PartyFields,
  today,
  useCategories,
  useFinanceRefresh,
  type Party,
} from './common';
import { ObligationDrawer } from './obligations';

/**
 * Gastos: los de efectivo nacen en Caja; los demás se registran aquí, pagados desde una cuenta o a
 * pagar (generan su obligación).
 */
export function ExpensesPage() {
  const t = useTranslations('finance.expenses');
  const tc = useTranslations();
  const format = useFormat();
  const { can } = useSession();
  const categories = useCategories('expense');
  const [status, setStatus] = useState('');
  const [payment, setPayment] = useState('');
  const [creating, setCreating] = useState(false);
  const [obligationId, setObligationId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [managing, setManaging] = useState(false);
  const [cancelling, setCancelling] = useState<ExpenseDto | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['finance', 'expenses', { status, categoryId, payment, from, to }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (categoryId) p.set('categoryId', categoryId);
      if (payment) p.set('payment', payment);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<ExpensePage>(`finance/expenses?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ExpenseDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{e.number}</span>
            <span className="text-ink-3 text-xs">{format.day(e.issuedOn)}</span>
          </span>
        ),
      },
      {
        id: 'description',
        header: t('fields.description'),
        meta: { label: t('fields.description') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col">
            <span>{e.description}</span>
            <span className="text-ink-3 text-xs">
              {[e.category?.name ?? t('noCategory'), e.branch?.name, e.receipt]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'source',
        header: t('fields.source'),
        meta: { label: t('fields.source') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col items-start">
            <span className="text-ink-3 text-xs">{t(`payment.${e.payment}`)}</span>
            {e.source?.shift ? (
              <Button variant="tertiary" onClick={() => setShiftId(e.source!.shift!.id)}>
                {t('fromShift', { number: e.source.shift.number })}
              </Button>
            ) : e.source?.movement ? (
              <span>
                {e.source.movement.account.name} · {e.source.movement.number}
              </span>
            ) : e.source?.obligation ? (
              <Button variant="tertiary" onClick={() => setObligationId(e.source!.obligation!.id)}>
                {e.source.obligation.number}
              </Button>
            ) : null}
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: e } }) => (
          <span className={`tabular-nums ${e.status === 'cancelled' ? 'line-through' : ''}`}>
            {format.money(e.amount, e.currency)}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col gap-1">
            <Badge tone={e.status === 'recorded' ? 'ok' : 'neutral'}>
              {t(`status.${e.status}`)}
            </Badge>
            {e.cancelReason ? <span className="text-ink-3 text-xs">{e.cancelReason}</span> : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: { label: tc('common.actions'), align: 'right' },
        cell: ({ row: { original: e } }) =>
          e.can.cancel ? (
            <Button variant="tertiary" onClick={() => setCancelling(e)}>
              {t('cancel')}
            </Button>
          ) : null,
      },
    ],
    [t, tc, format],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('finance.manage') ? (
            <div className="flex gap-2">
              <Button icon={Tags} onClick={() => setManaging(true)}>
                {t('categories')}
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
                {t('new')}
              </Button>
            </div>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Select
          className="w-40"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          <option value="recorded">{t('status.recorded')}</option>
          <option value="cancelled">{t('status.cancelled')}</option>
        </Select>
        <Select
          className="w-44"
          aria-label={t('fields.payment')}
          value={payment}
          onChange={(e) => setPayment(e.target.value)}
        >
          <option value="">{t('allPayments')}</option>
          {(['cash', 'account', 'later'] as const).map((m) => (
            <option key={m} value={m}>
              {t(`payment.${m}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.category')}
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">{t('allCategories')}</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          className="w-40"
          aria-label={t('fields.from')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          type="date"
          className="w-40"
          aria-label={t('fields.to')}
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
          empty={<EmptyState icon={Receipt} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {managing ? <CategoriesDialog kind="expense" onClose={() => setManaging(false)} /> : null}
      {creating ? <ExpenseDialog onClose={() => setCreating(false)} /> : null}
      {obligationId ? (
        <ObligationDrawer id={obligationId} onClose={() => setObligationId(null)} />
      ) : null}
      {cancelling ? (
        <CancelExpenseDialog expense={cancelling} onClose={() => setCancelling(null)} />
      ) : null}
      {shiftId ? <ShiftDrawer id={shiftId} onClose={() => setShiftId(null)} /> : null}
    </>
  );
}

function CancelExpenseDialog({ expense, onClose }: { expense: ExpenseDto; onClose: () => void }) {
  const t = useTranslations('finance.expenses');
  const tc = useTranslations();
  const format = useFormat();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api(`finance/expenses/${expense.id}/cancel`, {
        method: 'POST',
        body: { reason: reason.trim(), version: expense.version },
      }),
    onSuccess: () => {
      for (const key of ['finance', 'cash'])
        void queryClient.invalidateQueries({ queryKey: [key] });
      toast({ title: t('cancelled', { number: expense.number }) });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('cancelTitle', {
        number: expense.number,
        amount: format.money(expense.amount, expense.currency),
      })}
      description={t(`cancelHints.${expense.payment}`)}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.close')}</Button>
          <Button
            variant="danger"
            disabled={!reason.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('cancel')}
          </Button>
        </>
      }
    >
      <Field label={t('fields.reason')} required>
        <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Dialog>
  );
}

/** Gasto pagado desde una cuenta o a pagar (el de efectivo se registra desde Caja). */
function ExpenseDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('finance.expenses');
  const tc = useTranslations();
  const base = useBaseCurrency();
  const categories = useCategories('expense');
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [mode, setMode] = useState<'account' | 'later'>('account');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [party, setParty] = useState<Party>(emptyParty);
  const [receipt, setReceipt] = useState('');
  const [currency, setCurrency] = useState(base ?? 'ARS');
  const [value, setValue] = useState('');
  const [issuedOn, setIssuedOn] = useState(today());
  const [accountId, setAccountId] = useState('');
  const [dueOn, setDueOn] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<ExpenseDto>('finance/expenses', {
        method: 'POST',
        body: {
          description: description.trim(),
          categoryId: categoryId || null,
          supplierId: party.supplier?.id ?? null,
          counterpartyName: party.supplier ? null : party.name.trim() || null,
          branchId: null,
          receipt: receipt.trim() || null,
          currency,
          amount: decimalField(value, 2) ?? value,
          issuedOn,
          payment:
            mode === 'account'
              ? { mode, accountId, reference: null }
              : { mode, dueOn: dueOn || null },
        },
      }),
    onSuccess: (e) => {
      refresh();
      toast({ title: t('created', { number: e.number }) });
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
      title={t('new')}
      description={t('newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={
              !description.trim() ||
              !value.trim() ||
              (mode === 'account' ? !accountId : !party.supplier && !party.name.trim())
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Segmented
          label={t('fields.payment')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'account', label: t('payment.account') },
            { value: 'later', label: t('payment.later') },
          ]}
        />
        <p className="text-ink-3 text-xs">{t(`paymentHints.${mode}`)}</p>
        <Field label={t('fields.description')} required error={errorOf('description')}>
          <Input
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.category')} error={errorOf('categoryId')}>
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">{t('noCategory')}</option>
              {(categories.data ?? [])
                .filter((c) => c.isActive)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label={t('fields.receipt')} error={errorOf('receipt')}>
            <Input value={receipt} maxLength={100} onChange={(e) => setReceipt(e.target.value)} />
          </Field>
        </div>
        <PartyFields
          value={party}
          onChange={setParty}
          required={mode === 'later'}
          error={errorOf('counterpartyName')}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('fields.currency')} error={errorOf('currency')}>
            <Input
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </Field>
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label={t('fields.issuedOn')} required error={errorOf('issuedOn')}>
            <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
        </div>
        {mode === 'account' ? (
          <Field label={t('fields.account')} required error={errorOf('payment.accountId')}>
            <AccountSelect
              label={t('fields.account')}
              value={accountId}
              onChange={setAccountId}
              currency={currency}
            />
          </Field>
        ) : (
          <Field label={t('fields.dueOn')} hint={t('dueHint')} error={errorOf('payment.dueOn')}>
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
