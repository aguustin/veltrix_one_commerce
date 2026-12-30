'use client';

import {
  InvoiceLetter,
  ReceiptCondition,
  type IvaRate,
  type OrderDto,
  type PurchaseItem,
  type ReceiptDto,
  type ReceiptPage,
  type ReceiptRow,
} from '@commerce/contracts';
import {
  Badge,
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
  Switch,
  Textarea,
  toast,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { serialList } from '../inventory/common';
import {
  CurrencyFields,
  dec,
  itemFromSellable,
  LiveTotals,
  PurchasablePicker,
  PurchaseItemCell,
  PurchaseWarehouseSelect,
  ReceiptStatusBadge,
  SupplierPicker,
  today,
  useBaseCurrency,
  usePurchasingRefresh,
  usePurchasingWarehouses,
} from './common';
import { InvoiceDialog } from './invoices';
import { PriceLine } from './orders';
import { ReturnDialog } from './returns';

const CONDITION_TONE: Record<ReceiptCondition, Tone> = {
  accepted: 'ok',
  quarantine: 'warn',
  damaged: 'danger',
  rejected: 'neutral',
};

export function ConditionBadge({ condition }: { condition: ReceiptCondition }) {
  const t = useTranslations('purchasing.condition');
  return <Badge tone={CONDITION_TONE[condition]}>{t(condition)}</Badge>;
}

export function ReceiptsPage() {
  const t = useTranslations('purchasing');
  const { can } = useSession();
  const format = useFormat();
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [direct, setDirect] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['purchasing', 'receipts', { supplier: supplier?.id, warehouseId, kind }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (supplier) p.set('supplierId', supplier.id);
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (kind === 'direct') p.set('direct', 'true');
      else if (kind === 'order') p.set('direct', 'false');
      else if (kind) p.set('status', kind);
      if (pageParam) p.set('cursor', pageParam);
      return api<ReceiptPage>(`purchasing/receipts?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ReceiptRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{r.number}</span>
            <span className="text-ink-3 text-xs">{format.day(r.receivedOn)}</span>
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
              {r.order ? r.order.number : t('receipts.direct')}
              {r.deliveryNote
                ? ` · ${t('receipts.deliveryNoteShort', { note: r.deliveryNote })}`
                : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'warehouse',
        header: t('fields.warehouse'),
        meta: { label: t('fields.warehouse') },
        cell: ({ row: { original: r } }) => r.warehouse.name,
      },
      {
        id: 'total',
        header: t('receipts.cost'),
        meta: { label: t('receipts.cost'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">{format.money(r.totals.total, r.currency)}</span>
        ),
      },
      {
        id: 'invoiced',
        header: t('receipts.invoicedCol'),
        meta: { label: t('receipts.invoicedCol') },
        cell: ({ row: { original: r } }) =>
          r.status === 'reversed' ? (
            ''
          ) : (
            <Badge
              tone={r.invoiced === 'full' ? 'ok' : r.invoiced === 'partial' ? 'warn' : 'neutral'}
            >
              {t(`receipts.invoiced.${r.invoiced}`)}
            </Badge>
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-wrap gap-1">
            <ReceiptStatusBadge status={r.status} />
            {r.hasIssues ? <Badge tone="warn">{t('receipts.issues')}</Badge> : null}
          </span>
        ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('receipts.title')}
        description={t('receipts.description')}
        actions={
          can('purchasing.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setDirect(true)}>
              {t('receipts.newDirect')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64">
          <SupplierPicker
            value={supplier?.id ?? null}
            selectedLabel={supplier?.name}
            onChange={setSupplier}
            placeholder={t('allSuppliers')}
          />
        </div>
        <div className="w-64">
          <PurchaseWarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Select
          className="w-52"
          aria-label={t('receipts.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('receipts.all')}</option>
          <option value="order">{t('receipts.fromOrders')}</option>
          <option value="direct">{t('receipts.directOnly')}</option>
          <option value="reversed">{t('receiptStatus.reversed')}</option>
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('receipts.title')}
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
              icon={PackageCheck}
              title={t('receipts.empty')}
              description={t('receipts.emptyBody')}
            />
          }
        />
      )}
      {direct ? (
        <ReceiveDialog
          onClose={() => setDirect(false)}
          onDone={(id) => {
            setDirect(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <ReceiptDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

interface ReceiveLine {
  key: string;
  orderLineId: string | null;
  item: PurchaseItem;
  /** Pendiente de la orden (en la presentación de la línea). */
  pending: string | null;
  condition: ReceiptCondition;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  ivaRate: IvaRate | null;
  locationId: string | null;
  lotCode: string;
  expiresOn: string;
  serials: string;
}

const key = () => Math.random().toString(36).slice(2);

/**
 * Recepción de una orden (cantidades pendientes, con estado por línea) o compra directa (sin
 * orden, con precios). Puede registrar los gastos de la compra y, en el mismo paso, la factura.
 */
export function ReceiveDialog({
  order,
  onClose,
  onDone,
}: {
  order?: OrderDto;
  onClose: () => void;
  onDone: (receiptId: string) => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const { can } = useSession();
  const { locale } = useFormat();
  const format = useFormat();
  const base = useBaseCurrency();
  const refresh = usePurchasingRefresh();
  const warehouses = usePurchasingWarehouses();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(
    order?.supplier ?? null,
  );
  const [warehouseId, setWarehouseId] = useState<string | null>(order?.warehouse.id ?? null);
  const [receivedOn, setReceivedOn] = useState(today());
  const [deliveryNote, setDeliveryNote] = useState('');
  const [note, setNote] = useState('');
  const [currency, setCurrency] = useState(order?.currency ?? base ?? '');
  const [rate, setRate] = useState(editableDecimal(order?.exchangeRate ?? null, locale));
  const [charges, setCharges] = useState<{ key: string; description: string; amount: string }[]>(
    [],
  );
  const [withInvoice, setWithInvoice] = useState(false);
  const [invoice, setInvoice] = useState({
    letter: 'A' as InvoiceLetter | '',
    documentNumber: '',
    issuedOn: today(),
    dueOn: '',
    otherTaxes: '',
  });
  const [lines, setLines] = useState<ReceiveLine[]>(
    order?.lines
      .filter((l) => Number(l.pendingQuantity) > 0)
      .map((l) => ({
        key: key(),
        orderLineId: l.id,
        item: l.item,
        pending: l.pendingQuantity,
        condition: 'accepted',
        quantity: editableDecimal(l.pendingQuantity, locale),
        unitPrice: editableDecimal(l.unitPrice, locale),
        discountPercent: editableDecimal(l.discountPercent, locale),
        ivaRate: l.ivaRate,
        locationId: null,
        lotCode: '',
        expiresOn: '',
        serials: '',
      })) ?? [],
  );
  const locations = warehouses.data?.find((w) => w.id === warehouseId)?.locations ?? [];
  const effectiveWarehouse =
    warehouseId ?? warehouses.data?.find((w) => w.isActive && w.isDefault)?.id ?? null;
  const update = (i: number, patch: Partial<ReceiveLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const save = useMutation({
    mutationFn: () =>
      api<ReceiptDto>('purchasing/receipts', {
        method: 'POST',
        body: {
          orderId: order?.id ?? null,
          supplierId: supplier?.id ?? null,
          warehouseId: effectiveWarehouse,
          receivedOn,
          deliveryNote: deliveryNote.trim() || null,
          currency: order ? null : currency,
          exchangeRate: currency !== base && rate.trim() ? dec(rate, 6) : null,
          note: note.trim() || null,
          charges: charges
            .filter((c) => c.description.trim() || c.amount.trim())
            .map((c) => ({ description: c.description.trim(), amount: dec(c.amount, 2) })),
          invoice: withInvoice
            ? {
                letter: invoice.letter || null,
                documentNumber: invoice.documentNumber.trim(),
                issuedOn: invoice.issuedOn,
                dueOn: invoice.dueOn || null,
                otherTaxes: invoice.otherTaxes.trim() ? dec(invoice.otherTaxes, 2) : '0',
              }
            : null,
          idempotencyKey,
          lines: lines.map((l) => ({
            orderLineId: l.orderLineId,
            presentationId: l.orderLineId ? null : l.item.presentationId,
            condition: l.condition,
            quantity: dec(l.quantity),
            unitPrice: l.orderLineId ? null : dec(l.unitPrice, 6),
            discountPercent: l.orderLineId ? '0' : dec(l.discountPercent || '0'),
            ivaRate: l.orderLineId ? null : l.ivaRate,
            locationId: l.condition === 'rejected' ? null : l.locationId,
            lot:
              l.item.tracksLots && l.condition !== 'rejected' && l.lotCode.trim()
                ? { code: l.lotCode.trim(), expiresOn: l.expiresOn || null }
                : null,
            serials: l.condition === 'rejected' ? [] : serialList(l.serials),
          })),
        },
      }),
    onSuccess: (d) => {
      refresh();
      toast({ title: t('receipts.created', { number: d.number }) });
      onDone(d.id);
    },
    onError: fromApi,
  });
  const canInvoice = can('purchasing.manage');
  const chargesTotal = charges.reduce((a, c) => a + (Number(dec(c.amount, 2)) || 0), 0);
  return (
    <Dialog
      open
      size="wizard"
      dirty={lines.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={order ? t('receipts.receiveTitle', { number: order.number }) : t('receipts.newDirect')}
      description={order ? t('receipts.receiveHint') : t('receipts.directHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!supplier || !lines.length || !effectiveWarehouse}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('receipts.confirm')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        {order ? null : (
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
        )}
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <PurchaseWarehouseSelect value={effectiveWarehouse} onChange={setWarehouseId} />
        </Field>
        <Field label={t('fields.receivedOn')} required error={errorOf('receivedOn')}>
          <Input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
        </Field>
        <Field label={t('fields.deliveryNote')} error={errorOf('deliveryNote')}>
          <Input
            value={deliveryNote}
            maxLength={40}
            onChange={(e) => setDeliveryNote(e.target.value)}
          />
        </Field>
        <CurrencyFields
          currency={currency}
          rate={rate}
          on={receivedOn}
          onCurrency={setCurrency}
          onRate={setRate}
          errorOf={errorOf}
          lockCurrency={!!order}
        />
        <Field label={t('fields.note')} className="sm:col-span-3">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {lines.map((l, i) => {
          const extra = (
            <>
              <Field label={t('fields.condition')}>
                <Select
                  value={l.condition}
                  onChange={(e) => update(i, { condition: e.target.value as ReceiptCondition })}
                >
                  {ReceiptCondition.options.map((c) => (
                    <option key={c} value={c}>
                      {t(`condition.${c}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          );
          const tracking =
            l.condition === 'rejected' ? null : (
              <div className="mt-2 grid gap-2 sm:grid-cols-4">
                {locations.length ? (
                  <Field label={t('fields.location')} error={errorOf(`lines.${i}.locationId`)}>
                    <Select
                      value={l.locationId ?? ''}
                      onChange={(e) => update(i, { locationId: e.target.value || null })}
                    >
                      <option value="">{t('noLocation')}</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.code}
                          {loc.name ? ` · ${loc.name}` : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                {l.item.tracksLots ? (
                  <Field label={t('fields.lot')} required error={errorOf(`lines.${i}.lot`)}>
                    <Input
                      value={l.lotCode}
                      maxLength={60}
                      onChange={(e) => update(i, { lotCode: e.target.value })}
                    />
                  </Field>
                ) : null}
                {l.item.tracksLots && l.item.tracksExpiry ? (
                  <Field label={t('fields.expiresOn')} error={errorOf(`lines.${i}.lot.expiresOn`)}>
                    <Input
                      type="date"
                      value={l.expiresOn}
                      onChange={(e) => update(i, { expiresOn: e.target.value })}
                    />
                  </Field>
                ) : null}
                {l.item.tracksSerials ? (
                  <Field
                    label={t('fields.serials')}
                    className="sm:col-span-4"
                    hint={t('serialsCount', { count: serialList(l.serials).length })}
                    error={errorOf(`lines.${i}.serials`)}
                  >
                    <Textarea
                      rows={2}
                      value={l.serials}
                      placeholder={t('serialsPlaceholder')}
                      onChange={(e) => update(i, { serials: e.target.value })}
                    />
                  </Field>
                ) : null}
              </div>
            );
          return (
            <div key={l.key} className="flex flex-col">
              <PriceLine
                index={i}
                item={l.item}
                line={l}
                currency={currency}
                errorOf={errorOf}
                lockPrice={!!l.orderLineId}
                onChange={(patch) => update(i, patch)}
                onRemove={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                hint={
                  l.pending !== null ? (
                    <span className="text-ink-3 flex items-center gap-2 text-xs">
                      {t('receipts.pendingQty', { quantity: format.number(Number(l.pending)) })}
                      <button
                        type="button"
                        className="text-accent hover:underline"
                        onClick={() =>
                          setLines((ls) => [
                            ...ls.slice(0, i + 1),
                            {
                              ...l,
                              key: key(),
                              quantity: '',
                              condition: 'damaged',
                              serials: '',
                              lotCode: l.lotCode,
                            },
                            ...ls.slice(i + 1),
                          ])
                        }
                      >
                        {t('receipts.split')}
                      </button>
                    </span>
                  ) : null
                }
              >
                {extra}
              </PriceLine>
              {tracking}
            </div>
          );
        })}
        {order ? null : (
          <PurchasablePicker
            onPick={(s) => {
              const item = itemFromSellable(s);
              setLines((ls) => [
                ...ls,
                {
                  key: key(),
                  orderLineId: null,
                  item,
                  pending: null,
                  condition: 'accepted',
                  quantity: '1',
                  unitPrice: '',
                  discountPercent: '0',
                  ivaRate: null,
                  locationId: null,
                  lotCode: '',
                  expiresOn: '',
                  serials: '',
                },
              ]);
            }}
          />
        )}
      </div>
      <section className="mt-5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">{t('receipts.charges')}</h3>
          <Button
            size="sm"
            icon={Plus}
            onClick={() => setCharges((c) => [...c, { key: key(), description: '', amount: '' }])}
          >
            {t('receipts.addCharge')}
          </Button>
        </div>
        <p className="text-ink-3 text-xs">{t('receipts.chargesHint')}</p>
        {charges.map((c, i) => (
          <div key={c.key} className="flex items-start gap-2">
            <Field
              label={t('fields.description')}
              className="flex-1"
              error={errorOf(`charges.${i}.description`)}
            >
              <Input
                value={c.description}
                maxLength={120}
                onChange={(e) =>
                  setCharges((cs) =>
                    cs.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)),
                  )
                }
              />
            </Field>
            <Field
              label={t('fields.amount')}
              className="w-36"
              error={errorOf(`charges.${i}.amount`)}
            >
              <Input
                value={c.amount}
                inputMode="decimal"
                onChange={(e) =>
                  setCharges((cs) =>
                    cs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                  )
                }
              />
            </Field>
            <IconButton
              icon={X}
              size="sm"
              className="mt-6"
              label={tc('ui.remove')}
              onClick={() => setCharges((cs) => cs.filter((_, j) => j !== i))}
            />
          </div>
        ))}
      </section>
      {canInvoice ? (
        <section className="mt-5 flex flex-col gap-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-semibold">{t('receipts.withInvoice')}</span>
              <span className="text-ink-3 block text-xs">{t('receipts.withInvoiceHint')}</span>
            </span>
            <Switch checked={withInvoice} onCheckedChange={setWithInvoice} />
          </label>
          {withInvoice ? (
            <div className="grid gap-3 sm:grid-cols-5">
              <Field label={t('fields.letter')}>
                <Select
                  value={invoice.letter}
                  onChange={(e) =>
                    setInvoice((v) => ({ ...v, letter: e.target.value as InvoiceLetter }))
                  }
                >
                  <option value="">—</option>
                  {InvoiceLetter.options.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label={t('fields.documentNumber')}
                required
                className="sm:col-span-2"
                error={errorOf('invoice.documentNumber')}
              >
                <Input
                  value={invoice.documentNumber}
                  placeholder="0001-00001234"
                  maxLength={30}
                  onChange={(e) => setInvoice((v) => ({ ...v, documentNumber: e.target.value }))}
                />
              </Field>
              <Field label={t('fields.issuedOn')} required error={errorOf('invoice.issuedOn')}>
                <Input
                  type="date"
                  value={invoice.issuedOn}
                  onChange={(e) => setInvoice((v) => ({ ...v, issuedOn: e.target.value }))}
                />
              </Field>
              <Field
                label={t('fields.dueOn')}
                hint={t('dueOnHint')}
                error={errorOf('invoice.dueOn')}
              >
                <Input
                  type="date"
                  value={invoice.dueOn}
                  onChange={(e) => setInvoice((v) => ({ ...v, dueOn: e.target.value }))}
                />
              </Field>
              <Field
                label={t('fields.otherTaxes')}
                hint={t('otherTaxesHint')}
                className="sm:col-span-2"
                error={errorOf('invoice.otherTaxes')}
              >
                <Input
                  value={invoice.otherTaxes}
                  inputMode="decimal"
                  onChange={(e) => setInvoice((v) => ({ ...v, otherTaxes: e.target.value }))}
                />
              </Field>
            </div>
          ) : null}
        </section>
      ) : null}
      {lines.length ? (
        <div className="mt-4 flex flex-col gap-1">
          <LiveTotals
            currency={currency}
            otherTaxes={withInvoice ? invoice.otherTaxes : undefined}
            lines={lines
              .filter((l) => l.condition !== 'rejected')
              .map((l) => ({ ...l, productRate: l.item.ivaRate }))}
          />
          {chargesTotal ? (
            <p className="text-ink-3 text-right text-xs">
              {t('receipts.chargesTotal', {
                amount: /^[A-Z]{3}$/.test(currency)
                  ? format.money(chargesTotal, currency)
                  : String(chargesTotal),
              })}
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

export function ReceiptDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = usePurchasingRefresh();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const [reverseKey] = useState(() => crypto.randomUUID());
  const receipt = useQuery({
    queryKey: ['purchasing', 'receipt', id],
    queryFn: () => api<ReceiptDto>(`purchasing/receipts/${id}`),
  });
  const r = receipt.data;
  const reverse = useMutation({
    mutationFn: () =>
      api<ReceiptDto>(`purchasing/receipts/${id}/reverse`, {
        method: 'POST',
        body: { version: r!.version, reason: reason.trim(), idempotencyKey: reverseKey },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['purchasing', 'receipt', d.id], d);
      refresh();
      setReversing(false);
      toast({ title: t('receipts.reversed') });
    },
    onError: showError,
  });
  return (
    <Drawer
      open
      width={720}
      onOpenChange={(v) => !v && onClose()}
      title={r ? `${r.number} · ${r.supplier.name}` : t('receipts.title')}
      footer={
        r ? (
          <>
            {r.can.reverse ? (
              <Button variant="danger" onClick={() => setReversing(true)}>
                {t('receipts.reverse')}
              </Button>
            ) : null}
            {r.can.return ? (
              <Button onClick={() => setReturning(true)}>{t('receipts.return')}</Button>
            ) : null}
            {r.can.invoice ? (
              <Button variant="primary" onClick={() => setInvoicing(true)}>
                {t('receipts.invoice')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {receipt.error ? (
        <LoadError error={receipt.error} retry={receipt.refetch} />
      ) : !r ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <ReceiptStatusBadge status={r.status} />
            <span className="text-ink-3 text-xs">
              {format.day(r.receivedOn)} · {r.warehouse.name} · {r.branch.name} ·{' '}
              {r.createdBy?.name ?? ''}
            </span>
          </div>
          {r.status === 'reversed' ? (
            <Banner tone="warn">
              <strong className="font-semibold">{t('receipts.reversedTitle')}</strong>{' '}
              {r.reversalReason}
              {r.reversalOperation ? ` · ${r.reversalOperation.number}` : ''}
            </Banner>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <dt className="text-ink-3">{t('fields.order')}</dt>
            <dd>{r.order?.number ?? t('receipts.direct')}</dd>
            <dt className="text-ink-3">{t('fields.deliveryNote')}</dt>
            <dd>{r.deliveryNote ?? '—'}</dd>
            <dt className="text-ink-3">{t('fields.currency')}</dt>
            <dd>
              {r.currency}
              {r.exchangeRate ? ` · ${t('rateValue', { rate: r.exchangeRate })}` : ''}
            </dd>
            <dt className="text-ink-3">{t('receipts.operation')}</dt>
            <dd>{r.operation?.number ?? '—'}</dd>
          </dl>
          {r.note ? <p className="text-ink-2">{r.note}</p> : null}
          <ul className="flex flex-col gap-2">
            {r.lines.map((l) => (
              <li key={l.id} className="border-line rounded-md border p-2.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <PurchaseItemCell item={l.item} />
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <ConditionBadge condition={l.condition} />
                      {l.lot ? (
                        <span className="text-ink-3">
                          {t('fields.lot')} {l.lot.code}
                          {l.lot.expiresOn ? ` · ${format.day(l.lot.expiresOn)}` : ''}
                        </span>
                      ) : null}
                      {l.location ? <span className="text-ink-3">{l.location.code}</span> : null}
                    </div>
                    {l.serials.length ? (
                      <p className="text-ink-3 mt-1 text-xs">{l.serials.join(', ')}</p>
                    ) : null}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 text-right text-xs">
                    <dt className="text-ink-3">{t('fields.quantity')}</dt>
                    <dd className="tabular-nums">{format.number(Number(l.quantity))}</dd>
                    <dt className="text-ink-3">{t('fields.unitPrice')}</dt>
                    <dd className="tabular-nums">{format.money(l.unitPrice, r.currency)}</dd>
                    {Number(l.allocatedCharges) ? (
                      <>
                        <dt className="text-ink-3">{t('totals.charges')}</dt>
                        <dd className="tabular-nums">
                          {format.money(l.allocatedCharges, r.currency)}
                        </dd>
                      </>
                    ) : null}
                    {l.condition !== 'rejected' ? (
                      <>
                        <dt className="text-ink-3" title={t('receipts.unitCostHint')}>
                          {t('receipts.unitCost')}
                        </dt>
                        <dd className="tabular-nums">
                          {format.number(Number(l.unitCost))}
                          {l.unitCostBase && l.unitCostBase !== l.unitCost ? (
                            <span className="text-ink-3 block">
                              {t('receipts.inBase', {
                                value: format.number(Number(l.unitCostBase)),
                              })}
                            </span>
                          ) : null}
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
                    {Number(l.returnedQuantity) ? (
                      <>
                        <dt className="text-ink-3">{t('receipts.returned')}</dt>
                        <dd className="tabular-nums">
                          {format.number(Number(l.returnedQuantity))}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </div>
              </li>
            ))}
          </ul>
          {r.charges.length ? (
            <div className="text-xs">
              <p className="font-semibold">{t('receipts.charges')}</p>
              <ul className="text-ink-2">
                {r.charges.map((c) => (
                  <li key={c.id} className="flex justify-between">
                    <span>{c.description}</span>
                    <span className="tabular-nums">{format.money(c.amount, r.currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <dl className="ml-auto flex w-full max-w-72 flex-col gap-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-2">{t('totals.net')}</dt>
              <dd className="tabular-nums">{format.money(r.totals.net, r.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-2">{t('totals.charges')}</dt>
              <dd className="tabular-nums">{format.money(r.totals.charges, r.currency)}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>{t('receipts.cost')}</dt>
              <dd className="tabular-nums">{format.money(r.totals.total, r.currency)}</dd>
            </div>
          </dl>
          {r.invoices.length ? (
            <p className="text-ink-3 text-xs">
              {t('orders.invoices', {
                numbers: r.invoices.map((i) => `${i.number} · ${i.documentNumber}`).join(', '),
              })}
            </p>
          ) : null}
          {r.returns.length ? (
            <p className="text-ink-3 text-xs">
              {t('receipts.returns', { numbers: r.returns.map((x) => x.number).join(', ') })}
            </p>
          ) : null}
        </div>
      )}
      {reversing && r ? (
        <Dialog
          open
          onOpenChange={(v) => !v && setReversing(false)}
          title={t('receipts.reverseTitle', { number: r.number })}
          description={t('receipts.reverseBody')}
          footer={
            <>
              <Button onClick={() => setReversing(false)}>{tc('ui.cancel')}</Button>
              <Button
                variant="danger"
                disabled={!reason.trim()}
                loading={reverse.isPending}
                onClick={() => reverse.mutate()}
              >
                {t('receipts.reverse')}
              </Button>
            </>
          }
        >
          <Field label={t('fields.reason')} required>
            <Textarea
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </Dialog>
      ) : null}
      {returning && r ? (
        <ReturnDialog
          receipt={r}
          onClose={() => setReturning(false)}
          onDone={() => setReturning(false)}
        />
      ) : null}
      {invoicing && r ? (
        <InvoiceDialog
          initial={{
            supplier: r.supplier,
            receiptId: r.id,
            currency: r.currency,
            branchId: r.branch.id,
          }}
          onClose={() => setInvoicing(false)}
          onDone={() => setInvoicing(false)}
        />
      ) : null}
    </Drawer>
  );
}
