'use client';

import type {
  ImportSettlement,
  PaymentDto,
  PaymentPage,
  SettlementDto,
  SettlementLineMatch,
  SettlementPage,
  SettlementRow,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Landmark, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { parseDate, parseMoney } from '@/lib/csv';
import { decimalField, toDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency } from '../sales/common';
import { AccountSelect } from '../finance/common';
import { useProviders } from './common';

const today = () => new Date().toISOString().slice(0, 10);
const MATCH_TONE: Record<SettlementLineMatch, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  ok: 'ok',
  amount_difference: 'warn',
  unmatched: 'danger',
  missing: 'neutral',
};

/** Liquidaciones de los proveedores y su conciliación con las transacciones (02 §8). */
export function SettlementsPage() {
  const t = useTranslations('payments.settlements');
  const format = useFormat();
  const { can } = useSession();
  const providers = useProviders();
  const [providerId, setProviderId] = useState('');
  const [status, setStatus] = useState('');
  const [difference, setDifference] = useState('');
  const [creating, setCreating] = useState<'manual' | 'import' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['payments', 'settlements', { providerId, status, difference }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (providerId) p.set('providerId', providerId);
      if (status) p.set('status', status);
      if (difference) p.set('differenceStatus', difference);
      if (pageParam) p.set('cursor', pageParam);
      return api<SettlementPage>(`payments/settlements?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<SettlementRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{s.number}</span>
            <span className="text-ink-3 text-xs">
              {format.day(s.settledOn)}
              {s.reference ? ` · ${s.reference}` : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'provider',
        header: t('fields.provider'),
        meta: { label: t('fields.provider') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span>{s.provider.name}</span>
            <span className="text-ink-3 text-xs">{t(`sources.${s.source}`)}</span>
          </span>
        ),
      },
      {
        id: 'net',
        header: t('fields.net'),
        meta: { label: t('fields.net'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col items-end tabular-nums">
            <span>{format.money(s.net, s.currency)}</span>
            {Number(s.difference) ? (
              <span className="text-danger text-xs">
                {t('differenceShort', { amount: format.money(s.difference, s.currency) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'credited',
        header: t('fields.credited'),
        meta: { label: t('fields.credited'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="tabular-nums">{format.money(s.creditedAmount, s.currency)}</span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: s } }) => <SettlementBadges s={s} />,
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
          can('payments.reconcile') ? (
            <span className="flex gap-2">
              <Button icon={FileUp} onClick={() => setCreating('import')}>
                {t('import')}
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setCreating('manual')}>
                {t('manual')}
              </Button>
            </span>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          className="w-48"
          aria-label={t('fields.provider')}
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
        >
          <option value="">{t('allProviders')}</option>
          {(providers.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {(['open', 'partially_credited', 'credited', 'cancelled'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.difference')}
          value={difference}
          onChange={(e) => setDifference(e.target.value)}
        >
          <option value="">{t('allDifferences')}</option>
          <option value="pending">{t('differenceStatus.pending')}</option>
          <option value="resolved">{t('differenceStatus.resolved')}</option>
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
          empty={<EmptyState icon={Landmark} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {creating === 'manual' ? (
        <ManualDialog onClose={() => setCreating(null)} onDone={setOpenId} />
      ) : null}
      {creating === 'import' ? (
        <ImportDialog onClose={() => setCreating(null)} onDone={setOpenId} />
      ) : null}
      {openId ? <SettlementDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function SettlementBadges({ s }: { s: SettlementRow }) {
  const t = useTranslations('payments.settlements');
  return (
    <span className="flex flex-wrap gap-1">
      <Badge
        tone={
          s.status === 'credited'
            ? 'ok'
            : s.status === 'cancelled'
              ? 'neutral'
              : s.status === 'partially_credited'
                ? 'accent'
                : 'warn'
        }
      >
        {t(`status.${s.status}`)}
      </Badge>
      {s.differenceStatus !== 'none' ? (
        <Badge tone={s.differenceStatus === 'pending' ? 'danger' : 'ok'}>
          {t(`differenceStatus.${s.differenceStatus}`)}
        </Badge>
      ) : null}
    </span>
  );
}

/** Encabezado común: proveedor, moneda, fecha, referencia y deducciones de la liquidación. */
function useHeader() {
  const base = useBaseCurrency();
  const [providerId, setProviderId] = useState('');
  const [currency, setCurrency] = useState(base);
  const [settledOn, setSettledOn] = useState(today());
  const [reference, setReference] = useState('');
  const [financialCosts, setFinancialCosts] = useState('0');
  const [withholdings, setWithholdings] = useState('0');
  const [adjustments, setAdjustments] = useState('0');
  const [note, setNote] = useState('');
  const signed = (v: string) => {
    const neg = v.trim().startsWith('-');
    const d = toDecimal(v.replace('-', ''), 2);
    return d === null ? v : neg && Number(d) ? `-${d}` : d;
  };
  return {
    providerId,
    setProviderId,
    currency,
    setCurrency,
    settledOn,
    setSettledOn,
    reference,
    setReference,
    financialCosts,
    setFinancialCosts,
    withholdings,
    setWithholdings,
    adjustments,
    setAdjustments,
    note,
    setNote,
    signed,
    body: () => ({
      providerId,
      currency,
      settledOn,
      reference: reference.trim() || null,
      financialCosts: decimalField(financialCosts, 2) ?? '0',
      withholdings: decimalField(withholdings, 2) ?? '0',
      adjustments: signed(adjustments) || '0',
      note: note.trim() || null,
    }),
  };
}

function HeaderFields({
  h,
  errorOf,
}: {
  h: ReturnType<typeof useHeader>;
  errorOf: (p: string) => string | undefined;
}) {
  const t = useTranslations('payments.settlements');
  const providers = useProviders();
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Field
        label={t('fields.provider')}
        required
        error={errorOf('providerId')}
        className="sm:col-span-2"
      >
        <Select value={h.providerId} onChange={(e) => h.setProviderId(e.target.value)}>
          <option value="" disabled />
          {(providers.data ?? [])
            .filter((p) => p.isActive)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </Select>
      </Field>
      <Field label={t('fields.currency')} error={errorOf('currency')}>
        <Input
          value={h.currency}
          maxLength={3}
          className="uppercase"
          onChange={(e) => h.setCurrency(e.target.value.toUpperCase())}
        />
      </Field>
      <Field label={t('fields.settledOn')} required error={errorOf('settledOn')}>
        <Input type="date" value={h.settledOn} onChange={(e) => h.setSettledOn(e.target.value)} />
      </Field>
      <Field label={t('fields.reference')} className="sm:col-span-2">
        <Input
          value={h.reference}
          maxLength={100}
          onChange={(e) => h.setReference(e.target.value)}
        />
      </Field>
      <Field label={t('fields.note')} className="sm:col-span-2">
        <Input value={h.note} maxLength={500} onChange={(e) => h.setNote(e.target.value)} />
      </Field>
    </div>
  );
}

function Deductions({
  h,
  errorOf,
}: {
  h: ReturnType<typeof useHeader>;
  errorOf: (p: string) => string | undefined;
}) {
  const t = useTranslations('payments.settlements');
  return (
    <>
      <Field label={t('fields.financialCosts')} error={errorOf('financialCosts')}>
        <Input
          value={h.financialCosts}
          inputMode="decimal"
          onChange={(e) => h.setFinancialCosts(e.target.value)}
        />
      </Field>
      <Field label={t('fields.withholdings')} error={errorOf('withholdings')}>
        <Input
          value={h.withholdings}
          inputMode="decimal"
          onChange={(e) => h.setWithholdings(e.target.value)}
        />
      </Field>
      <Field
        label={t('fields.adjustments')}
        hint={t('adjustmentsHint')}
        error={errorOf('adjustments')}
      >
        <Input
          value={h.adjustments}
          inputMode="decimal"
          onChange={(e) => h.setAdjustments(e.target.value)}
        />
      </Field>
    </>
  );
}

const n = (v: string) =>
  Number(decimalField(v.replace('-', ''), 2) ?? 0) * (v.trim().startsWith('-') ? -1 : 1);
const signedAmount = (p: PaymentDto) => Number(p.amount) * (p.direction === 'refund' ? -1 : 1);

/** Conciliación manual: se eligen las transacciones confirmadas sin liquidar del proveedor. */
function ManualDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const t = useTranslations('payments.settlements');
  const tp = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const h = useHeader();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [fees, setFees] = useState<string | null>(null);
  const pending = useQuery({
    queryKey: [
      'payments',
      'list',
      { settlement: 'pending', providerId: h.providerId, currency: h.currency },
    ],
    queryFn: () =>
      api<PaymentPage>(
        `payments?settlement=pending&providerId=${h.providerId}&currency=${h.currency}&limit=100`,
      ),
    enabled: !!h.providerId && /^[A-Z]{3}$/.test(h.currency),
  });
  const items = pending.data?.items ?? [];
  const chosen = items.filter((p) => selected.has(p.id));
  const gross = chosen.reduce((a, p) => a + signedAmount(p), 0);
  const expected = chosen.reduce((a, p) => a + Number(p.netExpected ?? signedAmount(p)), 0);
  const suggestedFees = chosen.reduce((a, p) => a + Number(p.feeAmount), 0);
  const feeValue = fees ?? suggestedFees.toFixed(2);
  const net = gross - n(feeValue) - n(h.financialCosts) - n(h.withholdings) + n(h.adjustments);
  const save = useMutation({
    mutationFn: () =>
      api<SettlementDto>('payments/settlements', {
        method: 'POST',
        body: { ...h.body(), paymentIds: [...selected], fees: decimalField(feeValue, 2) ?? '0' },
      }),
    onSuccess: (s) => {
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast({ title: t('created', { number: s.number }) });
      onClose();
      onDone(s.id);
    },
    onError: fromApi,
  });
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <Dialog
      open
      dirty
      size="wizard"
      onOpenChange={(o) => !o && onClose()}
      title={t('manualTitle')}
      description={t('manualHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!selected.size || !h.providerId}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <HeaderFields h={h} errorOf={errorOf} />
        {!h.providerId ? (
          <p className="text-ink-3 text-sm">{t('pickProvider')}</p>
        ) : pending.isPending ? (
          <Skeleton className="h-24" />
        ) : items.length ? (
          <div className="border-line max-h-72 overflow-y-auto rounded-md border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('pendingPayments')}</caption>
              <thead className="text-ink-3 bg-muted sticky top-0 text-left text-xs">
                <tr>
                  <th className="w-8 p-2">
                    <Checkbox
                      aria-label={tc('ui.selectAll')}
                      checked={selected.size === items.length}
                      onCheckedChange={(c) =>
                        setSelected(c ? new Set(items.map((p) => p.id)) : new Set())
                      }
                    />
                  </th>
                  <th className="p-2 font-medium">{tp('fields.number')}</th>
                  <th className="p-2 font-medium">{tp('fields.reference')}</th>
                  <th className="p-2 text-right font-medium">{tp('fields.amount')}</th>
                  <th className="p-2 text-right font-medium">{tp('fields.netExpected')}</th>
                  <th className="p-2 font-medium">{tp('fields.settlementExpectedOn')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-line border-t">
                    <td className="p-2">
                      <Checkbox
                        aria-label={p.number}
                        checked={selected.has(p.id)}
                        onCheckedChange={(c) => toggle(p.id, c === true)}
                      />
                    </td>
                    <td className="p-2 tabular-nums">
                      {p.number}
                      <span className="text-ink-3 block text-xs">
                        {format.dateTime(p.createdAt)}
                      </span>
                    </td>
                    <td className="p-2">{p.reference ?? ''}</td>
                    <td className="p-2 text-right tabular-nums">
                      {format.money(signedAmount(p), p.currency)}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {p.netExpected ? format.money(p.netExpected, p.currency) : ''}
                    </td>
                    <td className="p-2">
                      {p.settlementExpectedOn ? format.day(p.settlementExpectedOn) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-ink-3 text-sm">{t('noPending')}</p>
        )}
        {errorOf('paymentIds') ? (
          <p className="text-danger text-xs">{errorOf('paymentIds')}</p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t('fields.fees')} hint={t('feesHint')} error={errorOf('fees')}>
            <Input value={feeValue} inputMode="decimal" onChange={(e) => setFees(e.target.value)} />
          </Field>
          <Deductions h={h} errorOf={errorOf} />
        </div>
        <Totals currency={h.currency} gross={gross} net={net} expected={expected} />
      </div>
    </Dialog>
  );
}

function Totals({
  currency,
  gross,
  net,
  expected,
}: {
  currency: string;
  gross: number;
  net: number;
  expected: number;
}) {
  const t = useTranslations('payments.settlements');
  const format = useFormat();
  const diff = net - expected;
  return (
    <dl className="border-line grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border p-3 text-sm sm:grid-cols-4">
      <dt className="text-ink-2">{t('fields.gross')}</dt>
      <dd className="text-right tabular-nums">{format.money(gross, currency)}</dd>
      <dt className="text-ink-2">{t('fields.net')}</dt>
      <dd className="text-right font-semibold tabular-nums">{format.money(net, currency)}</dd>
      <dt className="text-ink-2">{t('fields.expectedNet')}</dt>
      <dd className="text-right tabular-nums">{format.money(expected, currency)}</dd>
      <dt className="text-ink-2">{t('fields.difference')}</dt>
      <dd
        className={`text-right tabular-nums ${Math.abs(diff) >= 0.01 ? 'text-danger' : 'text-ok'}`}
      >
        {format.money(diff, currency)}
      </dd>
    </dl>
  );
}

const HEADERS: Record<string, 'reference' | 'date' | 'gross' | 'fee' | 'net'> = {
  reference: 'reference',
  referencia: 'reference',
  ref: 'reference',
  operacion: 'reference',
  operación: 'reference',
  date: 'date',
  fecha: 'date',
  gross: 'gross',
  bruto: 'gross',
  importe: 'gross',
  amount: 'gross',
  fee: 'fee',
  comision: 'fee',
  comisión: 'fee',
  arancel: 'fee',
  net: 'net',
  neto: 'net',
};

/** Interpreta el resumen del proveedor (CSV con encabezados, separado por coma o punto y coma). */
function parseCsv(text: string): { rows: ImportSettlement['rows']; errors: number } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], errors: 0 };
  const sep =
    (lines[0]!.match(/;/g)?.length ?? 0) >= (lines[0]!.match(/,/g)?.length ?? 0) ? ';' : ',';
  const cols = lines[0]!.split(sep).map((c) => HEADERS[c.trim().toLowerCase().replace(/"/g, '')]);
  const rows: ImportSettlement['rows'] = [];
  let errors = 0;
  for (const line of lines.slice(1)) {
    const cells = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const get = (k: string) => cells[cols.indexOf(k as never)] ?? '';
    const gross = parseMoney(get('gross'));
    const fee = parseMoney(get('fee') || '0');
    const net =
      parseMoney(get('net')) ??
      (gross !== null && fee !== null ? (Number(gross) - Number(fee)).toFixed(2) : null);
    if (gross === null || net === null) {
      errors++;
      continue;
    }
    rows.push({
      reference: get('reference') || null,
      date: get('date') ? parseDate(get('date')) : null,
      gross,
      fee: fee && Number(fee) >= 0 ? fee : '0',
      net,
    });
  }
  return { rows, errors };
}

/** Conciliación importada: el resumen del proveedor se cruza con las transacciones. */
function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const t = useTranslations('payments.settlements');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const h = useHeader();
  const [text, setText] = useState('');
  const parsed = useMemo(() => parseCsv(text), [text]);
  const save = useMutation({
    mutationFn: () =>
      api<SettlementDto>('payments/settlements/import', {
        method: 'POST',
        body: { ...h.body(), rows: parsed.rows },
      }),
    onSuccess: (s) => {
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast({
        title: t('created', { number: s.number }),
        tone: s.issues ? 'error' : undefined,
        description: s.issues ? t('importIssues', { count: s.issues }) : undefined,
      });
      onClose();
      onDone(s.id);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      size="wizard"
      onOpenChange={(o) => !o && onClose()}
      title={t('importTitle')}
      description={t('importHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!parsed.rows.length || !h.providerId}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('importSave', { count: parsed.rows.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <HeaderFields h={h} errorOf={errorOf} />
        <Field label={t('fields.file')} hint={t('fileHint')}>
          <Input
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void f.text().then(setText);
            }}
          />
        </Field>
        <Field label={t('fields.csv')} error={errorOf('rows')}>
          <Textarea
            rows={6}
            value={text}
            spellCheck={false}
            className="font-mono text-xs"
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        {text.trim() ? (
          <Banner tone={parsed.errors ? 'warn' : 'info'}>
            {t('parsed', { count: parsed.rows.length, errors: parsed.errors })}
          </Banner>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <Deductions h={h} errorOf={errorOf} />
        </div>
      </div>
    </Dialog>
  );
}

function SettlementDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('payments.settlements');
  const tp = useTranslations('payments');
  const format = useFormat();
  const [action, setAction] = useState<'credit' | 'resolve' | 'cancel' | null>(null);
  const settlement = useQuery({
    queryKey: ['payments', 'settlement', id],
    queryFn: () => api<SettlementDto>(`payments/settlements/${id}`),
  });
  const s = settlement.data;
  const money = (v: string) => (s ? format.money(v, s.currency) : '');
  return (
    <Drawer
      open
      width={760}
      onOpenChange={(v) => !v && onClose()}
      title={s ? `${s.number} · ${s.provider.name}` : t('title')}
      footer={
        s && (s.can.credit || s.can.resolve || s.can.cancel) ? (
          <div className="flex justify-end gap-2">
            {s.can.cancel ? (
              <Button variant="tertiary" onClick={() => setAction('cancel')}>
                {t('cancel')}
              </Button>
            ) : null}
            {s.can.resolve ? (
              <Button onClick={() => setAction('resolve')}>{t('resolve')}</Button>
            ) : null}
            {s.can.credit ? (
              <Button variant="primary" onClick={() => setAction('credit')}>
                {t('credit')}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {settlement.error ? (
        <LoadError error={settlement.error} retry={settlement.refetch} />
      ) : !s ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <SettlementBadges s={s} />
            <span className="text-ink-3 text-xs">
              {format.day(s.settledOn)} · {t(`sources.${s.source}`)}
              {s.reference ? ` · ${s.reference}` : ''} · {s.createdBy?.name ?? ''}
            </span>
          </div>
          {s.note ? <p className="text-ink-2">{s.note}</p> : null}
          {s.differenceStatus === 'pending' ? (
            <Banner tone="danger">
              {t('differencePending', { amount: money(s.difference), issues: s.issues })}
            </Banner>
          ) : null}
          {s.differenceNote ? (
            <p className="text-ink-3 text-xs">{t('resolvedNote', { note: s.differenceNote })}</p>
          ) : null}
          <dl className="border-line grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border p-3">
            <dt className="text-ink-2">{t('fields.gross')}</dt>
            <dd className="text-right tabular-nums">{money(s.gross)}</dd>
            <dt className="text-ink-2">{t('fields.fees')}</dt>
            <dd className="text-right tabular-nums">{money(s.fees)}</dd>
            <dt className="text-ink-2">{t('fields.financialCosts')}</dt>
            <dd className="text-right tabular-nums">{money(s.financialCosts)}</dd>
            <dt className="text-ink-2">{t('fields.withholdings')}</dt>
            <dd className="text-right tabular-nums">{money(s.withholdings)}</dd>
            <dt className="text-ink-2">{t('fields.adjustments')}</dt>
            <dd className="text-right tabular-nums">{money(s.adjustments)}</dd>
            <dt className="font-semibold">{t('fields.net')}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(s.net)}</dd>
            <dt className="text-ink-2">{t('fields.expectedNet')}</dt>
            <dd className="text-right tabular-nums">{money(s.expectedNet)}</dd>
            <dt className="text-ink-2">{t('fields.difference')}</dt>
            <dd
              className={`text-right tabular-nums ${Number(s.difference) ? 'text-danger' : 'text-ok'}`}
            >
              {money(s.difference)}
            </dd>
            <dt className="text-ink-2">{t('fields.credited')}</dt>
            <dd className="text-right tabular-nums">{money(s.creditedAmount)}</dd>
            <dt className="text-ink-2">{t('fields.pendingCredit')}</dt>
            <dd className="text-right tabular-nums">{money(s.pendingCredit)}</dd>
          </dl>
          {s.credits.length ? (
            <section>
              <h3 className="mb-2 font-semibold">{t('credits')}</h3>
              <ul className="flex flex-col gap-1">
                {s.credits.map((c) => (
                  <li key={c.id} className="border-line flex justify-between border-b py-1">
                    <span>
                      {format.day(c.creditedOn)}
                      {c.reference ? ` · ${c.reference}` : ''}
                      <span className="text-ink-3 block text-xs">
                        {c.createdBy?.name ?? ''}
                        {c.note ? ` · ${c.note}` : ''}
                      </span>
                    </span>
                    <span className="tabular-nums">{money(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <h3 className="mb-2 font-semibold">{t('lines', { count: s.lines.length })}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('lines', { count: s.lines.length })}</caption>
                <thead className="text-ink-3 text-left text-xs">
                  <tr>
                    <th className="py-1 pr-2 font-medium">{tp('fields.number')}</th>
                    <th className="py-1 pr-2 font-medium">{t('fields.reference')}</th>
                    <th className="py-1 pr-2 text-right font-medium">{t('fields.gross')}</th>
                    <th className="py-1 pr-2 text-right font-medium">{t('fields.net')}</th>
                    <th className="py-1 pr-2 text-right font-medium">{t('fields.expectedNet')}</th>
                    <th className="py-1 font-medium">{t('fields.match')}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.lines.map((l) => (
                    <tr key={l.id} className="border-line border-t">
                      <td className="py-1 pr-2 tabular-nums">{l.payment?.number ?? '—'}</td>
                      <td className="py-1 pr-2">
                        {l.reference ?? ''}
                        {l.occurredOn ? (
                          <span className="text-ink-3 block text-xs">
                            {format.day(l.occurredOn)}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(l.gross)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(l.net)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">
                        {l.expectedNet ? money(l.expectedNet) : '—'}
                      </td>
                      <td className="py-1">
                        <Badge tone={MATCH_TONE[l.match]}>{t(`match.${l.match}`)}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {s && action ? (
        <SettlementAction settlement={s} action={action} onClose={() => setAction(null)} />
      ) : null}
    </Drawer>
  );
}

function SettlementAction({
  settlement,
  action,
  onClose,
}: {
  settlement: SettlementDto;
  action: 'credit' | 'resolve' | 'cancel';
  onClose: () => void;
}) {
  const t = useTranslations('payments.settlements');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const { errorOf, fromApi } = useFormErrors();
  const providers = useProviders();
  const [creditedOn, setCreditedOn] = useState(today());
  const [value, setValue] = useState(settlement.pendingCredit);
  const [account, setAccount] = useState<string | null>(null);
  const accountId =
    account ?? providers.data?.find((p) => p.id === settlement.provider.id)?.account?.id ?? '';
  const [reference, setReference] = useState('');
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<SettlementDto>(
        `payments/settlements/${settlement.id}/${action === 'credit' ? 'credits' : action}`,
        {
          method: 'POST',
          body:
            action === 'credit'
              ? {
                  accountId: accountId || null,
                  creditedOn,
                  amount: decimalField(value, 2) ?? value,
                  reference: reference.trim() || null,
                  note: text.trim() || null,
                  version: settlement.version,
                }
              : action === 'resolve'
                ? { note: text.trim(), version: settlement.version }
                : { reason: text.trim(), version: settlement.version },
        },
      ),
    onSuccess: (s) => {
      queryClient.setQueryData(['payments', 'settlement', s.id], s);
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast({ title: t(`done.${action}`) });
      onClose();
    },
    onError: action === 'credit' ? fromApi : showError,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t(`${action}Title`, { number: settlement.number })}
      description={t(`${action}Hint`)}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.close')}</Button>
          <Button
            variant={action === 'cancel' ? 'danger' : 'primary'}
            disabled={action === 'credit' ? !value.trim() : !text.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t(action)}
          </Button>
        </>
      }
    >
      {action === 'credit' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.creditedOn')} required error={errorOf('creditedOn')}>
            <Input type="date" value={creditedOn} onChange={(e) => setCreditedOn(e.target.value)} />
          </Field>
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field
            label={t('fields.account')}
            hint={t('accountHint')}
            className="sm:col-span-2"
            error={errorOf('accountId')}
          >
            <AccountSelect
              label={t('fields.account')}
              emptyLabel={t('noAccount')}
              currency={settlement.currency}
              value={accountId}
              onChange={setAccount}
            />
          </Field>
          <Field label={t('fields.reference')} className="sm:col-span-2">
            <Input
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field label={t('fields.note')} className="sm:col-span-2">
            <Input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Field label={t(action === 'resolve' ? 'fields.resolution' : 'fields.reason')} required>
          <Textarea
            rows={3}
            value={text}
            maxLength={action === 'resolve' ? 500 : 300}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      )}
    </Dialog>
  );
}
