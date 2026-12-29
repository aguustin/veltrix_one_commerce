'use client';

import type {
  CashAuditDto,
  CashBalance,
  CashDifferenceStatus,
  CashShiftDto,
  CashTransferDto,
  ExpenseCategoryDto,
  ManualCashMovementKind,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Dialog,
  Drawer,
  Field,
  Input,
  Segmented,
  Select,
  Skeleton,
  Textarea,
  toast,
} from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { AccountSelect } from '../finance/common';
import { useRegisters, useSalesRefresh } from '../sales/common';
import { amounts, CurrencyAmounts, type AmountRow } from './amounts';

const TONE: Record<CashDifferenceStatus, 'neutral' | 'warn' | 'ok' | 'danger'> = {
  none: 'neutral',
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
};

export function DifferenceBadge({ status }: { status: CashDifferenceStatus }) {
  const t = useTranslations('cash.differenceStatus');
  if (status === 'none') return null;
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

/** Filas del desglose: sólo las que tienen movimiento, además del inicial y el esperado. */
const BREAKDOWN: { key: keyof CashBalance; sign?: '-' }[] = [
  { key: 'sales' },
  { key: 'accountPayments' },
  { key: 'refunds' },
  { key: 'incomes' },
  { key: 'withdrawals' },
  { key: 'expenses' },
  { key: 'financePayments' },
  { key: 'deposits' },
  { key: 'transfersIn' },
  { key: 'transfersOut' },
  { key: 'adjustments' },
];

type Action = 'move' | 'transfer' | 'audit' | 'close' | 'correct' | 'approve' | 'reject';

/** Detalle del turno y sus operaciones de efectivo. */
export function ShiftDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('cash');
  const tp = useTranslations('payments');
  const format = useFormat();
  const [action, setAction] = useState<Action | null>(null);
  const [auditDecision, setAuditDecision] = useState<{
    audit: CashAuditDto;
    what: 'approve' | 'reject';
  } | null>(null);
  const shift = useQuery({
    queryKey: ['cash', 'shift', id],
    queryFn: () => api<CashShiftDto>(`cash/shifts/${id}`),
  });
  const s = shift.data;
  const done = () => setAction(null);
  return (
    <Drawer
      open
      width={720}
      onOpenChange={(v) => !v && onClose()}
      title={s ? `${s.number} · ${s.register.name}` : t('shifts')}
      footer={
        s?.can.operate || s?.can.correct ? (
          <div className="flex flex-wrap justify-end gap-2">
            {s.can.operate ? (
              <>
                <Button onClick={() => setAction('move')}>{t('actions.move')}</Button>
                <Button onClick={() => setAction('transfer')}>{t('actions.transfer')}</Button>
                <Button onClick={() => setAction('audit')}>{t('actions.audit')}</Button>
                <Button variant="primary" onClick={() => setAction('close')}>
                  {t('close')}
                </Button>
              </>
            ) : null}
            {s.can.correct ? (
              <Button onClick={() => setAction('correct')}>{t('actions.correct')}</Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {shift.error ? (
        <LoadError error={shift.error} retry={shift.refetch} />
      ) : !s ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={s.status === 'open' ? 'ok' : 'neutral'}>{t(`status.${s.status}`)}</Badge>
            <Badge tone="neutral">{t(`registerKinds.${s.register.kind}`)}</Badge>
            <DifferenceBadge status={s.differenceStatus} />
            <span className="text-ink-3 text-xs">
              {s.branch.name} ·{' '}
              {t('openedBy', { name: s.openedBy?.name ?? '', date: format.dateTime(s.openedAt) })}
              {s.closedAt
                ? ` · ${t('closedBy', { name: s.closedBy?.name ?? '', date: format.dateTime(s.closedAt) })}`
                : ''}
            </span>
          </div>
          {s.note ? <p className="text-ink-2">{s.note}</p> : null}
          {s.openingDifferences.length ? (
            <Banner tone="warn">
              {t('openingDifferences', {
                list: s.openingDifferences
                  .map(
                    (d) =>
                      `${format.money(d.opening, d.currency)} / ${format.money(d.previous, d.currency)}`,
                  )
                  .join(' · '),
              })}
            </Banner>
          ) : null}
          {s.differenceStatus === 'pending' ? (
            <Banner
              tone="warn"
              action={
                s.can.approve ? (
                  <span className="flex gap-2">
                    <Button variant="tertiary" onClick={() => setAction('reject')}>
                      {t('reject')}
                    </Button>
                    <Button onClick={() => setAction('approve')}>{t('approve')}</Button>
                  </span>
                ) : undefined
              }
            >
              {t('differencePending', { reason: s.differenceReason ?? '' })}
            </Banner>
          ) : null}
          {s.differenceStatus === 'approved' || s.differenceStatus === 'rejected' ? (
            <p className="text-ink-3 text-xs">
              {t(`differenceDecided.${s.differenceStatus}`, {
                name: s.differenceDecidedBy?.name ?? '',
                date: s.differenceDecidedAt ? format.dateTime(s.differenceDecidedAt) : '',
              })}
              {s.differenceReason ? ` · ${s.differenceReason}` : ''}
              {s.differenceNote ? ` · ${s.differenceNote}` : ''}
            </p>
          ) : null}
          {s.balances.map((b) => (
            <dl
              key={b.currency}
              className="border-line grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border p-3"
            >
              <dt className="col-span-2 font-semibold">{t('cashIn', { currency: b.currency })}</dt>
              <dt className="text-ink-2">{t('balance.opening')}</dt>
              <dd className="text-right tabular-nums">{format.money(b.opening, b.currency)}</dd>
              {BREAKDOWN.filter((r) => Number(b[r.key])).map((r) => (
                <Row key={r.key} label={t(`balance.${r.key}`)}>
                  {format.money(b[r.key] as string, b.currency)}
                </Row>
              ))}
              <dt className="font-semibold">{t('balance.expected')}</dt>
              <dd className="text-right font-semibold tabular-nums">
                {format.money(b.expected, b.currency)}
              </dd>
              {b.declared !== null ? (
                <>
                  <Row label={t('balance.declared')}>{format.money(b.declared, b.currency)}</Row>
                  <dt className="text-ink-2">{t('balance.difference')}</dt>
                  <dd
                    className={`text-right tabular-nums ${Number(b.difference) ? 'text-danger' : 'text-ok'}`}
                  >
                    {format.money(b.difference ?? '0', b.currency)}
                  </dd>
                  {b.corrected !== null ? (
                    <Row label={t('balance.corrected')}>
                      {format.money(b.corrected, b.currency)}
                    </Row>
                  ) : null}
                  {Number(b.withdrawn) ? (
                    <Row label={t('balance.withdrawn')}>
                      {format.money(b.withdrawn ?? '0', b.currency)}
                    </Row>
                  ) : null}
                  <Row label={t('balance.remaining')}>
                    {format.money(b.remaining ?? '0', b.currency)}
                  </Row>
                </>
              ) : null}
            </dl>
          ))}
          {s.otherMethods.length ? (
            <section>
              <h3 className="mb-1 font-semibold">{t('otherMethods')}</h3>
              <p className="text-ink-3 mb-2 text-xs">{t('otherMethodsHint')}</p>
              <ul className="flex flex-col gap-1">
                {s.otherMethods.map((m) => (
                  <li key={`${m.method}-${m.currency}`} className="flex justify-between">
                    <span>{tp(`methods.${m.method}`)}</span>
                    <span className="tabular-nums">{format.money(m.amount, m.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {s.closeNote ? <Banner tone="info">{s.closeNote}</Banner> : null}
          {s.audits.length ? (
            <section>
              <h3 className="mb-2 font-semibold">{t('audits')}</h3>
              <ul className="flex flex-col gap-2">
                {s.audits.map((a) => (
                  <li key={a.id} className="border-line rounded-md border p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium tabular-nums">{a.number}</span>
                      <DifferenceBadge status={a.status} />
                      <span className="text-ink-3 text-xs">
                        {format.dateTime(a.createdAt)} · {a.createdBy?.name ?? ''}
                      </span>
                      {a.can.decide ? (
                        <span className="ml-auto flex gap-1">
                          <Button
                            variant="tertiary"
                            onClick={() => setAuditDecision({ audit: a, what: 'reject' })}
                          >
                            {t('reject')}
                          </Button>
                          <Button onClick={() => setAuditDecision({ audit: a, what: 'approve' })}>
                            {t('approve')}
                          </Button>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 tabular-nums">
                      {a.lines
                        .map((l) =>
                          t('auditLine', {
                            declared: format.money(l.declared, l.currency),
                            expected: format.money(l.expected, l.currency),
                            difference: format.money(l.difference, l.currency),
                          }),
                        )
                        .join(' · ')}
                    </p>
                    {a.reason || a.decisionNote ? (
                      <p className="text-ink-3 text-xs">
                        {[a.reason, a.decisionNote].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {s.transfers.length ? (
            <section>
              <h3 className="mb-2 font-semibold">{t('transfers')}</h3>
              <TransferList items={s.transfers} shiftId={s.id} />
            </section>
          ) : null}
          {s.corrections.length ? (
            <section>
              <h3 className="mb-2 font-semibold">{t('corrections')}</h3>
              <ul className="flex flex-col gap-1">
                {s.corrections.map((c) => (
                  <li key={c.id} className="border-line border-b py-1">
                    {t('correctionLine', {
                      previous: format.money(c.previousDeclared, c.currency),
                      declared: format.money(c.declared, c.currency),
                    })}
                    <span className="text-ink-3 block text-xs">
                      {format.dateTime(c.createdAt)} · {c.createdBy?.name ?? ''} · {c.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <h3 className="mb-2 font-semibold">{t('movements')}</h3>
            <ul className="flex flex-col gap-1">
              {s.movements.map((m) => (
                <li key={m.id} className="border-line flex items-center gap-3 border-b py-1">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>
                      {t(`kinds.${m.kind}`)}
                      {m.source?.number ? ` · ${m.source.number}` : ''}
                      {m.payment ? ` · ${m.payment.number}` : ''}
                      {m.note ? <span className="text-ink-2"> · {m.note}</span> : null}
                    </span>
                    <span className="text-ink-3 text-xs">
                      {format.dateTime(m.createdAt)} · {m.createdBy?.name ?? ''}
                      {m.reference ? ` · ${m.reference}` : ''}
                    </span>
                  </span>
                  <span className={`tabular-nums ${Number(m.amount) < 0 ? 'text-danger' : ''}`}>
                    {format.money(m.amount, m.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
      {s && action === 'move' ? <MovementDialog shift={s} onClose={done} /> : null}
      {s && action === 'transfer' ? <TransferDialog shift={s} onClose={done} /> : null}
      {s && action === 'audit' ? <AuditDialog shift={s} onClose={done} /> : null}
      {s && action === 'close' ? <CloseShiftDialog shift={s} onClose={done} /> : null}
      {s && action === 'correct' ? <CorrectDialog shift={s} onClose={done} /> : null}
      {s && (action === 'approve' || action === 'reject') ? (
        <DecideDialog
          title={t(action === 'approve' ? 'approveTitle' : 'rejectTitle', { number: s.number })}
          what={action}
          path={`cash/shifts/${s.id}/difference/${action}`}
          version={s.version}
          shiftId={s.id}
          onClose={done}
        />
      ) : null}
      {s && auditDecision ? (
        <DecideDialog
          title={t(auditDecision.what === 'approve' ? 'approveTitle' : 'rejectTitle', {
            number: auditDecision.audit.number,
          })}
          what={auditDecision.what}
          path={`cash/audits/${auditDecision.audit.id}/${auditDecision.what}`}
          version={auditDecision.audit.version}
          shiftId={s.id}
          onClose={() => setAuditDecision(null)}
        />
      ) : null}
    </Drawer>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </>
  );
}

/** Refresca el turno (y lo demás que depende de caja) tras una operación. */
function useShiftDone(onClose: () => void) {
  const queryClient = useQueryClient();
  const refresh = useSalesRefresh();
  return (s?: CashShiftDto) => {
    if (s) queryClient.setQueryData(['cash', 'shift', s.id], s);
    refresh();
    onClose();
  };
}

const MANUAL: ManualCashMovementKind[] = ['income', 'withdrawal', 'expense', 'deposit'];

function MovementDialog({ shift, onClose }: { shift: CashShiftDto; onClose: () => void }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const { can } = useSession();
  const { errorOf, fromApi } = useFormErrors();
  const finish = useShiftDone(onClose);
  const [kind, setKind] = useState<ManualCashMovementKind>('withdrawal');
  const [currency, setCurrency] = useState(shift.balances[0]?.currency ?? '');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const categories = useQuery({
    queryKey: ['finance', 'expense-categories'],
    queryFn: () => api<{ items: ExpenseCategoryDto[] }>('finance/expense-categories'),
    enabled: kind === 'expense' && (can('finance.view') || can('cash.operate')),
  });
  const save = useMutation({
    mutationFn: () =>
      api<CashShiftDto>(`cash/shifts/${shift.id}/movements`, {
        method: 'POST',
        body: {
          kind,
          currency,
          amount: decimalField(value, 2) ?? value,
          reason: reason.trim(),
          reference: reference.trim() || null,
          expense: kind === 'expense' ? { categoryId: categoryId || null, supplierId: null } : null,
          accountId: kind === 'deposit' ? accountId || null : null,
        },
      }),
    onSuccess: (s) => {
      toast({ title: t('movementSaved') });
      finish(s);
    },
    onError: fromApi,
  });
  const balance = shift.balances.find((b) => b.currency === currency);
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('movementTitle')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!value.trim() || !reason.trim()}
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
          value={kind}
          onChange={setKind}
          options={MANUAL.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
        />
        <p className="text-ink-3 text-xs">{t(`kindHints.${kind}`)}</p>
        <div className="flex gap-2">
          <Field label={t('fields.currency')}>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-24">
              {shift.balances.map((b) => (
                <option key={b.currency} value={b.currency}>
                  {b.currency}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('fields.amount')}
            required
            error={errorOf('amount')}
            hint={
              balance && kind !== 'income'
                ? t('available', { amount: balance.expected })
                : undefined
            }
          >
            <Input
              value={value}
              inputMode="decimal"
              autoFocus
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t('fields.reason')} required error={errorOf('reason')}>
          <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field
          label={t(kind === 'expense' ? 'fields.receipt' : 'fields.reference')}
          error={errorOf('reference')}
        >
          <Input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </Field>
        {kind === 'deposit' ? (
          <Field label={t('fields.depositAccount')} hint={t('depositAccountHint')}>
            <AccountSelect
              label={t('fields.depositAccount')}
              emptyLabel={t('noDepositAccount')}
              currency={currency}
              value={accountId}
              onChange={setAccountId}
            />
          </Field>
        ) : null}
        {kind === 'expense' ? (
          <Field
            label={t('fields.expenseCategory')}
            hint={t('expenseHint')}
            error={errorOf('expense.categoryId')}
          >
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">{t('noCategory')}</option>
              {(categories.data?.items ?? [])
                .filter((c) => c.isActive)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function TransferDialog({ shift, onClose }: { shift: CashShiftDto; onClose: () => void }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const registers = useRegisters();
  const { errorOf, fromApi } = useFormErrors();
  const finish = useShiftDone(onClose);
  const targets = (registers.data ?? []).filter((r) => r.isActive && r.id !== shift.register.id);
  const [toRegisterId, setTo] = useState('');
  const [currency, setCurrency] = useState(shift.balances[0]?.currency ?? '');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<CashTransferDto>('cash/transfers', {
        method: 'POST',
        body: {
          fromShiftId: shift.id,
          toRegisterId,
          currency,
          amount: decimalField(value, 2) ?? value,
          note: note.trim() || null,
        },
      }),
    onSuccess: (tr) => {
      toast({ title: t('transferSent', { number: tr.number }) });
      finish();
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
            disabled={!toRegisterId || !value.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('actions.transfer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('fields.toRegister')} required error={errorOf('toRegisterId')}>
          <Select value={toRegisterId} onChange={(e) => setTo(e.target.value)}>
            <option value="" disabled />
            {targets.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.branch.name} ({t(`registerKinds.${r.kind}`)})
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex gap-2">
          <Field label={t('fields.currency')}>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-24">
              {shift.balances.map((b) => (
                <option key={b.currency} value={b.currency}>
                  {b.currency}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
        </div>
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function AuditDialog({ shift, onClose }: { shift: CashShiftDto; onClose: () => void }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const format = useFormat();
  const { errorOf, fromApi } = useFormErrors();
  const finish = useShiftDone(onClose);
  const [rows, setRows] = useState<AmountRow[]>(
    shift.balances.map((b) => ({ currency: b.currency, amount: '' })),
  );
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<CashShiftDto>(`cash/shifts/${shift.id}/audits`, {
        method: 'POST',
        body: { counts: amounts(rows), reason: reason.trim() || null, note: null },
      }),
    onSuccess: (s) => {
      const last = s.audits.at(-1);
      toast({
        title: t('auditSaved', { number: last?.number ?? '' }),
        tone: last?.status === 'pending' ? 'error' : undefined,
        description: last?.status === 'pending' ? t('auditPending') : undefined,
      });
      finish(s);
    },
    onError: fromApi,
  });
  const differs = amounts(rows).some(
    (r) =>
      Number(r.amount) !== Number(shift.balances.find((b) => b.currency === r.currency)?.expected),
  );
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('auditTitle', { number: shift.number })}
      description={t('auditHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={rows.some((r) => !r.amount.trim())}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('actions.audit')}
          </Button>
        </>
      }
    >
      <CurrencyAmounts
        rows={rows}
        onChange={setRows}
        errorOf={errorOf}
        path="counts"
        fixed={shift.balances.map((b) => b.currency)}
        label={(c) => t('fields.counted', { currency: c })}
      />
      <p className="text-ink-3 mt-2 text-xs">
        {shift.balances
          .map((b) => t('expectedValue', { amount: format.money(b.expected, b.currency) }))
          .join(' · ')}
      </p>
      {differs ? (
        <Field label={t('fields.differenceReason')} className="mt-3" error={errorOf('reason')}>
          <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
      ) : null}
    </Dialog>
  );
}

function CloseShiftDialog({ shift, onClose }: { shift: CashShiftDto; onClose: () => void }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const format = useFormat();
  const registers = useRegisters();
  const { errorOf, fromApi } = useFormErrors();
  const finish = useShiftDone(onClose);
  const [rows, setRows] = useState<AmountRow[]>(
    shift.balances.map((b) => ({ currency: b.currency, amount: '' })),
  );
  const [withdrawals, setWithdrawals] = useState<AmountRow[]>(
    shift.balances.map((b) => ({ currency: b.currency, amount: '' })),
  );
  const [toRegisterId, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const centrals = (registers.data ?? []).filter((r) => r.isActive && r.id !== shift.register.id);
  const close = useMutation({
    mutationFn: () =>
      api<CashShiftDto>(`cash/shifts/${shift.id}/close`, {
        method: 'POST',
        body: {
          version: shift.version,
          declared: amounts(rows),
          withdrawals: amounts(withdrawals).filter((w) => Number(w.amount) > 0),
          toRegisterId: toRegisterId || null,
          differenceReason: reason.trim() || null,
          note: note.trim() || null,
        },
      }),
    onSuccess: (s) => {
      const diff = s.balances.some((b) => Number(b.difference));
      toast({
        title: t('closed', { number: s.number }),
        tone: diff ? 'error' : undefined,
        description:
          s.differenceStatus === 'pending'
            ? t('closedPending')
            : diff
              ? t('closedWithDifference')
              : undefined,
      });
      finish(s);
    },
    onError: fromApi,
  });
  const differs = amounts(rows).some(
    (r) =>
      Number(r.amount) !== Number(shift.balances.find((b) => b.currency === r.currency)?.expected),
  );
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('closeTitle', { number: shift.number })}
      description={t('closeHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={rows.some((r) => !r.amount.trim())}
            loading={close.isPending}
            onClick={() => close.mutate()}
          >
            {t('close')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section>
          <CurrencyAmounts
            rows={rows}
            onChange={setRows}
            errorOf={errorOf}
            path="declared"
            fixed={shift.balances.map((b) => b.currency)}
            label={(c) => t('fields.counted', { currency: c })}
          />
          <p className="text-ink-3 mt-2 text-xs">
            {shift.balances
              .map((b) => t('expectedValue', { amount: format.money(b.expected, b.currency) }))
              .join(' · ')}
          </p>
        </section>
        {differs ? (
          <Field
            label={t('fields.differenceReason')}
            hint={t('differenceReasonHint')}
            error={errorOf('differenceReason')}
          >
            <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
        ) : null}
        <section className="border-line rounded-md border p-3">
          <h3 className="mb-1 font-semibold">{t('withdrawTitle')}</h3>
          <p className="text-ink-3 mb-2 text-xs">{t('withdrawHint')}</p>
          <CurrencyAmounts
            rows={withdrawals}
            onChange={setWithdrawals}
            errorOf={errorOf}
            path="withdrawals"
            fixed={shift.balances.map((b) => b.currency)}
            label={(c) => t('fields.withdraw', { currency: c })}
          />
          <Field label={t('fields.withdrawTo')} className="mt-2" error={errorOf('toRegisterId')}>
            <Select value={toRegisterId} onChange={(e) => setTo(e.target.value)}>
              <option value="">{t('withdrawOut')}</option>
              {centrals.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.branch.name} ({t(`registerKinds.${r.kind}`)})
                </option>
              ))}
            </Select>
          </Field>
        </section>
        <Field label={t('fields.note')}>
          <Textarea
            rows={2}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

function CorrectDialog({ shift, onClose }: { shift: CashShiftDto; onClose: () => void }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const format = useFormat();
  const { errorOf, fromApi } = useFormErrors();
  const finish = useShiftDone(onClose);
  const [currency, setCurrency] = useState(shift.balances[0]?.currency ?? '');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const current = shift.balances.find((b) => b.currency === currency);
  const save = useMutation({
    mutationFn: () =>
      api<CashShiftDto>(`cash/shifts/${shift.id}/corrections`, {
        method: 'POST',
        body: { currency, declared: decimalField(value, 2) ?? value, reason: reason.trim() },
      }),
    onSuccess: (s) => {
      toast({ title: t('corrected') });
      finish(s);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('correctTitle', { number: shift.number })}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="danger"
            disabled={!value.trim() || reason.trim().length < 5}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('actions.correct')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Banner tone="warn">{t('correctHint')}</Banner>
        <div className="flex gap-2">
          <Field label={t('fields.currency')}>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-24">
              {shift.balances.map((b) => (
                <option key={b.currency} value={b.currency}>
                  {b.currency}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('fields.declared')}
            required
            error={errorOf('declared')}
            hint={
              current
                ? t('declaredValue', {
                    amount: format.money(current.corrected ?? current.declared ?? '0', currency),
                  })
                : undefined
            }
          >
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
        </div>
        <Field label={t('fields.reason')} required error={errorOf('reason')}>
          <Textarea
            rows={2}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

/** Aprobar o rechazar una diferencia (de arqueo o de cierre). */
export function DecideDialog({
  title,
  what,
  path,
  version,
  shiftId,
  onClose,
}: {
  title: string;
  what: 'approve' | 'reject';
  path: string;
  version: number;
  shiftId: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const { showError } = useErrors();
  const queryClient = useQueryClient();
  const refresh = useSalesRefresh();
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => api(path, { method: 'POST', body: { version, note: note.trim() || null } }),
    onSuccess: () => {
      if (shiftId) void queryClient.invalidateQueries({ queryKey: ['cash', 'shift', shiftId] });
      refresh();
      toast({ title: t(what === 'approve' ? 'approved' : 'rejected') });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={t(what === 'approve' ? 'approveBody' : 'rejectBody')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant={what === 'approve' ? 'primary' : 'danger'}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t(what)}
          </Button>
        </>
      }
    >
      <Field label={t('fields.note')}>
        <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

/** Entregas de un turno o de la tesorería, con sus acciones. */
export function TransferList({ items, shiftId }: { items: CashTransferDto[]; shiftId?: string }) {
  const t = useTranslations('cash');
  const tc = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState<CashTransferDto | null>(null);
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: ({ tr, what }: { tr: CashTransferDto; what: 'receive' | 'cancel' }) =>
      api<CashTransferDto>(`cash/transfers/${tr.id}/${what}`, {
        method: 'POST',
        body: what === 'receive' ? { version: tr.version } : { version: tr.version, reason },
      }),
    onSuccess: (tr, v) => {
      if (shiftId) void queryClient.invalidateQueries({ queryKey: ['cash', 'shift', shiftId] });
      refresh();
      toast({
        title: t(v.what === 'receive' ? 'transferReceived' : 'transferCancelled', {
          number: tr.number,
        }),
      });
      setCancelling(null);
      setReason('');
    },
    onError: showError,
  });
  return (
    <>
      <ul className="flex flex-col gap-2">
        {items.map((tr) => (
          <li key={tr.id} className="border-line flex flex-wrap items-center gap-2 border-b py-1">
            <span className="flex min-w-0 flex-1 flex-col">
              <span>
                <span className="font-medium tabular-nums">{tr.number}</span> ·{' '}
                {t('transferRoute', { from: tr.from.register.name, to: tr.to.register.name })}
              </span>
              <span className="text-ink-3 text-xs">
                {format.dateTime(tr.createdAt)} · {tr.createdBy?.name ?? ''}
                {tr.note ? ` · ${tr.note}` : ''}
                {tr.cancelReason ? ` · ${tr.cancelReason}` : ''}
              </span>
            </span>
            <Badge
              tone={
                tr.status === 'in_transit' ? 'warn' : tr.status === 'received' ? 'ok' : 'neutral'
              }
            >
              {t(`transferStatus.${tr.status}`)}
            </Badge>
            <span className="tabular-nums">{format.money(tr.amount, tr.currency)}</span>
            {tr.can.cancel ? (
              <Button variant="tertiary" onClick={() => setCancelling(tr)}>
                {tc('ui.cancel')}
              </Button>
            ) : null}
            {tr.can.receive ? (
              <Button
                loading={act.isPending && act.variables?.tr.id === tr.id}
                onClick={() => act.mutate({ tr, what: 'receive' })}
              >
                {t('receive')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {cancelling ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setCancelling(null)}
          title={t('transferCancelTitle', { number: cancelling.number })}
          description={t('transferCancelHint')}
          footer={
            <>
              <Button onClick={() => setCancelling(null)}>{tc('ui.close')}</Button>
              <Button
                variant="danger"
                disabled={!reason.trim()}
                loading={act.isPending}
                onClick={() => act.mutate({ tr: cancelling, what: 'cancel' })}
              >
                {t('transferCancel')}
              </Button>
            </>
          }
        >
          <Field label={t('fields.reason')} required>
            <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Dialog>
      ) : null}
    </>
  );
}
