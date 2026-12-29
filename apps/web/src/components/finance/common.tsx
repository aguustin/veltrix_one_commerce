'use client';

import type {
  ExpenseCategoryDto,
  FinanceAccountList,
  FinanceAccountOptions,
  FinanceCategoryKind,
  FinanceMovementKind,
  ObligationDirection,
  ObligationDto,
  ObligationPage,
  ObligationStatus,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  Skeleton,
  Switch,
  toast,
  type Tone,
} from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { SupplierPicker } from '../purchasing/common';

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Invalida Finanzas y lo que suele cambiar con ella (Caja, Pagos). */
export function useFinanceRefresh() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['finance', 'cash', 'payments'])
      void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

export const useAccounts = (enabled = true) =>
  useQuery({
    queryKey: ['finance', 'accounts'],
    queryFn: () => api<FinanceAccountList>('finance/accounts'),
    select: (d) => d.items,
    enabled,
  });

export const useAccountOptions = (enabled = true) =>
  useQuery({
    queryKey: ['finance', 'accounts', 'options'],
    queryFn: () => api<FinanceAccountOptions>('finance/accounts/options'),
    select: (d) => d.items,
    enabled,
  });

export const useCategories = (kind: FinanceCategoryKind, enabled = true) =>
  useQuery({
    queryKey: ['finance', 'categories', kind],
    queryFn: () => api<{ items: ExpenseCategoryDto[] }>(`finance/expense-categories?kind=${kind}`),
    select: (d) => d.items,
    enabled,
  });

/** Cuenta activa; con `currency`, sólo las de esa moneda. */
export function AccountSelect({
  value,
  onChange,
  currency,
  emptyLabel,
  label,
}: {
  value: string;
  onChange: (id: string) => void;
  currency?: string;
  emptyLabel?: string;
  label: string;
}) {
  const t = useTranslations('finance.accounts');
  const accounts = useAccountOptions();
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel ?? t('pick')}</option>
      {(accounts.data ?? [])
        .filter((a) => !currency || a.currency === currency)
        .map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} · {a.currency}
          </option>
        ))}
    </Select>
  );
}

export interface Party {
  supplier: { id: string; name: string } | null;
  name: string;
}
export const emptyParty: Party = { supplier: null, name: '' };
export const partyBody = (p: Party) => ({
  supplierId: p.supplier?.id ?? null,
  counterpartyName: p.supplier ? null : p.name.trim() || null,
});
export const partyReady = (p: Party) => !!p.supplier || !!p.name.trim();

/** Contraparte: un proveedor registrado o un nombre libre (alquiler, impuestos, servicios). */
export function PartyFields({
  value,
  onChange,
  required,
  error,
  supplierOnly,
}: {
  value: Party;
  onChange: (p: Party) => void;
  required?: boolean;
  error?: string;
  supplierOnly?: boolean;
}) {
  const t = useTranslations('finance');
  const { can } = useSession();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {can('purchasing.view') ? (
        <Field label={t('fields.supplier')} required={required && supplierOnly}>
          <SupplierPicker
            value={value.supplier?.id ?? null}
            selectedLabel={value.supplier?.name}
            onChange={(s) =>
              onChange({ ...value, supplier: s ? { id: s.id, name: s.name } : null })
            }
          />
        </Field>
      ) : null}
      {supplierOnly ? null : (
        <Field
          label={t('fields.counterpartyName')}
          hint={t('counterpartyHint')}
          required={required && !value.supplier}
          error={error}
        >
          <Input
            value={value.supplier ? '' : value.name}
            disabled={!!value.supplier}
            maxLength={120}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </Field>
      )}
    </div>
  );
}

const OBLIGATION_TONE: Record<ObligationStatus, Tone> = {
  open: 'warn',
  partially_paid: 'accent',
  paid: 'ok',
  cancelled: 'neutral',
};
export function ObligationBadge({ status }: { status: ObligationStatus }) {
  const t = useTranslations('finance');
  return <Badge tone={OBLIGATION_TONE[status]}>{t(`status.${status}`)}</Badge>;
}

const MOVEMENT_TONE: Partial<Record<FinanceMovementKind, Tone>> = {
  income: 'ok',
  collection: 'ok',
  settlement_credit: 'ok',
  cash_deposit: 'ok',
  expense: 'warn',
  obligation_payment: 'warn',
  bank_fee: 'warn',
  reversal: 'neutral',
  opening: 'accent',
};
export function MovementKindBadge({ kind }: { kind: FinanceMovementKind }) {
  const t = useTranslations('finance.movements.kinds');
  return <Badge tone={MOVEMENT_TONE[kind] ?? 'neutral'}>{t(kind)}</Badge>;
}

/** Monto con signo y color: verde si entra, rojo si sale. */
export function SignedAmount({ value, currency }: { value: string; currency: string }) {
  const format = useFormat();
  const n = Number(value);
  return (
    <span className={`tabular-nums ${n < 0 ? 'text-danger' : n > 0 ? 'text-ok' : ''}`}>
      {format.money(value, currency)}
    </span>
  );
}

/** Imputaciones editables: obligación → importe (texto como lo escribe la persona). */
export type Allocations = Record<string, string>;
export const allocationBody = (a: Allocations) =>
  Object.entries(a)
    .map(([obligationId, v]) => ({ obligationId, amount: decimalField(v, 2) ?? v }))
    .filter((x) => x.amount && Number(x.amount) > 0);
export const allocationTotal = (a: Allocations) =>
  Object.values(a).reduce((acc, v) => acc + Number(decimalField(v, 2) ?? 0), 0);

/** Obligaciones con saldo de la contraparte, para imputar un pago, un anticipo o compensar. */
export function AllocationPicker({
  direction,
  currency,
  party,
  value,
  onChange,
  limit,
  exclude,
}: {
  direction: ObligationDirection;
  currency: string;
  party: Party;
  value: Allocations;
  onChange: (v: Allocations) => void;
  /** Lo que queda por imputar (para proponer importes). */
  limit?: number;
  exclude?: string[];
}) {
  const t = useTranslations('finance');
  const format = useFormat();
  const ready = partyReady(party) && /^[A-Z]{3}$/.test(currency);
  const list = useQuery({
    queryKey: [
      'finance',
      'obligations',
      'open',
      direction,
      currency,
      party.supplier?.id,
      party.name,
    ],
    queryFn: () => {
      const p = new URLSearchParams({ direction, currency, outstanding: 'true', limit: '100' });
      if (party.supplier) p.set('supplierId', party.supplier.id);
      else p.set('q', party.name.trim());
      return api<ObligationPage>(`finance/obligations?${p}`);
    },
    enabled: ready,
    select: (d) =>
      d.items.filter(
        (o) =>
          !exclude?.includes(o.id) &&
          (party.supplier
            ? o.counterparty.id === party.supplier.id
            : o.counterparty.type === 'other' &&
              o.counterparty.name.trim().toLowerCase() === party.name.trim().toLowerCase()),
      ),
  });
  if (!ready) return <p className="text-ink-3 text-sm">{t('payments.pickParty')}</p>;
  if (list.error) return <LoadError error={list.error} retry={list.refetch} />;
  if (list.isPending) return <Skeleton className="h-16" />;
  const items: ObligationDto[] = list.data ?? [];
  if (!items.length) return <p className="text-ink-3 text-sm">{t('payments.noOpen')}</p>;
  const toggle = (o: ObligationDto, on: boolean) => {
    const next = { ...value };
    if (!on) delete next[o.id];
    else {
      const left = limit === undefined ? Infinity : Math.max(limit - allocationTotal(value), 0);
      next[o.id] = String(
        Math.min(Number(o.outstanding), left === Infinity ? Number(o.outstanding) : left),
      );
    }
    onChange(next);
  };
  return (
    <ul className="border-line divide-line max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
      {items.map((o) => {
        const on = o.id in value;
        return (
          <li key={o.id} className="flex items-center gap-3 px-3 py-2">
            <Checkbox
              aria-label={o.number}
              checked={on}
              onCheckedChange={(v) => toggle(o, v === true)}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium tabular-nums">
                {o.number} · {o.description}
              </span>
              <span className={`text-xs ${o.overdue ? 'text-danger' : 'text-ink-3'}`}>
                {t('payments.outstandingLine', {
                  amount: format.money(o.outstanding, o.currency),
                  due: o.dueOn ? format.day(o.dueOn) : '—',
                })}
              </span>
            </span>
            {on ? (
              <Input
                className="w-32"
                aria-label={t('fields.amount')}
                inputMode="decimal"
                value={value[o.id]}
                onChange={(e) => onChange({ ...value, [o.id]: e.target.value })}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Categorías de gasto o de ingreso (activar y desactivar, agregar). */
export function CategoriesDialog({
  kind,
  onClose,
}: {
  kind: FinanceCategoryKind;
  onClose: () => void;
}) {
  const t = useTranslations('finance.categories');
  const tc = useTranslations();
  const categories = useCategories(kind);
  const queryClient = useQueryClient();
  const { errorOf, fromApi, clear } = useFormErrors();
  const [name, setName] = useState('');
  const done = () => void queryClient.invalidateQueries({ queryKey: ['finance', 'categories'] });
  const create = useMutation({
    mutationFn: () =>
      api('finance/expense-categories', { method: 'POST', body: { name: name.trim(), kind } }),
    onSuccess: () => {
      done();
      setName('');
      clear();
    },
    onError: fromApi,
  });
  const toggle = useMutation({
    mutationFn: (c: ExpenseCategoryDto) =>
      api(`finance/expense-categories/${c.id}`, {
        method: 'PATCH',
        body: { isActive: !c.isActive, version: c.version },
      }),
    onSuccess: () => {
      done();
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(`title.${kind}`)}
      description={t('hint')}
      footer={<Button onClick={onClose}>{tc('ui.close')}</Button>}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <Field label={t('new')} error={errorOf('name')} className="flex-1">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            {t('add')}
          </Button>
        </div>
        {categories.error ? (
          <LoadError error={categories.error} retry={categories.refetch} />
        ) : null}
        <ul className="flex flex-col gap-1 text-sm">
          {(categories.data ?? []).map((c) => (
            <li key={c.id} className="border-line flex items-center justify-between border-b py-1">
              <span className={c.isActive ? '' : 'text-ink-3'}>{c.name}</span>
              <Switch
                aria-label={tc('common.active')}
                checked={c.isActive}
                onCheckedChange={() => toggle.mutate(c)}
              />
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

/** Motivo obligatorio para anular o revertir. */
export function ReasonDialog({
  title,
  description,
  action,
  min = 1,
  loading,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: string;
  action: string;
  min?: number;
  loading: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('finance');
  const tc = useTranslations();
  const [reason, setReason] = useState('');
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.close')}</Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < min}
            loading={loading}
            onClick={() => onConfirm(reason.trim())}
          >
            {action}
          </Button>
        </>
      }
    >
      <Field
        label={t('fields.reason')}
        required
        hint={min > 1 ? t('reasonMin', { min }) : undefined}
      >
        <Input
          value={reason}
          maxLength={300}
          autoFocus
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}
