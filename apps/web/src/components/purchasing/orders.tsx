'use client';

import {
  PurchaseOrderStatus,
  type IvaRate,
  type OrderDto,
  type OrderPage,
  type OrderRow,
  type PurchaseItem,
  type SupplierProductDto,
} from '@commerce/contracts';
import { lineAmounts } from '@commerce/shared';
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
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  amountLines,
  CurrencyFields,
  dec,
  IvaSelect,
  itemFromSellable,
  LiveTotals,
  OrderStatusBadge,
  PurchasablePicker,
  PurchaseItemCell,
  PurchaseWarehouseSelect,
  SupplierPicker,
  today,
  TotalsBlock,
  useBaseCurrency,
  usePurchasingRefresh,
  usePurchasingWarehouses,
} from './common';
import { ReceiveDialog } from './receipts';

export function OrdersPage() {
  const t = useTranslations('purchasing');
  const { can } = useSession();
  const format = useFormat();
  const [status, setStatus] = useState('');
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['purchasing', 'orders', { status, supplier: supplier?.id, q }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status === 'open') p.set('open', 'true');
      else if (status) p.set('status', status);
      if (supplier) p.set('supplierId', supplier.id);
      if (q.trim()) p.set('q', q.trim());
      if (pageParam) p.set('cursor', pageParam);
      return api<OrderPage>(`purchasing/orders?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{r.number}</span>
            <span className="text-ink-3 text-xs">{format.date(r.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'supplier',
        header: t('fields.supplier'),
        meta: { label: t('fields.supplier') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span>{r.supplier.name}</span>
            <span className="text-ink-3 text-xs">
              {r.warehouse.name} · {r.branch.name}
            </span>
          </span>
        ),
      },
      {
        id: 'expected',
        header: t('fields.expectedOn'),
        meta: { label: t('fields.expectedOn') },
        cell: ({ row: { original: r } }) => (r.expectedOn ? format.day(r.expectedOn) : ''),
      },
      {
        id: 'total',
        header: t('totals.total'),
        meta: { label: t('totals.total'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">{format.money(r.totals.total, r.currency)}</span>
        ),
      },
      {
        id: 'received',
        header: t('orders.receivedPercent'),
        meta: { label: t('orders.receivedPercent'), align: 'right' },
        cell: ({ row: { original: r } }) =>
          ['draft', 'pending_approval', 'cancelled'].includes(r.status) ? (
            ''
          ) : (
            <span className="tabular-nums">{format.percent(r.receivedPercent)}</span>
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => <OrderStatusBadge status={r.status} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('orders.title')}
        description={t('orders.description')}
        actions={
          can('purchasing.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('orders.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          className="w-48"
          aria-label={t('orders.search')}
          placeholder={t('orders.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="w-64">
          <SupplierPicker
            value={supplier?.id ?? null}
            selectedLabel={supplier?.name}
            onChange={setSupplier}
            placeholder={t('allSuppliers')}
          />
        </div>
        <Select
          className="w-52"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          <option value="open">{t('orders.openOnly')}</option>
          {PurchaseOrderStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`orderStatus.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('orders.title')}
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
              icon={ClipboardList}
              title={t('orders.empty')}
              description={t('orders.emptyBody')}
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
      {open ? <OrderDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

interface OrderLineDraft {
  key: string;
  item: PurchaseItem;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  ivaRate: IvaRate | null;
  supplierCode: string;
}

const lineKey = () => Math.random().toString(36).slice(2);

/** Alta o edición (en borrador) de una orden de compra. */
export function OrderDialog({
  order,
  preset,
  onClose,
  onSaved,
}: {
  order?: OrderDto;
  /** Orden nueva con proveedor (y su moneda) ya elegidos. */
  preset?: { supplier: { id: string; name: string }; currency: string | null };
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const { locale } = useFormat();
  const base = useBaseCurrency();
  const refresh = usePurchasingRefresh();
  const queryClient = useQueryClient();
  const warehouses = usePurchasingWarehouses();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(
    order ? order.supplier : (preset?.supplier ?? null),
  );
  const [warehouseId, setWarehouseId] = useState<string | null>(order?.warehouse.id ?? null);
  const [currency, setCurrency] = useState(order?.currency ?? preset?.currency ?? base ?? '');
  const [rate, setRate] = useState(editableDecimal(order?.exchangeRate ?? null, locale));
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? '');
  const [term, setTerm] = useState(order?.paymentTermDays?.toString() ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<OrderLineDraft[]>(
    order?.lines.map((l) => ({
      key: l.id,
      item: l.item,
      quantity: editableDecimal(l.quantity, locale),
      unitPrice: editableDecimal(l.unitPrice, locale),
      discountPercent: editableDecimal(l.discountPercent, locale),
      ivaRate: l.ivaRate,
      supplierCode: l.supplierCode ?? '',
    })) ?? [],
  );
  const catalog = useQuery({
    queryKey: ['purchasing', 'supplier-products', supplier?.id],
    queryFn: () =>
      api<{ items: SupplierProductDto[] }>(
        `purchasing/supplier-products?supplierId=${supplier!.id}`,
      ),
    enabled: !!supplier,
    select: (d) => d.items,
  });
  const effectiveWarehouse =
    warehouseId ?? warehouses.data?.find((w) => w.isActive && w.isDefault)?.id ?? null;
  const update = (i: number, patch: Partial<OrderLineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const body = () => ({
    supplierId: supplier?.id,
    warehouseId: effectiveWarehouse,
    currency,
    exchangeRate: currency !== base && rate.trim() ? dec(rate, 6) : null,
    expectedOn: expectedOn || null,
    paymentTermDays: term.trim() ? Number.parseInt(term, 10) : null,
    note: note.trim() || null,
    lines: lines.map((l) => ({
      presentationId: l.item.presentationId,
      quantity: dec(l.quantity),
      unitPrice: dec(l.unitPrice, 6),
      discountPercent: dec(l.discountPercent || '0'),
      ivaRate: l.ivaRate,
      supplierCode: l.supplierCode.trim() || null,
    })),
  });
  const save = useMutation({
    mutationFn: () =>
      order
        ? api<OrderDto>(`purchasing/orders/${order.id}`, {
            method: 'PATCH',
            body: { ...body(), version: order.version },
          })
        : api<OrderDto>('purchasing/orders', {
            method: 'POST',
            body: { ...body(), idempotencyKey },
          }),
    onSuccess: (d) => {
      queryClient.setQueryData(['purchasing', 'order', d.id], d);
      refresh();
      toast({ title: order ? tc('common.saved') : t('orders.created', { number: d.number }) });
      onSaved(d.id);
    },
    onError: fromApi,
  });
  const add = (item: PurchaseItem) => {
    const known = catalog.data?.find((c) => c.item.presentationId === item.presentationId);
    const price = known?.currency === currency ? (known.lastCost ?? known.cost) : null;
    setLines((ls) => [
      ...ls,
      {
        key: lineKey(),
        item,
        quantity: editableDecimal(known?.minQuantity ?? '1', locale),
        unitPrice: editableDecimal(price, locale),
        discountPercent: '0',
        ivaRate: null,
        supplierCode: known?.supplierCode ?? '',
      },
    ]);
  };
  return (
    <Dialog
      open
      size="wizard"
      dirty={lines.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={order ? t('orders.editTitle', { number: order.number }) : t('orders.new')}
      description={t('orders.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!supplier || !lines.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {order ? tc('common.save') : t('orders.create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label={t('fields.supplier')}
          required
          className="sm:col-span-2"
          error={errorOf('supplierId')}
        >
          <SupplierPicker
            value={supplier?.id ?? null}
            selectedLabel={supplier?.name}
            onChange={(s) => {
              setSupplier(s);
              if (s?.currency && !lines.length) setCurrency(s.currency);
            }}
          />
        </Field>
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <PurchaseWarehouseSelect value={effectiveWarehouse} onChange={setWarehouseId} />
        </Field>
        <CurrencyFields
          currency={currency}
          rate={rate}
          on={today()}
          onCurrency={setCurrency}
          onRate={setRate}
          errorOf={errorOf}
        />
        <Field label={t('fields.expectedOn')} error={errorOf('expectedOn')}>
          <Input type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} />
        </Field>
        <Field
          label={t('fields.paymentTermDays')}
          hint={t('paymentTermHint')}
          error={errorOf('paymentTermDays')}
        >
          <Input
            value={term}
            inputMode="numeric"
            className="w-24"
            onChange={(e) => setTerm(e.target.value)}
          />
        </Field>
        <Field label={t('fields.note')} className="sm:col-span-3">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {lines.map((l, i) => (
          <PriceLine
            key={l.key}
            index={i}
            item={l.item}
            line={l}
            currency={currency}
            errorOf={errorOf}
            onChange={(patch) => update(i, patch)}
            onRemove={() => setLines((ls) => ls.filter((_, j) => j !== i))}
          >
            <Field label={t('fields.supplierCode')}>
              <Input
                value={l.supplierCode}
                maxLength={60}
                onChange={(e) => update(i, { supplierCode: e.target.value })}
              />
            </Field>
          </PriceLine>
        ))}
        <PurchasablePicker onPick={(s) => add(itemFromSellable(s))} />
        {lines.length ? (
          <LiveTotals
            currency={currency}
            lines={lines.map((l) => ({ ...l, productRate: l.item.ivaRate }))}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

/** Línea con cantidad, precio sin IVA, descuento y alícuota; muestra su neto. */
export function PriceLine({
  index: i,
  item,
  line: l,
  currency,
  errorOf,
  onChange,
  onRemove,
  children,
  hint,
  lockPrice,
}: {
  index: number;
  item: PurchaseItem | null;
  line: { quantity: string; unitPrice: string; discountPercent: string; ivaRate: IvaRate | null };
  currency: string;
  errorOf: (path: string) => string | undefined;
  onChange: (patch: {
    quantity?: string;
    unitPrice?: string;
    discountPercent?: string;
    ivaRate?: IvaRate | null;
  }) => void;
  onRemove?: () => void;
  children?: React.ReactNode;
  hint?: React.ReactNode;
  lockPrice?: boolean;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const err = (f: string) => errorOf(`lines.${i}.${f}`);
  const [a] = amountLines([{ ...l, productRate: item?.ivaRate ?? null }]);
  const net = /^[A-Z]{3}$/.test(currency) ? lineAmounts(a!, currency).net : null;
  return (
    <div className="border-line rounded-md border p-3">
      {item || onRemove ? (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {item ? <PurchaseItemCell item={item} /> : null}
            {hint}
          </div>
          {net !== null ? (
            <span className="text-sm tabular-nums">{format.money(net, currency)}</span>
          ) : null}
          {onRemove ? (
            <IconButton icon={X} size="sm" label={tc('ui.remove')} onClick={onRemove} />
          ) : null}
        </div>
      ) : null}
      <div className="mt-2 grid gap-2 sm:grid-cols-5">
        <Field label={t('fields.quantity')} error={err('quantity')}>
          <Input
            value={l.quantity}
            inputMode="decimal"
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
        </Field>
        <Field label={t('fields.unitPrice')} error={err('unitPrice')}>
          <Input
            value={l.unitPrice}
            inputMode="decimal"
            disabled={lockPrice}
            onChange={(e) => onChange({ unitPrice: e.target.value })}
          />
        </Field>
        <Field label={t('fields.discount')} error={err('discountPercent')}>
          <Input
            value={l.discountPercent}
            inputMode="decimal"
            disabled={lockPrice}
            onChange={(e) => onChange({ discountPercent: e.target.value })}
          />
        </Field>
        <Field label={t('fields.iva')} error={err('ivaRate')}>
          <IvaSelect
            value={l.ivaRate}
            productRate={item ? item.ivaRate : undefined}
            onChange={(ivaRate) => onChange({ ivaRate })}
          />
        </Field>
        {children}
      </div>
    </div>
  );
}

type Decision = 'submit' | 'approve' | 'reject' | 'close' | 'cancel';

export function OrderDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = usePurchasingRefresh();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [editing, setEditing] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const order = useQuery({
    queryKey: ['purchasing', 'order', id],
    queryFn: () => api<OrderDto>(`purchasing/orders/${id}`),
  });
  const o = order.data;
  const act = useMutation({
    mutationFn: (what: Decision) =>
      api<OrderDto>(`purchasing/orders/${id}/${what}`, {
        method: 'POST',
        body:
          what === 'submit'
            ? { version: o!.version }
            : what === 'close' || what === 'cancel'
              ? { version: o!.version, reason: note.trim() }
              : { version: o!.version, note: note.trim() || null },
      }),
    onSuccess: (d, what) => {
      queryClient.setQueryData(['purchasing', 'order', d.id], d);
      refresh();
      setDeciding(null);
      setNote('');
      toast({
        title:
          what === 'submit' && d.status === 'pending_approval'
            ? t('orders.sentForApproval')
            : t(`orders.done.${what}`),
      });
    },
    onError: showError,
  });
  const needsReason = deciding === 'close' || deciding === 'cancel';
  return (
    <Drawer
      open
      width={720}
      onOpenChange={(v) => !v && onClose()}
      title={o ? `${o.number} · ${o.supplier.name}` : t('orders.title')}
      footer={
        o ? (
          <>
            {o.can.cancel ? (
              <Button onClick={() => setDeciding('cancel')}>{t('orders.cancel')}</Button>
            ) : null}
            {o.can.close ? (
              <Button onClick={() => setDeciding('close')}>{t('orders.close')}</Button>
            ) : null}
            {o.can.edit ? <Button onClick={() => setEditing(true)}>{tc('ui.edit')}</Button> : null}
            {o.can.approve ? (
              <>
                <Button onClick={() => setDeciding('reject')}>{t('orders.reject')}</Button>
                <Button variant="primary" onClick={() => setDeciding('approve')}>
                  {t('orders.approve')}
                </Button>
              </>
            ) : null}
            {o.can.submit ? (
              <Button
                variant="primary"
                loading={act.isPending && act.variables === 'submit'}
                onClick={() => act.mutate('submit')}
              >
                {o.needsApproval ? t('orders.submitForApproval') : t('orders.submit')}
              </Button>
            ) : null}
            {o.can.receive ? (
              <Button variant="primary" onClick={() => setReceiving(true)}>
                {t('orders.receive')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {order.error ? (
        <LoadError error={order.error} retry={order.refetch} />
      ) : !o ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            <span className="text-ink-3 text-xs">
              {o.warehouse.name} · {o.branch.name} · {o.createdBy?.name ?? ''} ·{' '}
              {format.dateTime(o.createdAt)}
            </span>
          </div>
          {o.rejectionNote && o.status === 'draft' ? (
            <Banner tone="warn">
              <strong className="font-semibold">{t('orders.rejected')}</strong> {o.rejectionNote}
            </Banner>
          ) : null}
          {o.status === 'pending_approval' ? (
            <Banner tone="info">
              <strong className="font-semibold">{t('orders.pendingApproval')}</strong>{' '}
              {t('orders.pendingApprovalBody')}
            </Banner>
          ) : null}
          {o.closeReason ? (
            <p className="text-ink-2">
              {t(o.status === 'cancelled' ? 'orders.cancelReason' : 'orders.closeReason', {
                reason: o.closeReason,
              })}
            </p>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <dt className="text-ink-3">{t('fields.expectedOn')}</dt>
            <dd>{o.expectedOn ? format.day(o.expectedOn) : '—'}</dd>
            <dt className="text-ink-3">{t('fields.paymentTermDays')}</dt>
            <dd>{o.paymentTermDays ?? t('defaultTerm')}</dd>
            <dt className="text-ink-3">{t('fields.currency')}</dt>
            <dd>
              {o.currency}
              {o.exchangeRate ? ` · ${t('rateValue', { rate: o.exchangeRate })}` : ''}
            </dd>
            {o.decidedBy ? (
              <>
                <dt className="text-ink-3">{t('orders.approvedBy')}</dt>
                <dd>{o.decidedBy.name}</dd>
              </>
            ) : null}
          </dl>
          {o.note ? <p className="text-ink-2">{o.note}</p> : null}
          <ul className="flex flex-col gap-2">
            {o.lines.map((l) => (
              <li key={l.id} className="border-line rounded-md border p-2.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <PurchaseItemCell item={l.item} extra={l.supplierCode} />
                    <p className="text-ink-3 text-xs">
                      {format.number(Number(l.quantity))} × {format.money(l.unitPrice, o.currency)}
                      {Number(l.discountPercent) ? ` − ${l.discountPercent} %` : ''}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 text-right text-xs">
                    <dt className="text-ink-3">{t('orders.net')}</dt>
                    <dd className="tabular-nums">{format.money(l.net, o.currency)}</dd>
                    {!['draft', 'pending_approval', 'cancelled'].includes(o.status) ? (
                      <>
                        <dt className="text-ink-3">{t('orders.received')}</dt>
                        <dd className="tabular-nums">
                          {format.number(Number(l.receivedQuantity) - Number(l.returnedQuantity))}
                        </dd>
                        {Number(l.pendingQuantity) ? (
                          <>
                            <dt className="text-warn">{t('orders.pending')}</dt>
                            <dd className="text-warn tabular-nums">
                              {format.number(Number(l.pendingQuantity))}
                            </dd>
                          </>
                        ) : null}
                        {Number(l.rejectedQuantity) ? (
                          <>
                            <dt className="text-danger">{t('orders.rejectedQty')}</dt>
                            <dd className="text-danger tabular-nums">
                              {format.number(Number(l.rejectedQuantity))}
                            </dd>
                          </>
                        ) : null}
                        {Number(l.invoicedQuantity) ? (
                          <>
                            <dt className="text-ink-3">{t('orders.invoiced')}</dt>
                            <dd className="tabular-nums">
                              {format.number(Number(l.invoicedQuantity))}
                            </dd>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </dl>
                </div>
              </li>
            ))}
          </ul>
          <TotalsBlock {...o.totals} currency={o.currency} />
          {o.receipts.length ? (
            <p className="text-ink-3 text-xs">
              {t('orders.receipts', {
                numbers: o.receipts
                  .map(
                    (r) =>
                      `${r.number}${r.status === 'reversed' ? ` (${t('receiptStatus.reversed')})` : ''}`,
                  )
                  .join(', '),
              })}
            </p>
          ) : null}
          {o.invoices.length ? (
            <p className="text-ink-3 text-xs">
              {t('orders.invoices', {
                numbers: o.invoices.map((i) => `${i.number} · ${i.documentNumber}`).join(', '),
              })}
            </p>
          ) : null}
        </div>
      )}
      {editing && o ? (
        <OrderDialog
          order={o}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
      {receiving && o ? (
        <ReceiveDialog
          order={o}
          onClose={() => setReceiving(false)}
          onDone={() => setReceiving(false)}
        />
      ) : null}
      {deciding && deciding !== 'submit' && o ? (
        <Dialog
          open
          onOpenChange={(v) => !v && setDeciding(null)}
          title={t(`orders.confirm.${deciding}`, { number: o.number })}
          description={t(`orders.confirmBody.${deciding}`)}
          footer={
            <>
              <Button onClick={() => setDeciding(null)}>{tc('ui.cancel')}</Button>
              <Button
                variant={deciding === 'approve' ? 'primary' : 'danger'}
                disabled={needsReason && !note.trim()}
                loading={act.isPending}
                onClick={() => act.mutate(deciding)}
              >
                {t(`orders.${deciding}`)}
              </Button>
            </>
          }
        >
          <Field label={needsReason ? t('fields.reason') : t('fields.note')} required={needsReason}>
            <Textarea
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </Dialog>
      ) : null}
    </Drawer>
  );
}
