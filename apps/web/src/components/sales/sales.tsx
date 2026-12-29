'use client';

import {
  DeliveryStatus,
  SalePaymentStatus,
  type DeliveryMode,
  type QuoteSale,
  type SaleDto,
  type SalePage,
  type SaleRow,
} from '@commerce/contracts';
import {
  Banner,
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Plus, ReceiptText, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { Attachments } from '@/components/attachments';
import { ReceiptDialog } from '../pos/pos';
import { CheckoutDialog } from './checkout';
import {
  CustomerPicker,
  defaultWarehouse,
  DeliveryBadge,
  draftKey,
  FiscalBadge,
  newPayment,
  num,
  OriginBadge,
  paymentInputs,
  paymentsSum,
  PaymentsEditor,
  PaymentStatusBadge,
  RegisterSelect,
  SaleItemCell,
  SalePaymentBadge,
  SaleStatusBadge,
  SaleTotalsBlock,
  SalesWarehouseSelect,
  SellablePicker,
  sellableLabel,
  useFiscalName,
  useOpenRegister,
  useQuote,
  useSalesRefresh,
  useSalesWarehouses,
  type PaymentDraft,
  type PickedCustomer,
} from './common';
import { ReturnDialog } from './returns';

type View = 'sales' | 'orders';

function SaleList({ view }: { view: View }) {
  const t = useTranslations('sales');
  const { can } = useSession();
  const format = useFormat();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 250);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [paymentStatus, setPaymentStatus] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(params.get('open'));
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: [
      'sales',
      'list',
      { view, query, customer: customer?.id, paymentStatus, deliveryStatus, from, to },
    ],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50', view });
      if (query) p.set('q', query);
      if (customer) p.set('customerId', customer.id);
      if (paymentStatus) p.set('paymentStatus', paymentStatus);
      if (deliveryStatus) p.set('deliveryStatus', deliveryStatus);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<SalePage>(`sales?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<SaleRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{s.number ?? s.orderNumber}</span>
            <span className="text-ink-3 text-xs">
              {format.dateTime(s.confirmedAt ?? s.createdAt)}
              {s.number && s.orderNumber ? ` · ${s.orderNumber}` : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'customer',
        header: t('fields.customer'),
        meta: { label: t('fields.customer') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span>{s.customer?.name ?? t('finalConsumer')}</span>
            <span className="text-ink-3 text-xs">
              {s.branch.name} · {s.createdBy?.name ?? ''}
            </span>
          </span>
        ),
      },
      {
        id: 'total',
        header: t('totals.total'),
        meta: { label: t('totals.total'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="tabular-nums">{format.money(s.total, s.currency)}</span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-wrap gap-1">
            <SaleStatusBadge status={s.status} order={!!s.orderNumber} />
            {s.origin ? <OriginBadge origin={s.origin} /> : null}
            {s.status === 'confirmed' ? <SalePaymentBadge status={s.paymentStatus} /> : null}
            {s.status === 'confirmed' && s.deliveryMode !== 'immediate' ? (
              <DeliveryBadge status={s.deliveryStatus} />
            ) : null}
            {s.fiscalStatus ? <FiscalBadge status={s.fiscalStatus} /> : null}
          </span>
        ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t(`${view}.title`)}
        description={t(`${view}.description`)}
        actions={
          view === 'orders' && can('sales.create') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('orders.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          className="w-48"
          aria-label={t('search')}
          placeholder={t('search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="w-64">
          <CustomerPicker value={customer} onChange={setCustomer} placeholder={t('allCustomers')} />
        </div>
        {view === 'sales' ? (
          <>
            <Select
              className="w-44"
              aria-label={t('fields.paymentStatus')}
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
            >
              <option value="">{t('allPaymentStatuses')}</option>
              {SalePaymentStatus.options.map((s) => (
                <option key={s} value={s}>
                  {t(`paymentStatus.${s}`)}
                </option>
              ))}
            </Select>
            <Select
              className="w-44"
              aria-label={t('fields.deliveryStatus')}
              value={deliveryStatus}
              onChange={(e) => setDeliveryStatus(e.target.value)}
            >
              <option value="">{t('allDeliveryStatuses')}</option>
              {DeliveryStatus.options.map((s) => (
                <option key={s} value={s}>
                  {t(`deliveryStatus.${s}`)}
                </option>
              ))}
            </Select>
          </>
        ) : null}
        <Input
          type="date"
          className="w-40"
          aria-label={t('from')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          type="date"
          className="w-40"
          aria-label={t('to')}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t(`${view}.title`)}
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
              icon={view === 'orders' ? ClipboardList : ReceiptText}
              title={t(`${view}.empty`)}
              description={t(`${view}.emptyBody`)}
            />
          }
        />
      )}
      {creating ? (
        <OrderDialog
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <SaleDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export const SalesPage = () => <SaleList view="sales" />;
export const OrdersPage = () => <SaleList view="orders" />;

// ── Pedido ───────────────────────────────────────────────────
interface OrderLine {
  key: string;
  presentationId: string;
  label: string;
  quantity: string;
  discountPercent: string;
}

/** Alta o edición de un pedido: no descuenta stock; puede reservarlo según la configuración. */
export function OrderDialog({
  sale,
  onClose,
  onSaved,
}: {
  sale?: SaleDto;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations('sales');
  const tc = useTranslations();
  const { can } = useSession();
  const { locale } = useFormat();
  const format = useFormat();
  const { active } = useActiveBranch();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const warehouses = useSalesWarehouses();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    sale?.customer ? { id: sale.customer.id, name: sale.customer.name } : null,
  );
  const [warehouseId, setWarehouseId] = useState<string | null>(sale?.warehouse.id ?? null);
  const [mode, setMode] = useState<DeliveryMode>(
    sale?.deliveryMode === 'delivery' ? 'delivery' : 'pickup',
  );
  const [address, setAddress] = useState(sale?.deliveryAddress ?? '');
  const [deliveryOn, setDeliveryOn] = useState(sale?.deliveryOn ?? '');
  const [note, setNote] = useState(sale?.note ?? '');
  const [discount, setDiscount] = useState(
    editableDecimal(sale?.globalDiscountPercent ?? '0', locale),
  );
  const [lines, setLines] = useState<OrderLine[]>(
    sale?.lines.map((l) => ({
      key: l.id,
      presentationId: l.item.presentationId,
      label: sellableLabel(l.item),
      quantity: editableDecimal(l.quantity, locale),
      discountPercent: editableDecimal(l.discountPercent, locale),
    })) ?? [],
  );
  const warehouse = warehouseId ?? defaultWarehouse(warehouses.data, active?.id)?.id ?? null;
  const pricing: QuoteSale | null = warehouse
    ? {
        warehouseId: warehouse,
        channel: 'store',
        customerId: customer?.id ?? null,
        currency: null,
        globalDiscountPercent: decimalField(discount) ?? '0',
        lines: lines.map((l) => ({
          presentationId: l.presentationId,
          quantity: decimalField(l.quantity) ?? '0',
          unitPrice: null,
          discountPercent: decimalField(l.discountPercent) ?? '0',
          lotId: null,
          serials: [],
        })),
      }
    : null;
  const quote = useQuote(pricing);
  const q = quote.data?.lines.length === lines.length ? quote.data : null;
  const body = () => ({
    ...pricing!,
    deliveryMode: mode,
    deliveryAddress: mode === 'delivery' ? address.trim() || null : null,
    deliveryOn: deliveryOn || null,
    note: note.trim() || null,
  });
  const save = useMutation({
    mutationFn: () =>
      sale
        ? api<SaleDto>(`sales/${sale.id}`, {
            method: 'PATCH',
            body: { ...body(), version: sale.version },
          })
        : api<SaleDto>('sales', {
            method: 'POST',
            body: { ...body(), kind: 'order', heldLabel: null, idempotencyKey },
          }),
    onSuccess: (d) => {
      queryClient.setQueryData(['sales', 'detail', d.id], d);
      refresh();
      toast({
        title: sale ? tc('common.saved') : t('orders.created', { number: d.orderNumber ?? '' }),
      });
      onSaved(d.id);
    },
    onError: fromApi,
  });
  const set = (i: number, patch: Partial<OrderLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <Dialog
      open
      size="wizard"
      dirty={lines.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={sale ? t('orders.editTitle', { number: sale.orderNumber ?? '' }) : t('orders.new')}
      description={t('orders.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!lines.length || !pricing}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {sale ? tc('common.save') : t('orders.create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('fields.customer')} className="sm:col-span-2" error={errorOf('customerId')}>
          <CustomerPicker
            value={customer}
            onChange={setCustomer}
            placeholder={t('finalConsumer')}
          />
        </Field>
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <SalesWarehouseSelect value={warehouse} onChange={setWarehouseId} />
        </Field>
        <Field label={t('checkout.deliveryMode')} className="sm:col-span-3">
          <Segmented
            label={t('checkout.deliveryMode')}
            value={mode}
            onChange={setMode}
            options={(['pickup', 'delivery'] as const).map((m) => ({
              value: m,
              label: t(`checkout.modes.${m}`),
            }))}
          />
        </Field>
        {mode === 'delivery' ? (
          <Field
            label={t('checkout.address')}
            className="sm:col-span-2"
            error={errorOf('deliveryAddress')}
          >
            <Input value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        ) : null}
        <Field label={t('checkout.deliveryOn')} error={errorOf('deliveryOn')}>
          <Input type="date" value={deliveryOn} onChange={(e) => setDeliveryOn(e.target.value)} />
        </Field>
        {can('sales.discount') ? (
          <Field label={t('fields.globalDiscount')} error={errorOf('globalDiscountPercent')}>
            <Input
              value={discount}
              inputMode="decimal"
              className="w-28"
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Field>
        ) : null}
        <Field label={t('fields.note')} className="sm:col-span-3">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {lines.map((l, i) => {
          const ql = q?.lines[i];
          return (
            <div
              key={l.key}
              className="border-line grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_7rem_7rem_8rem_auto]"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{l.label}</p>
                <p className="text-ink-3 text-xs">
                  {ql?.unitPrice ? format.money(ql.unitPrice, q!.currency) : ''}
                  {ql?.warnings.length
                    ? ` · ${ql.warnings.map((w) => t(`warnings.${w}`)).join(', ')}`
                    : ''}
                  {ql?.available !== null && ql?.available !== undefined
                    ? ` · ${t('available', { qty: format.number(Number(ql.available)) })}`
                    : ''}
                </p>
              </div>
              <Field label={t('fields.quantity')} error={errorOf(`lines.${i}.quantity`)}>
                <Input
                  value={l.quantity}
                  inputMode="decimal"
                  onChange={(e) => set(i, { quantity: e.target.value })}
                />
              </Field>
              {can('sales.discount') ? (
                <Field label={t('fields.discount')} error={errorOf(`lines.${i}.discountPercent`)}>
                  <Input
                    value={l.discountPercent}
                    inputMode="decimal"
                    onChange={(e) => set(i, { discountPercent: e.target.value })}
                  />
                </Field>
              ) : (
                <span />
              )}
              <span className="pb-2 text-right tabular-nums">
                {ql ? format.money(ql.total, q!.currency) : ''}
              </span>
              <IconButton
                icon={X}
                size="sm"
                label={tc('ui.remove')}
                onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              />
            </div>
          );
        })}
        <SellablePicker
          onPick={(s) =>
            setLines((ls) => [
              ...ls,
              {
                key: draftKey(),
                presentationId: s.presentationId,
                label: sellableLabel(s),
                quantity: '1',
                discountPercent: '0',
              },
            ])
          }
        />
        {q ? (
          <div className="ml-auto w-full max-w-72">
            <SaleTotalsBlock totals={q.totals} currency={q.currency} />
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

// ── Detalle ──────────────────────────────────────────────────
type Action = 'checkout' | 'pay' | 'deliver' | 'cancel' | 'return' | 'edit';

export function SaleDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('sales');
  const tp = useTranslations('payments');
  const format = useFormat();
  const { can } = useSession();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const fiscalName = useFiscalName();
  const [action, setAction] = useState<Action | null>(null);
  const [receipt, setReceipt] = useState<{ sale: SaleDto; change: number } | null>(null);
  const sale = useQuery({
    queryKey: ['sales', 'detail', id],
    queryFn: () => api<SaleDto>(`sales/${id}`),
  });
  const s = sale.data;
  const retry = useMutation({
    mutationFn: () => api(`fiscal/documents/${s!.fiscal!.id}/retry`, { method: 'POST', body: {} }),
    onSuccess: () => {
      refresh();
      toast({ title: t('fiscalRetried') });
    },
    onError: showError,
  });
  const money = (v: string) => format.money(v, s!.currency);
  return (
    <Drawer
      open
      width={760}
      onOpenChange={(v) => !v && onClose()}
      title={
        s
          ? `${s.number ?? s.orderNumber ?? t('held')} · ${s.customer?.name ?? t('finalConsumer')}`
          : t('sales.title')
      }
      footer={
        s ? (
          <>
            {s.can.cancel ? (
              <Button onClick={() => setAction('cancel')}>{t('actions.cancel')}</Button>
            ) : null}
            {s.can.edit && s.orderNumber ? (
              <Button onClick={() => setAction('edit')}>{t('actions.edit')}</Button>
            ) : null}
            {s.can.return ? (
              <Button onClick={() => setAction('return')}>{t('actions.return')}</Button>
            ) : null}
            {s.can.deliver ? (
              <Button onClick={() => setAction('deliver')}>{t('actions.deliver')}</Button>
            ) : null}
            {s.can.pay ? (
              <Button variant="primary" onClick={() => setAction('pay')}>
                {t('actions.pay')}
              </Button>
            ) : null}
            {s.can.checkout && s.orderNumber ? (
              <Button variant="primary" onClick={() => setAction('checkout')}>
                {t('actions.checkout')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {sale.error ? (
        <LoadError error={sale.error} retry={sale.refetch} />
      ) : !s ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <SaleStatusBadge status={s.status} order={!!s.orderNumber} />
            {s.origin ? <OriginBadge origin={s.origin} /> : null}
            {s.status === 'confirmed' ? <SalePaymentBadge status={s.paymentStatus} /> : null}
            {s.status === 'confirmed' && s.deliveryMode !== 'immediate' ? (
              <DeliveryBadge status={s.deliveryStatus} />
            ) : null}
            <span className="text-ink-3 text-xs">
              {[
                s.warehouse.name,
                s.branch.name,
                t(`checkout.modes.${s.deliveryMode}`),
                s.createdBy?.name,
                format.dateTime(s.confirmedAt ?? s.createdAt),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          {s.cancelReason ? (
            <Banner tone="warn">{t('cancelledReason', { reason: s.cancelReason })}</Banner>
          ) : null}
          {s.reserved && s.status === 'draft' ? (
            <Banner tone="info">{t('orders.reserved')}</Banner>
          ) : null}
          {s.exchangeOf ? (
            <p className="text-ink-2">{t('exchangeOf', { number: s.exchangeOf.number })}</p>
          ) : null}
          {s.deliveryAddress || s.deliveryOn ? (
            <p className="text-ink-2">
              {[s.deliveryAddress, s.deliveryOn ? format.day(s.deliveryOn) : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
          {s.note ? <p className="text-ink-2">{s.note}</p> : null}
          <ul className="flex flex-col gap-2">
            {s.lines.map((l) => (
              <li key={l.id} className="border-line flex items-start gap-3 rounded-md border p-2.5">
                <div className="min-w-0 flex-1">
                  <SaleItemCell
                    item={l.item}
                    extra={l.lot ? t('lot', { code: l.lot.code }) : null}
                  />
                  <p className="text-ink-3 text-xs">
                    {format.number(Number(l.quantity))} × {money(l.unitPrice)}
                    {Number(l.discountPercent) ? ` − ${l.discountPercent} %` : ''}
                    {l.promotions.length ? ` · ${l.promotions.map((p) => p.name).join(', ')}` : ''}
                    {l.priceOverridden ? ` · ${t('priceOverridden')}` : ''}
                  </p>
                  {l.serials.length ? (
                    <p className="text-ink-3 text-xs">{l.serials.join(', ')}</p>
                  ) : null}
                </div>
                <dl className="grid grid-cols-2 gap-x-3 text-right text-xs">
                  <dt className="text-ink-3">{t('totals.total')}</dt>
                  <dd className="tabular-nums">{money(l.total)}</dd>
                  {s.status === 'confirmed' && s.deliveryMode !== 'immediate' ? (
                    <>
                      <dt className="text-ink-3">{t('delivered')}</dt>
                      <dd className="tabular-nums">{format.number(Number(l.deliveredQuantity))}</dd>
                    </>
                  ) : null}
                  {Number(l.returnedQuantity) ? (
                    <>
                      <dt className="text-ink-3">{t('returned')}</dt>
                      <dd className="tabular-nums">{format.number(Number(l.returnedQuantity))}</dd>
                    </>
                  ) : null}
                </dl>
              </li>
            ))}
          </ul>
          <div className="grid gap-4 sm:grid-cols-2">
            <dl className="grid grid-cols-2 gap-1 text-sm">
              {s.status === 'confirmed' ? (
                <>
                  <dt className="text-ink-2">{t('paid')}</dt>
                  <dd className="text-right tabular-nums">{money(s.paidAmount)}</dd>
                  {Number(s.pendingAmount) ? (
                    <>
                      <dt className="text-ink-2">{t('pendingVerification')}</dt>
                      <dd className="text-right tabular-nums">{money(s.pendingAmount)}</dd>
                    </>
                  ) : null}
                  {Number(s.creditAmount) ? (
                    <>
                      <dt className="text-ink-2">{t('toAccount')}</dt>
                      <dd className="text-right tabular-nums">{money(s.creditAmount)}</dd>
                    </>
                  ) : null}
                  {Number(s.returnedAmount) ? (
                    <>
                      <dt className="text-ink-2">{t('returnedAmount')}</dt>
                      <dd className="text-right tabular-nums">{money(s.returnedAmount)}</dd>
                    </>
                  ) : null}
                  <dt className="font-semibold">{t('balanceDue')}</dt>
                  <dd className="text-right font-semibold tabular-nums">{money(s.balanceDue)}</dd>
                </>
              ) : null}
            </dl>
            <SaleTotalsBlock totals={s.totals} currency={s.currency} />
          </div>
          {s.fiscal ? (
            <div className="border-line flex flex-wrap items-center gap-2 rounded-md border p-3">
              <FiscalBadge status={s.fiscal.status} />
              <span className="font-medium">{fiscalName(s.fiscal)}</span>
              <span className="text-ink-3 text-xs">
                {s.fiscal.cae
                  ? t('cae', {
                      cae: s.fiscal.cae,
                      date: s.fiscal.caeDueOn ? format.day(s.fiscal.caeDueOn) : '',
                    })
                  : (s.fiscal.lastError ?? '')}
                {s.fiscal.environment !== 'production'
                  ? ` · ${t(`fiscalEnv.${s.fiscal.environment}`)}`
                  : ''}
              </span>
              {s.fiscal.status !== 'authorized' && can('sales.create') ? (
                <Button
                  className="ml-auto"
                  loading={retry.isPending}
                  onClick={() => retry.mutate()}
                >
                  {t('fiscalRetry')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {s.payments.length ? (
            <section>
              <h3 className="mb-1 font-semibold">{t('payments')}</h3>
              <ul className="flex flex-col gap-1">
                {s.payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-2">
                    <span className="tabular-nums">{p.number}</span>
                    <span>
                      {p.direction === 'refund' ? `${tp('directions.refund')} · ` : ''}
                      {tp(`methods.${p.method}`)}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </span>
                    <PaymentStatusBadge status={p.status} />
                    <span className="text-ink-3 text-xs">{format.dateTime(p.createdAt)}</span>
                    <span className="ml-auto tabular-nums">{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {s.deliveries.length ? (
            <section>
              <h3 className="mb-1 font-semibold">{t('deliveries')}</h3>
              <ul className="flex flex-col gap-1">
                {s.deliveries.map((d) => (
                  <li key={d.id} className="text-ink-2">
                    <span className="text-ink tabular-nums">{d.number}</span> ·{' '}
                    {format.dateTime(d.createdAt)} · {d.createdBy?.name ?? ''} ·{' '}
                    {t('units', { count: d.lines.reduce((a, l) => a + Number(l.quantity), 0) })}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {s.returns.length ? (
            <section>
              <h3 className="mb-1 font-semibold">{t('returnsTitle')}</h3>
              <ul className="flex flex-col gap-1">
                {s.returns.map((r) => (
                  <li key={r.id} className="text-ink-2">
                    <span className="text-ink tabular-nums">{r.number}</span> ·{' '}
                    {format.dateTime(r.createdAt)} · {t(`refundModes.${r.refundMode}`)} ·{' '}
                    {money(r.amount)}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <Attachments ownerType="sale" ownerId={s.id} canUpload={s.status !== 'cancelled'} />
        </div>
      )}
      {s && action === 'edit' ? (
        <OrderDialog sale={s} onClose={() => setAction(null)} onSaved={() => setAction(null)} />
      ) : null}
      {s && action === 'checkout' ? (
        <OrderCheckout
          sale={s}
          onClose={() => setAction(null)}
          onDone={(d, change) => {
            setAction(null);
            setReceipt({ sale: d, change });
          }}
        />
      ) : null}
      {s && action === 'pay' ? <PayDialog sale={s} onClose={() => setAction(null)} /> : null}
      {s && action === 'deliver' ? (
        <DeliverDialog sale={s} onClose={() => setAction(null)} />
      ) : null}
      {s && action === 'cancel' ? <CancelDialog sale={s} onClose={() => setAction(null)} /> : null}
      {s && action === 'return' ? <ReturnDialog sale={s} onClose={() => setAction(null)} /> : null}
      {receipt ? <ReceiptDialog {...receipt} onClose={() => setReceipt(null)} /> : null}
    </Drawer>
  );
}

/** Confirma un pedido: se vuelve a cotizar y se cobra con el mismo diálogo del POS. */
function OrderCheckout({
  sale,
  onClose,
  onDone,
}: {
  sale: SaleDto;
  onClose: () => void;
  onDone: (s: SaleDto, change: number) => void;
}) {
  const queryClient = useQueryClient();
  const refresh = useSalesRefresh();
  const register = useOpenRegister(sale.branch.id);
  const pricing: QuoteSale = {
    warehouseId: sale.warehouse.id,
    channel: sale.channel,
    customerId: sale.customer?.id ?? null,
    currency: sale.currency,
    globalDiscountPercent: sale.globalDiscountPercent,
    lines: sale.lines.map((l) => ({
      presentationId: l.item.presentationId,
      quantity: l.quantity,
      unitPrice: l.priceOverridden ? l.unitPrice : null,
      discountPercent: l.discountPercent,
      lotId: l.lot?.id ?? null,
      serials: l.serials,
    })),
  };
  const quote = useQuote(pricing);
  if (!quote.data) return null;
  return (
    <CheckoutDialog
      pricing={pricing}
      quote={quote.data}
      sale={{ id: sale.id, version: sale.version }}
      registerId={register.open?.id ?? null}
      defaultMode={sale.deliveryMode}
      initialDelivery={{ address: sale.deliveryAddress, on: sale.deliveryOn }}
      onClose={onClose}
      onPriceChanged={() => void quote.refetch()}
      onDone={(d, change) => {
        queryClient.setQueryData(['sales', 'detail', d.id], d);
        refresh();
        onDone(d, change);
      }}
    />
  );
}

/** Cobro posterior del saldo de una venta confirmada. */
function PayDialog({ sale, onClose }: { sale: SaleDto; onClose: () => void }) {
  const t = useTranslations('sales');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const register = useOpenRegister(sale.branch.id);
  const [registerId, setRegisterId] = useState<string | null>(register.open?.id ?? null);
  const due = Number(sale.balanceDue);
  const [key] = useState(() => crypto.randomUUID());
  const [payments, setPayments] = useState<PaymentDraft[]>([
    newPayment(registerId ? 'cash' : 'transfer', due.toFixed(2)),
  ]);
  const [toAccount, setToAccount] = useState('');
  const pay = useMutation({
    mutationFn: () =>
      api<SaleDto>(`sales/${sale.id}/payments`, {
        method: 'POST',
        body: {
          payments: paymentInputs(payments),
          toAccount: num(toAccount) > 0 ? (decimalField(toAccount, 2) ?? toAccount) : '0',
          registerId,
          idempotencyKey: key,
        },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['sales', 'detail', d.id], d);
      refresh();
      toast({ title: t('paidDone') });
      onClose();
    },
    onError: fromApi,
  });
  const covered = paymentsSum(payments) + num(toAccount);
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('payTitle', { number: sale.number ?? '', amount: format.money(due, sale.currency) })}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={covered <= 0}
            loading={pay.isPending}
            onClick={() => pay.mutate()}
          >
            {t('actions.pay')}
          </Button>
        </>
      }
    >
      <Field label={tc('cash.fields.register')} className="mb-3" error={errorOf('registerId')}>
        <RegisterSelect value={registerId} onChange={setRegisterId} branchId={sale.branch.id} />
      </Field>
      <PaymentsEditor
        value={payments}
        onChange={setPayments}
        currency={sale.currency}
        remaining={due - covered}
        errorOf={errorOf}
      />
      {sale.customer ? (
        <Field label={t('toAccount')} className="mt-3" error={errorOf('toAccount')}>
          <Input
            value={toAccount}
            inputMode="decimal"
            className="w-40"
            onChange={(e) => setToAccount(e.target.value)}
          />
        </Field>
      ) : null}
    </Dialog>
  );
}

/** Entrega o retiro total o parcial: descuenta stock y consume la reserva. */
function DeliverDialog({ sale, onClose }: { sale: SaleDto; onClose: () => void }) {
  const t = useTranslations('sales');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [key] = useState(() => crypto.randomUUID());
  const pending = sale.lines.filter((l) => Number(l.pendingDelivery) > 0);
  const [qty, setQty] = useState<Record<string, string>>(
    Object.fromEntries(
      pending.map((l) => [l.id, editableDecimal(l.pendingDelivery, format.locale)]),
    ),
  );
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const chosen = pending.filter((l) => num(qty[l.id] ?? '', 4) > 0);
  const deliver = useMutation({
    mutationFn: () =>
      api<SaleDto>(`sales/${sale.id}/deliveries`, {
        method: 'POST',
        body: {
          lines: chosen.map((l) => ({
            lineId: l.id,
            quantity: decimalField(qty[l.id] ?? '') ?? qty[l.id],
            lotId: l.lot?.id ?? null,
            serials: (serials[l.id] ?? '')
              .split(/[\s,;]+/)
              .map((x) => x.trim())
              .filter(Boolean),
          })),
          note: note.trim() || null,
          idempotencyKey: key,
        },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['sales', 'detail', d.id], d);
      refresh();
      toast({ title: t('deliveredDone') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('deliverTitle', { number: sale.number ?? '' })}
      description={t('deliverHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!chosen.length}
            loading={deliver.isPending}
            onClick={() => deliver.mutate()}
          >
            {t('actions.deliver')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {pending.map((l) => {
          const i = chosen.findIndex((c) => c.id === l.id);
          return (
            <div
              key={l.id}
              className="border-line grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_8rem]"
            >
              <div className="min-w-0">
                <SaleItemCell
                  item={l.item}
                  extra={t('pendingQty', { qty: format.number(Number(l.pendingDelivery)) })}
                />
              </div>
              <Field
                label={t('fields.quantity')}
                error={i >= 0 ? errorOf(`lines.${i}.quantity`) : undefined}
              >
                <Input
                  value={qty[l.id] ?? ''}
                  inputMode="decimal"
                  onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))}
                />
              </Field>
              {l.item.tracksSerials ? (
                <Field
                  label={t('serials')}
                  hint={t('serialsHint')}
                  className="sm:col-span-2"
                  error={i >= 0 ? errorOf(`lines.${i}.serials`) : undefined}
                >
                  <Textarea
                    rows={2}
                    value={serials[l.id] ?? ''}
                    onChange={(e) => setSerials((x) => ({ ...x, [l.id]: e.target.value }))}
                  />
                </Field>
              ) : null}
            </div>
          );
        })}
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function CancelDialog({ sale, onClose }: { sale: SaleDto; onClose: () => void }) {
  const t = useTranslations('sales');
  const tc = useTranslations();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () =>
      api<SaleDto>(`sales/${sale.id}/cancel`, {
        method: 'POST',
        body: { version: sale.version, reason: reason.trim() },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['sales', 'detail', d.id], d);
      refresh();
      toast({ title: t('cancelledDone') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('cancelTitle', { number: sale.number ?? sale.orderNumber ?? '' })}
      description={sale.status === 'confirmed' ? t('cancelConfirmedBody') : t('cancelDraftBody')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="danger"
            disabled={!reason.trim()}
            loading={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {t('actions.cancel')}
          </Button>
        </>
      }
    >
      <Field label={t('fields.reason')} required error={errorOf('reason')}>
        <Textarea
          rows={2}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}
