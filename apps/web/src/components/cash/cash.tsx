'use client';

import type {
  CashRegisterDto,
  CashShiftDto,
  CashShiftPage,
  CashShiftRow,
  OpeningSuggestion,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency, useRegisters, useSalesRefresh } from '../sales/common';
import { amounts, CurrencyAmounts, type AmountRow } from './amounts';
import { DifferenceBadge, ShiftDrawer } from './shift';

/** Cajas de la sucursal y turnos (02 §7). */
export function CashPage() {
  const t = useTranslations('cash');
  const { can } = useSession();
  const { active } = useActiveBranch();
  const format = useFormat();
  const registers = useRegisters();
  const [opening, setOpening] = useState<CashRegisterDto | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CashRegisterDto | 'new' | null>(null);
  const [status, setStatus] = useState('');
  const [difference, setDifference] = useState('');
  const shifts = useInfiniteQuery({
    queryKey: ['cash', 'shifts', { status, difference }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (difference) p.set('differenceStatus', difference);
      if (pageParam) p.set('cursor', pageParam);
      return api<CashShiftPage>(`cash/shifts?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => shifts.data?.pages.flatMap((p) => p.items) ?? [], [shifts.data]);
  const columns = useMemo<ColumnDef<CashShiftRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.shift'),
        meta: { label: t('fields.shift') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{s.number}</span>
            <span className="text-ink-3 text-xs">
              {s.register.name} · {s.branch.name}
            </span>
          </span>
        ),
      },
      {
        id: 'opened',
        header: t('fields.openedAt'),
        meta: { label: t('fields.openedAt') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span>{format.dateTime(s.openedAt)}</span>
            <span className="text-ink-3 text-xs">{s.openedBy?.name ?? ''}</span>
          </span>
        ),
      },
      {
        id: 'closed',
        header: t('fields.closedAt'),
        meta: { label: t('fields.closedAt') },
        cell: ({ row: { original: s } }) =>
          s.closedAt ? (
            <span className="flex flex-col">
              <span>{format.dateTime(s.closedAt)}</span>
              <span className="text-ink-3 text-xs">{s.closedBy?.name ?? ''}</span>
            </span>
          ) : (
            <Badge tone="ok">{t('status.open')}</Badge>
          ),
      },
      {
        id: 'expected',
        header: t('fields.expected'),
        meta: { label: t('fields.expected'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col items-end tabular-nums">
            {s.balances.map((b) => (
              <span key={b.currency}>{format.money(b.expected, b.currency)}</span>
            ))}
          </span>
        ),
      },
      {
        id: 'difference',
        header: t('fields.difference'),
        meta: { label: t('fields.difference'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col items-end gap-1 tabular-nums">
            {s.balances
              .filter((b) => b.difference !== null)
              .map((b) => (
                <span key={b.currency} className={Number(b.difference) ? 'text-danger' : 'text-ok'}>
                  {format.money(b.difference!, b.currency)}
                </span>
              ))}
            <DifferenceBadge status={s.differenceStatus} />
          </span>
        ),
      },
    ],
    [t, format],
  );
  const mine = (registers.data ?? []).filter((r) => !active || r.branch.id === active.id);
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('cash.treasury.manage') ? (
            <Button icon={Plus} onClick={() => setEditing('new')}>
              {t('registers.new')}
            </Button>
          ) : null
        }
      />
      {registers.error ? <LoadError error={registers.error} retry={registers.refetch} /> : null}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {registers.isPending ? <Skeleton className="h-28" /> : null}
        {mine.map((r) => (
          <Card
            key={r.id}
            title={
              <span className="flex items-center gap-2">
                {r.name}
                <span className="text-ink-3 text-xs font-normal">
                  {r.code} · {r.branch.name}
                </span>
              </span>
            }
            description={t(`registerKinds.${r.kind}`)}
            action={
              can('cash.treasury.manage') ? (
                <Button variant="tertiary" onClick={() => setEditing(r)}>
                  {t('registers.edit')}
                </Button>
              ) : undefined
            }
          >
            {!r.isActive ? (
              <Badge tone="neutral">{t('registers.inactive')}</Badge>
            ) : r.openShift ? (
              <div className="flex flex-col gap-2 text-sm">
                <span>
                  <Badge tone="ok">{t('status.open')}</Badge>{' '}
                  {t('openSince', {
                    number: r.openShift.number,
                    name: r.openShift.openedBy?.name ?? '',
                    date: format.dateTime(r.openShift.openedAt),
                  })}
                </span>
                <div>
                  <Button variant="primary" onClick={() => setShiftId(r.openShift!.id)}>
                    {t('viewShift')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 text-sm">
                <span className="text-ink-2">{t('closedBody')}</span>
                {can('cash.operate') ? (
                  <div>
                    <Button variant="primary" onClick={() => setOpening(r)}>
                      {t('open')}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </Card>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t('shifts')}</h2>
        <Select
          className="ml-auto w-40"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          <option value="open">{t('status.open')}</option>
          <option value="closed">{t('status.closed')}</option>
        </Select>
        <Select
          className="w-52"
          aria-label={t('fields.differenceStatus')}
          value={difference}
          onChange={(e) => setDifference(e.target.value)}
        >
          <option value="">{t('allDifferences')}</option>
          <option value="pending">{t('differenceStatus.pending')}</option>
          <option value="approved">{t('differenceStatus.approved')}</option>
          <option value="rejected">{t('differenceStatus.rejected')}</option>
        </Select>
      </div>
      {shifts.error ? (
        <LoadError error={shifts.error} retry={shifts.refetch} />
      ) : (
        <DataTable
          caption={t('shifts')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={shifts.isPending}
          onRowClick={(r) => setShiftId(r.id)}
          hasMore={shifts.hasNextPage}
          loadingMore={shifts.isFetchingNextPage}
          onLoadMore={() => void shifts.fetchNextPage()}
          empty={<EmptyState icon={Wallet} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {opening ? (
        <OpenShiftDialog
          register={opening}
          onClose={() => setOpening(null)}
          onOpened={(s) => {
            setOpening(null);
            setShiftId(s.id);
          }}
        />
      ) : null}
      {shiftId ? <ShiftDrawer id={shiftId} onClose={() => setShiftId(null)} /> : null}
      {editing ? (
        <RegisterDialog
          register={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

/** Abre un turno: sugiere lo que quedó en la caja al cerrar el turno anterior. */
export function OpenShiftDialog({
  register,
  onClose,
  onOpened,
}: {
  register: CashRegisterDto;
  onClose: () => void;
  onOpened: (s: CashShiftDto) => void;
}) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const base = useBaseCurrency();
  const format = useFormat();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [rows, setRows] = useState<AmountRow[]>([{ currency: base, amount: '0' }]);
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState('');
  const suggestion = useQuery({
    queryKey: ['cash', 'opening', register.id],
    queryFn: () => api<OpeningSuggestion>(`cash/registers/${register.id}/opening`),
  });
  const suggested = suggestion.data;
  useEffect(() => {
    if (touched || !suggested?.amounts.length) return;
    const list = suggested.amounts.some((a) => a.currency === base)
      ? suggested.amounts
      : [{ currency: base, amount: '0' }, ...suggested.amounts];
    setRows(list.map((a) => ({ currency: a.currency, amount: a.amount })));
  }, [suggested, base, touched]);
  const differs =
    !!suggested?.lastShift &&
    amounts(rows).some(
      (r) =>
        Number(r.amount) !==
        Number(suggested.amounts.find((a) => a.currency === r.currency)?.amount ?? 0),
    );
  const open = useMutation({
    mutationFn: () =>
      api<CashShiftDto>('cash/shifts', {
        method: 'POST',
        body: { registerId: register.id, opening: amounts(rows), note: note.trim() || null },
      }),
    onSuccess: (s) => {
      refresh();
      toast({ title: t('opened', { number: s.number }) });
      onOpened(s);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('openTitle', { name: register.name })}
      description={t('openHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button variant="primary" loading={open.isPending} onClick={() => open.mutate()}>
            {t('open')}
          </Button>
        </>
      }
    >
      {suggested?.lastShift ? (
        <p className="text-ink-2 mb-3 text-sm">
          {t('openSuggested', {
            number: suggested.lastShift.number,
            amounts: suggested.amounts.map((a) => format.money(a.amount, a.currency)).join(' · '),
          })}
        </p>
      ) : null}
      <CurrencyAmounts
        rows={rows}
        onChange={(r) => {
          setTouched(true);
          setRows(r);
        }}
        errorOf={errorOf}
        path="opening"
        label={() => t('fields.openingCash')}
      />
      {differs ? (
        <div className="mt-3">
          <Banner tone="warn">{t('openDiffers')}</Banner>
        </div>
      ) : null}
      <Field label={t('fields.note')} className="mt-3">
        <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

function RegisterDialog({
  register,
  onClose,
}: {
  register?: CashRegisterDto;
  onClose: () => void;
}) {
  const t = useTranslations('cash.registers');
  const tk = useTranslations('cash.registerKinds');
  const tc = useTranslations();
  const { branches, active } = useActiveBranch();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [branchId, setBranchId] = useState(register?.branch.id ?? active?.id ?? '');
  const [code, setCode] = useState(register?.code ?? '');
  const [name, setName] = useState(register?.name ?? '');
  const [kind, setKind] = useState<CashRegisterDto['kind']>(register?.kind ?? 'pos');
  const [isActive, setIsActive] = useState(register?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      register
        ? api(`cash/registers/${register.id}`, {
            method: 'PATCH',
            body: { name: name.trim(), kind, isActive, version: register.version },
          })
        : api('cash/registers', {
            method: 'POST',
            body: { branchId, code: code.trim(), name: name.trim(), kind },
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={register ? register.name : t('new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || (!register && (!code.trim() || !branchId))}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {!register ? (
          <>
            <Field label={t('branch')} required error={errorOf('branchId')}>
              <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="" disabled />
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('code')} required error={errorOf('code')}>
              <Input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} />
            </Field>
          </>
        ) : null}
        <Field label={t('name')} required error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('kind')} hint={t('kindHint')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as CashRegisterDto['kind'])}>
            <option value="pos">{tk('pos')}</option>
            <option value="central">{tk('central')}</option>
          </Select>
        </Field>
        {register ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setIsActive} />
            {tc('common.active')}
          </label>
        ) : null}
        {errorOf('isActive') ? <p className="text-danger text-xs">{errorOf('isActive')}</p> : null}
      </div>
    </Dialog>
  );
}
