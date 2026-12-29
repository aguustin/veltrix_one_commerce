'use client';

import {
  RefundMode,
  SaleReturnReason,
  StockStatus,
  type SaleDto,
  type SaleReturnDto,
  type SaleReturnPage,
  type SaleReturnRow,
} from '@commerce/contracts';
import { proportionalAmount } from '@commerce/shared';
import {
  Banner,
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
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  FiscalBadge,
  newPayment,
  num,
  paymentInputs,
  PaymentsEditor,
  PaymentStatusBadge,
  RegisterSelect,
  SaleItemCell,
  useFiscalName,
  useOpenRegister,
  useSalesRefresh,
  type PaymentDraft,
} from './common';

export function ReturnsPage() {
  const t = useTranslations('sales');
  const format = useFormat();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 250);
  const [openExchange, setOpenExchange] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['sales', 'returns', { query, openExchange }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (query) p.set('q', query);
      if (openExchange) p.set('openExchange', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api<SaleReturnPage>(`sales/returns?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<SaleReturnRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{r.number}</span>
            <span className="text-ink-3 text-xs">{format.dateTime(r.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'sale',
        header: t('returns.sale'),
        meta: { label: t('returns.sale') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">{r.sale.number}</span>
            <span className="text-ink-3 text-xs">
              {[r.customer?.name, r.branch.name].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'reason',
        header: t('fields.reason'),
        meta: { label: t('fields.reason') },
        cell: ({ row: { original: r } }) => t(`returnReasons.${r.reason}`),
      },
      {
        id: 'mode',
        header: t('returns.refundMode'),
        meta: { label: t('returns.refundMode') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span>{t(`refundModes.${r.refundMode}`)}</span>
            {r.refundMode === 'exchange' ? (
              <span className="text-ink-3 text-xs">
                {r.exchangeSale
                  ? t('returns.usedIn', { number: r.exchangeSale.number })
                  : t('returns.unused')}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">{format.money(r.amount, r.currency)}</span>
        ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader title={t('returns.title')} description={t('returns.description')} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          className="w-48"
          aria-label={t('search')}
          placeholder={t('search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          className="w-56"
          aria-label={t('returns.refundMode')}
          value={openExchange ? 'open' : ''}
          onChange={(e) => setOpenExchange(e.target.value === 'open')}
        >
          <option value="">{t('returns.all')}</option>
          <option value="open">{t('returns.openExchange')}</option>
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('returns.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => setOpen(r.id)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Undo2}
              title={t('returns.empty')}
              description={t('returns.emptyBody')}
            />
          }
        />
      )}
      {open ? <ReturnDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/**
 * Devolución o cambio (02 §5): nunca modifica la venta original. El importe se calcula igual que la
 * API (proporcional a lo vendido; la última devolución de una línea toma el resto exacto).
 */
export function ReturnDialog({ sale, onClose }: { sale: SaleDto; onClose: () => void }) {
  const t = useTranslations('sales');
  const tc = useTranslations();
  const format = useFormat();
  const { can } = useSession();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const returnable = sale.lines.filter(
    (l) => Number(l.deliveredQuantity) > Number(l.returnedQuantity),
  );
  const [qty, setQty] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, StockStatus>>({});
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<SaleReturnReason>('changed_mind');
  const [note, setNote] = useState('');
  const modes = RefundMode.options.filter(
    (m) => (m !== 'account' || sale.customer) && (m !== 'payment' || can('payments.refund')),
  );
  const [mode, setMode] = useState<RefundMode>(modes.includes('payment') ? 'payment' : modes[0]!);
  const register = useOpenRegister(sale.branch.id);
  const [registerId, setRegisterId] = useState<string | null>(register.open?.id ?? null);
  const chosen = returnable.filter((l) => num(qty[l.id] ?? '', 4) > 0);
  const amount = chosen.reduce(
    (a, l) =>
      a +
      Number(
        proportionalAmount(
          l.total,
          l.quantity,
          decimalField(qty[l.id] ?? '') ?? '0',
          l.returnedAmount,
          l.returnedQuantity,
          sale.currency,
        ),
      ),
    0,
  );
  const [refunds, setRefunds] = useState<PaymentDraft[]>([]);
  const effectiveRefunds = refunds.length
    ? refunds
    : [newPayment(registerId ? 'cash' : 'transfer', amount.toFixed(2))];
  const create = useMutation({
    mutationFn: () =>
      api<SaleReturnDto>(`sales/${sale.id}/returns`, {
        method: 'POST',
        body: {
          lines: chosen.map((l) => ({
            lineId: l.id,
            quantity: decimalField(qty[l.id] ?? '') ?? qty[l.id],
            status: status[l.id] ?? 'sellable',
            serials: (serials[l.id] ?? '')
              .split(/[\s,;]+/)
              .map((x) => x.trim())
              .filter(Boolean),
          })),
          reason,
          note: note.trim() || null,
          refundMode: mode,
          refunds: mode === 'payment' ? paymentInputs(effectiveRefunds) : [],
          registerId: mode === 'payment' ? registerId : null,
          idempotencyKey: key,
        },
      }),
    onSuccess: (r) => {
      refresh();
      toast({
        title: t('returns.created', {
          number: r.number,
          amount: format.money(r.amount, r.currency),
        }),
        description: mode === 'exchange' ? t('returns.exchangeHint') : undefined,
      });
      onClose();
    },
    onError: (e) => {
      setKey(crypto.randomUUID());
      fromApi(e);
    },
  });
  return (
    <Dialog
      open
      size="wizard"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('returns.newTitle', { number: sale.number ?? '' })}
      description={t('returns.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!chosen.length}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            {t('returns.confirm', { amount: format.money(amount, sale.currency) })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {returnable.map((l) => {
          const i = chosen.findIndex((c) => c.id === l.id);
          const max = Number(l.deliveredQuantity) - Number(l.returnedQuantity);
          return (
            <div
              key={l.id}
              className="border-line grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_7rem_10rem]"
            >
              <SaleItemCell
                item={l.item}
                extra={t('returns.returnable', { qty: format.number(max) })}
              />
              <Field
                label={t('fields.quantity')}
                error={i >= 0 ? errorOf(`lines.${i}.quantity`) : undefined}
              >
                <Input
                  value={qty[l.id] ?? ''}
                  inputMode="decimal"
                  placeholder="0"
                  onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))}
                />
              </Field>
              <Field label={t('returns.stockStatus')}>
                <Select
                  value={status[l.id] ?? 'sellable'}
                  onChange={(e) =>
                    setStatus((x) => ({ ...x, [l.id]: e.target.value as StockStatus }))
                  }
                >
                  {StockStatus.options.map((s) => (
                    <option key={s} value={s}>
                      {t(`returns.stockStatuses.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              {l.item.tracksSerials && num(qty[l.id] ?? '', 4) > 0 ? (
                <Field
                  label={t('serials')}
                  hint={t('serialsHint')}
                  className="sm:col-span-3"
                  error={i >= 0 ? errorOf(`lines.${i}.serials`) : undefined}
                >
                  <Input
                    value={serials[l.id] ?? ''}
                    onChange={(e) => setSerials((x) => ({ ...x, [l.id]: e.target.value }))}
                  />
                </Field>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label={t('fields.reason')} required>
          <Select value={reason} onChange={(e) => setReason(e.target.value as SaleReturnReason)}>
            {SaleReturnReason.options.map((r) => (
              <option key={r} value={r}>
                {t(`returnReasons.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('returns.refundMode')} required error={errorOf('refundMode')}>
          <Select value={mode} onChange={(e) => setMode(e.target.value as RefundMode)}>
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(`refundModes.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-ink-3 text-xs sm:col-span-2">{t(`returns.modeHints.${mode}`)}</p>
        <Field label={t('fields.note')} className="sm:col-span-2">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {mode === 'payment' && chosen.length ? (
        <div className="mt-3 flex flex-col gap-2">
          <Field label={tc('cash.fields.register')} error={errorOf('registerId')}>
            <RegisterSelect value={registerId} onChange={setRegisterId} branchId={sale.branch.id} />
          </Field>
          <PaymentsEditor
            value={effectiveRefunds}
            onChange={setRefunds}
            currency={sale.currency}
            remaining={0}
            errorOf={errorOf}
            path="refunds"
            allowTendered={false}
          />
        </div>
      ) : null}
      {sale.fiscal?.status === 'authorized' ? (
        <div className="mt-3">
          <Banner tone="info">{t('returns.creditNote')}</Banner>
        </div>
      ) : null}
    </Dialog>
  );
}

export function ReturnDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('sales');
  const tp = useTranslations('payments');
  const format = useFormat();
  const fiscalName = useFiscalName();
  const ret = useQuery({
    queryKey: ['sales', 'return', id],
    queryFn: () => api<SaleReturnDto>(`sales/returns/${id}`),
  });
  const r = ret.data;
  return (
    <Drawer
      open
      width={640}
      onOpenChange={(v) => !v && onClose()}
      title={r ? `${r.number} · ${r.sale.number}` : t('returns.title')}
    >
      {ret.error ? (
        <LoadError error={ret.error} retry={ret.refetch} />
      ) : !r ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-ink-2">
            {[
              t(`returnReasons.${r.reason}`),
              t(`refundModes.${r.refundMode}`),
              r.customer?.name,
              r.warehouse.name,
              r.createdBy?.name,
              format.dateTime(r.createdAt),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {r.note ? <p className="text-ink-2">{r.note}</p> : null}
          {r.exchangeSale ? <p>{t('returns.usedIn', { number: r.exchangeSale.number })}</p> : null}
          <ul className="flex flex-col gap-2">
            {r.lines.map((l) => (
              <li
                key={l.saleLineId}
                className="border-line flex items-start gap-3 rounded-md border p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <SaleItemCell
                    item={l.item}
                    extra={l.status ? t(`returns.stockStatuses.${l.status}`) : null}
                  />
                  <p className="text-ink-3 text-xs">
                    {format.number(Number(l.quantity))}
                    {l.serials.length ? ` · ${l.serials.join(', ')}` : ''}
                  </p>
                </div>
                <span className="tabular-nums">{format.money(l.amount, r.currency)}</span>
              </li>
            ))}
          </ul>
          <p className="text-right font-semibold tabular-nums">
            {format.money(r.amount, r.currency)}
          </p>
          {r.payments.length ? (
            <ul className="flex flex-col gap-1">
              {r.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="tabular-nums">{p.number}</span>
                  <span>{tp(`methods.${p.method}`)}</span>
                  <PaymentStatusBadge status={p.status} />
                  <span className="ml-auto tabular-nums">{format.money(p.amount, r.currency)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {r.fiscal ? (
            <p className="flex items-center gap-2">
              <FiscalBadge status={r.fiscal.status} /> {fiscalName(r.fiscal)}
              {r.fiscal.cae ? ` · CAE ${r.fiscal.cae}` : ''}
            </p>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}
