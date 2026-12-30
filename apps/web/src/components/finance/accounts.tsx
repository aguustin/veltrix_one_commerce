'use client';

import {
  FinanceAccountKind,
  FinanceMovementKind,
  type FinanceAccountDto,
  type FinanceMovementDto,
  type FinanceMovementPage,
  type ManualFinanceMovementKind,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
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
  Switch,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Landmark, Pencil, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency, useRateLookup } from '../purchasing/common';
import {
  AccountSelect,
  MovementKindBadge,
  ReasonDialog,
  SignedAmount,
  today,
  useAccounts,
  useCategories,
  useFinanceRefresh,
} from './common';

/** Cuentas bancarias, billeteras y otras cuentas de fondos con sus movimientos. */
export function AccountsPage() {
  const t = useTranslations('finance.accounts');
  const format = useFormat();
  const { can } = useSession();
  const accounts = useAccounts();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<FinanceAccountDto | 'new' | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [moving, setMoving] = useState(false);
  const items = useMemo(() => accounts.data ?? [], [accounts.data]);
  useEffect(() => {
    if (!selected && items[0]) setSelected(items[0].id);
  }, [items, selected]);
  const account = items.find((a) => a.id === selected) ?? null;
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <div className="flex gap-2">
            {can('finance.pay') && items.length > 1 ? (
              <Button icon={ArrowLeftRight} onClick={() => setTransferring(true)}>
                {t('transfer')}
              </Button>
            ) : null}
            {can('finance.manage') && items.length ? (
              <Button onClick={() => setMoving(true)}>{t('movement')}</Button>
            ) : null}
            {can('finance.accounts.manage') ? (
              <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                {t('new')}
              </Button>
            ) : null}
          </div>
        }
      />
      {accounts.error ? (
        <LoadError error={accounts.error} retry={accounts.refetch} />
      ) : accounts.isPending ? (
        <Skeleton className="h-28" />
      ) : !items.length ? (
        <EmptyState icon={Landmark} title={t('empty')} description={t('emptyBody')} />
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelected(a.id)}
                className="text-left"
                aria-pressed={a.id === selected}
              >
                <Card className={a.id === selected ? 'border-accent' : ''}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{a.name}</p>
                      <p className="text-ink-3 truncate text-xs">
                        {[t(`kinds.${a.kind}`), a.bankName, a.identifier]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    {!a.isActive ? <Badge tone="neutral">{t('inactive')}</Badge> : null}
                  </div>
                  <p
                    className={`mt-2 text-xl font-semibold tabular-nums ${Number(a.balance) < 0 ? 'text-danger' : ''}`}
                  >
                    {format.money(a.balance, a.currency)}
                  </p>
                  <p className="text-ink-3 text-xs">
                    {t('reconciledLine', {
                      amount: format.money(a.reconciledBalance, a.currency),
                      count: a.unreconciled,
                    })}
                  </p>
                </Card>
              </button>
            ))}
          </div>
          {account ? (
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{t('movementsOf', { name: account.name })}</h2>
              {can('finance.accounts.manage') ? (
                <Button variant="tertiary" icon={Pencil} onClick={() => setEditing(account)}>
                  {t('edit')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {account ? <MovementsTable accountId={account.id} /> : null}
        </>
      )}
      {editing ? (
        <AccountDialog
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={(id) => {
            setEditing(null);
            setSelected(id);
          }}
        />
      ) : null}
      {transferring ? (
        <TransferDialog fromId={selected} onClose={() => setTransferring(false)} />
      ) : null}
      {moving ? (
        <MovementDialog
          preset={{ accountId: selected ?? undefined }}
          onClose={() => setMoving(false)}
        />
      ) : null}
    </>
  );
}

/** Movimientos de una cuenta (o de un tipo) con filtros; abre el detalle de cada uno. */
export function MovementsTable({
  accountId,
  kind,
}: {
  accountId?: string;
  kind?: FinanceMovementKind;
}) {
  const t = useTranslations('finance.movements');
  const format = useFormat();
  const [kindFilter, setKindFilter] = useState('');
  const [reconciled, setReconciled] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const effectiveKind = kind ?? kindFilter;
  const list = useInfiniteQuery({
    queryKey: ['finance', 'movements', { accountId, kind: effectiveKind, reconciled, from, to }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (accountId) p.set('accountId', accountId);
      if (effectiveKind) p.set('kind', effectiveKind);
      if (reconciled) p.set('reconciled', reconciled);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<FinanceMovementPage>(`finance/movements?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<FinanceMovementDto>[]>(
    () => [
      {
        id: 'date',
        header: t('fields.date'),
        meta: { label: t('fields.date') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col">
            <span>{format.day(m.occurredOn)}</span>
            <span className="text-ink-3 text-xs tabular-nums">{m.number}</span>
          </span>
        ),
      },
      {
        id: 'description',
        header: t('fields.description'),
        meta: { label: t('fields.description') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col">
            <span>{m.description}</span>
            <span className="text-ink-3 text-xs">
              {[
                accountId ? null : m.account.name,
                m.category?.name,
                m.counterparty?.name,
                m.reference,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'kind',
        header: t('fields.kind'),
        meta: { label: t('fields.kind') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col items-start gap-1">
            <MovementKindBadge kind={m.kind} />
            {m.reversedBy ? (
              <span className="text-ink-3 text-xs">
                {t('reversedBy', { number: m.reversedBy.number })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: m } }) => <SignedAmount value={m.amount} currency={m.currency} />,
      },
      {
        id: 'reconciled',
        header: t('fields.reconciled'),
        meta: { label: t('fields.reconciled') },
        cell: ({ row: { original: m } }) =>
          m.reconciled ? (
            <Badge tone="ok">{m.statement ? m.statement.number : t('reconciled')}</Badge>
          ) : (
            <Badge tone="neutral">{t('pending')}</Badge>
          ),
      },
    ],
    [t, format, accountId],
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        {kind ? null : (
          <Select
            className="w-52"
            aria-label={t('fields.kind')}
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
          >
            <option value="">{t('allKinds')}</option>
            {FinanceMovementKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </Select>
        )}
        <Select
          className="w-44"
          aria-label={t('fields.reconciled')}
          value={reconciled}
          onChange={(e) => setReconciled(e.target.value)}
        >
          <option value="">{t('allReconciled')}</option>
          <option value="false">{t('pending')}</option>
          <option value="true">{t('reconciled')}</option>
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
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState icon={Landmark} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {openId ? <MovementDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function AccountDialog({
  account,
  onClose,
  onDone,
}: {
  account: FinanceAccountDto | null;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('finance.accounts');
  const tc = useTranslations();
  const base = useBaseCurrency();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(account?.name ?? '');
  const [kind, setKind] = useState<FinanceAccountKind>(account?.kind ?? 'bank');
  const [bankName, setBankName] = useState(account?.bankName ?? '');
  const [identifier, setIdentifier] = useState(account?.identifier ?? '');
  const [currency, setCurrency] = useState(account?.currency ?? base ?? 'ARS');
  const [opening, setOpening] = useState('');
  const [openingOn, setOpeningOn] = useState(today());
  const [isActive, setIsActive] = useState(account?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      account
        ? api<FinanceAccountDto>(`finance/accounts/${account.id}`, {
            method: 'PATCH',
            body: {
              name: name.trim(),
              bankName: bankName.trim() || null,
              identifier: identifier.trim() || null,
              branchId: account.branch?.id ?? null,
              isActive,
              version: account.version,
            },
          })
        : api<FinanceAccountDto>('finance/accounts', {
            method: 'POST',
            body: {
              name: name.trim(),
              kind,
              bankName: bankName.trim() || null,
              identifier: identifier.trim() || null,
              currency,
              branchId: null,
              openingBalance: opening.trim() ? signedField(opening) : '0',
              openingOn,
            },
          }),
    onSuccess: (a) => {
      refresh();
      toast({ title: tc('common.saved') });
      onDone(a.id);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={account ? t('editTitle', { name: account.name }) : t('new')}
      description={account ? undefined : t('newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('fields.name')} required error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        {account ? null : (
          <Segmented
            label={t('fields.kind')}
            value={kind}
            onChange={setKind}
            options={FinanceAccountKind.options.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
          />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.bankName')} error={errorOf('bankName')}>
            <Input value={bankName} maxLength={120} onChange={(e) => setBankName(e.target.value)} />
          </Field>
          <Field
            label={t('fields.identifier')}
            hint={t('identifierHint')}
            error={errorOf('identifier')}
          >
            <Input
              value={identifier}
              maxLength={60}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </Field>
        </div>
        {account ? (
          <Field label={t('fields.active')} hint={t('activeHint')} error={errorOf('isActive')}>
            <Switch
              checked={isActive}
              onCheckedChange={setIsActive}
              aria-label={t('fields.active')}
            />
          </Field>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('fields.currency')} error={errorOf('currency')}>
              <Input
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </Field>
            <Field
              label={t('fields.opening')}
              hint={t('openingHint')}
              error={errorOf('openingBalance')}
            >
              <Input
                value={opening}
                inputMode="decimal"
                onChange={(e) => setOpening(e.target.value)}
              />
            </Field>
            <Field label={t('fields.openingOn')} error={errorOf('openingOn')}>
              <Input type="date" value={openingOn} onChange={(e) => setOpeningOn(e.target.value)} />
            </Field>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Importe que llegaría a la cuenta destino según las cotizaciones de Finanzas (P07): sólo se
 * propone; manda el que se ingresa. Las cotizaciones están en moneda base por unidad.
 */
function useSuggestedToAmount(
  from: string | null,
  to: string | null,
  on: string,
  amount: string | null | undefined,
) {
  const base = useBaseCurrency();
  const fromRate = useRateLookup(from, on);
  const toRate = useRateLookup(to, on);
  if (!from || !to || !base || !amount) return null;
  const rateOf = (c: string, q: typeof fromRate) =>
    c === base
      ? { rate: 1, date: null }
      : q.data?.rate
        ? { rate: Number(q.data.rate), date: q.data.rateDate }
        : null;
  const a = rateOf(from, fromRate);
  const b = rateOf(to, toRate);
  if (!a || !b) return null;
  const rateDate = [a.date, b.date].filter((d): d is string => !!d).sort()[0];
  if (!rateDate) return null;
  return { amount: ((Number(amount) * a.rate) / b.rate).toFixed(2), rateDate };
}

function TransferDialog({ fromId, onClose }: { fromId: string | null; onClose: () => void }) {
  const t = useTranslations('finance.accounts');
  const tc = useTranslations();
  const format = useFormat();
  const locale = useLocale();
  const accounts = useAccounts();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [from, setFrom] = useState(fromId ?? '');
  const [to, setTo] = useState('');
  const [value, setValue] = useState('');
  const [toValue, setToValue] = useState('');
  const [occurredOn, setOccurredOn] = useState(today());
  const [reference, setReference] = useState('');
  const active = (accounts.data ?? []).filter((a) => a.isActive);
  const fromAccount = active.find((a) => a.id === from);
  const toAccount = active.find((a) => a.id === to);
  const exchange = !!fromAccount && !!toAccount && fromAccount.currency !== toAccount.currency;
  const suggested = useSuggestedToAmount(
    exchange ? fromAccount!.currency : null,
    exchange ? toAccount!.currency : null,
    occurredOn,
    decimalField(value, 2),
  );
  const save = useMutation({
    mutationFn: () =>
      api('finance/transfers', {
        method: 'POST',
        body: {
          fromAccountId: from,
          toAccountId: to,
          amount: decimalField(value, 2) ?? value,
          toAmount: exchange ? (decimalField(toValue, 2) ?? toValue) : null,
          occurredOn,
          description: null,
          reference: reference.trim() || null,
        },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('transferred') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('transferTitle')}
      description={t('transferHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!from || !to || !value.trim() || (exchange && !toValue.trim())}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('transfer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.from')} required error={errorOf('fromAccountId')}>
            <AccountSelect label={t('fields.from')} value={from} onChange={setFrom} />
          </Field>
          <Field label={t('fields.to')} required error={errorOf('toAccountId')}>
            <AccountSelect label={t('fields.to')} value={to} onChange={setTo} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={
              fromAccount
                ? t('fields.amountIn', { currency: fromAccount.currency })
                : t('fields.amount')
            }
            required
            error={errorOf('amount')}
          >
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
          {exchange ? (
            <Field
              label={t('fields.amountIn', { currency: toAccount!.currency })}
              hint={
                <>
                  {t('exchangeHint')}
                  {suggested &&
                  Number(decimalField(toValue, 2) ?? NaN) !== Number(suggested.amount) ? (
                    <span className="block">
                      {t('suggested', {
                        date: format.day(suggested.rateDate),
                        amount: format.money(suggested.amount, toAccount!.currency),
                      })}{' '}
                      <button
                        type="button"
                        className="text-accent-ink font-medium underline"
                        onClick={() => setToValue(editableDecimal(suggested.amount, locale))}
                      >
                        {t('useSuggested')}
                      </button>
                    </span>
                  ) : null}
                </>
              }
              required
              error={errorOf('toAmount')}
            >
              <Input
                value={toValue}
                inputMode="decimal"
                onChange={(e) => setToValue(e.target.value)}
              />
            </Field>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.date')} required error={errorOf('occurredOn')}>
            <Input type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
          </Field>
          <Field label={t('fields.reference')}>
            <Input
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

export interface MovementPreset {
  accountId?: string;
  kind?: ManualFinanceMovementKind;
  amount?: string;
  occurredOn?: string;
  description?: string;
  reference?: string | null;
  statementLineId?: string;
}

const MANUAL: ManualFinanceMovementKind[] = ['income', 'bank_fee', 'adjustment'];

/** Ingreso extraordinario, comisión o gasto bancario, o ajuste de una cuenta. */
export function MovementDialog({
  preset,
  onClose,
  onDone,
}: {
  preset: MovementPreset;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useTranslations('finance.movements');
  const tc = useTranslations();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const fromLine = !!preset.statementLineId;
  const [kind, setKind] = useState<ManualFinanceMovementKind>(preset.kind ?? 'income');
  const [accountId, setAccountId] = useState(preset.accountId ?? '');
  const [value, setValue] = useState(preset.amount ? String(Math.abs(Number(preset.amount))) : '');
  const [negative, setNegative] = useState(Number(preset.amount ?? 0) < 0);
  const [occurredOn, setOccurredOn] = useState(preset.occurredOn ?? today());
  const [description, setDescription] = useState(preset.description ?? '');
  const [reference, setReference] = useState(preset.reference ?? '');
  const [categoryId, setCategoryId] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const categories = useCategories('income', kind === 'income');
  const kinds = fromLine
    ? MANUAL.filter((k) => (negative ? k !== 'income' : k !== 'bank_fee'))
    : MANUAL;
  const save = useMutation({
    mutationFn: () => {
      const abs = decimalField(value, 2) ?? value;
      return api('finance/movements', {
        method: 'POST',
        body: {
          accountId,
          kind,
          amount: kind === 'adjustment' && negative ? `-${abs}` : abs,
          occurredOn,
          description: description.trim(),
          reference: reference.trim() || null,
          categoryId: kind === 'income' ? categoryId || null : null,
          supplierId: null,
          counterpartyName: counterparty.trim() || null,
          statementLineId: preset.statementLineId ?? null,
        },
      });
    },
    onSuccess: () => {
      refresh();
      toast({ title: t('saved') });
      onDone?.();
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={fromLine ? t('fromLineTitle') : t('newTitle')}
      description={t(`kindHints.${kind}`)}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!accountId || !value.trim() || !description.trim()}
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
          label={t('fields.kind')}
          value={kinds.includes(kind) ? kind : kinds[0]!}
          onChange={setKind}
          options={kinds.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
        />
        <Field label={t('fields.account')} required error={errorOf('accountId')}>
          {fromLine ? (
            <Input value={t('fromStatement')} disabled />
          ) : (
            <AccountSelect label={t('fields.account')} value={accountId} onChange={setAccountId} />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input
              value={value}
              inputMode="decimal"
              disabled={fromLine}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field label={t('fields.date')} required error={errorOf('occurredOn')}>
            <Input type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
          </Field>
        </div>
        {kind === 'adjustment' && !fromLine ? (
          <Segmented
            label={t('fields.direction')}
            value={negative ? 'out' : 'in'}
            onChange={(v) => setNegative(v === 'out')}
            options={[
              { value: 'in', label: t('in') },
              { value: 'out', label: t('out') },
            ]}
          />
        ) : null}
        <Field label={t('fields.description')} required error={errorOf('description')}>
          <Input
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {kind === 'income' ? (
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
          ) : null}
          <Field label={t('fields.reference')}>
            <Input
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field label={t('fields.counterparty')}>
            <Input
              value={counterparty}
              maxLength={120}
              onChange={(e) => setCounterparty(e.target.value)}
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

export function MovementDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('finance.movements');
  const tf = useTranslations('finance');
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { showError } = useErrors();
  const [reversing, setReversing] = useState(false);
  const movement = useQuery({
    queryKey: ['finance', 'movement', id],
    queryFn: () => api<FinanceMovementDto>(`finance/movements/${id}`),
  });
  const m = movement.data;
  const reverse = useMutation({
    mutationFn: (reason: string) =>
      api(`finance/movements/${id}/reverse`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      refresh();
      toast({ title: t('reversed') });
      setReversing(false);
    },
    onError: showError,
  });
  const reconcile = useMutation({
    mutationFn: (reconciled: boolean) =>
      api(`finance/movements/${id}/reconcile`, { method: 'POST', body: { reconciled } }),
    onSuccess: () => {
      refresh();
      toast({ title: tf('saved') });
    },
    onError: showError,
  });
  return (
    <Drawer
      open
      width={560}
      onOpenChange={(v) => !v && onClose()}
      title={m ? `${m.number} · ${m.account.name}` : t('title')}
      footer={
        m && (m.can.reverse || m.can.reconcile) ? (
          <div className="flex justify-end gap-2">
            {m.can.reconcile ? (
              <Button loading={reconcile.isPending} onClick={() => reconcile.mutate(!m.reconciled)}>
                {t(m.reconciled ? 'unreconcile' : 'reconcile')}
              </Button>
            ) : null}
            {m.can.reverse ? (
              <Button variant="danger" onClick={() => setReversing(true)}>
                {t('reverse')}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {movement.error ? (
        <LoadError error={movement.error} retry={movement.refetch} />
      ) : !m ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <MovementKindBadge kind={m.kind} />
            <Badge tone={m.reconciled ? 'ok' : 'neutral'}>
              {m.reconciled ? t('reconciled') : t('pending')}
            </Badge>
          </div>
          <p className="text-2xl font-semibold">
            <SignedAmount value={m.amount} currency={m.currency} />
          </p>
          <p>{m.description}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt className="text-ink-3">{t('fields.date')}</dt>
            <dd className="text-right">{format.day(m.occurredOn)}</dd>
            {m.category ? (
              <>
                <dt className="text-ink-3">{t('fields.category')}</dt>
                <dd className="text-right">{m.category.name}</dd>
              </>
            ) : null}
            {m.counterparty ? (
              <>
                <dt className="text-ink-3">{t('fields.counterparty')}</dt>
                <dd className="text-right">{m.counterparty.name}</dd>
              </>
            ) : null}
            {m.reference ? (
              <>
                <dt className="text-ink-3">{t('fields.reference')}</dt>
                <dd className="text-right">{m.reference}</dd>
              </>
            ) : null}
            {m.source ? (
              <>
                <dt className="text-ink-3">{t('fields.source')}</dt>
                <dd className="text-right">
                  {t(`sources.${sourceKey(m.source.type)}`)}
                  {m.source.number ? ` · ${m.source.number}` : ''}
                </dd>
              </>
            ) : null}
            {m.pair ? (
              <>
                <dt className="text-ink-3">{t('fields.pair')}</dt>
                <dd className="text-right">
                  {m.pair.account.name} · {m.pair.number}
                </dd>
              </>
            ) : null}
            {m.reversalOf ? (
              <>
                <dt className="text-ink-3">{t('fields.reversalOf')}</dt>
                <dd className="text-right">{m.reversalOf.number}</dd>
              </>
            ) : null}
            {m.reversedBy ? (
              <>
                <dt className="text-ink-3">{t('fields.reversedBy')}</dt>
                <dd className="text-right">{m.reversedBy.number}</dd>
              </>
            ) : null}
            {m.statement ? (
              <>
                <dt className="text-ink-3">{t('fields.statement')}</dt>
                <dd className="text-right">{m.statement.number}</dd>
              </>
            ) : null}
            <dt className="text-ink-3">{t('fields.createdBy')}</dt>
            <dd className="text-right">
              {m.createdBy?.name ?? '—'} · {format.dateTime(m.createdAt)}
            </dd>
          </dl>
          {!m.can.reverse && !m.reversedBy && m.kind !== 'reversal' && m.source ? (
            <p className="text-ink-3 text-xs">{t('reverseFromSource')}</p>
          ) : null}
        </div>
      )}
      {reversing && m ? (
        <ReasonDialog
          title={t('reverseTitle', { number: m.number })}
          description={t(m.pair ? 'reverseTransferHint' : 'reverseHint')}
          action={t('reverse')}
          min={5}
          loading={reverse.isPending}
          onConfirm={(r) => reverse.mutate(r)}
          onClose={() => setReversing(false)}
        />
      ) : null}
    </Drawer>
  );
}

/** Importe que admite signo (saldo inicial en descubierto). */
const signedField = (raw: string) => {
  const s = raw.trim();
  const neg = s.startsWith('-');
  const v = decimalField(neg ? s.slice(1) : s, 2) ?? s;
  return neg ? `-${v}` : v;
};

const SOURCES = [
  'finance_expense',
  'finance_payment',
  'payment_settlement_credit',
  'cash_movement',
  'finance_statement_line',
];
const sourceKey = (type: string) => (SOURCES.includes(type) ? type : 'other');
