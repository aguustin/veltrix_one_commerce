'use client';

import {
  ReturnReason,
  ReturnResolution,
  type PurchaseItem,
  type ReceiptDto,
  type ReturnDto,
  type ReturnPage,
  type ReturnRow,
  type StockStatus,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Checkbox,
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
import { Plus, Undo2, X } from 'lucide-react';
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
  dec,
  itemFromSellable,
  PurchasablePicker,
  PurchaseItemCell,
  PurchaseWarehouseSelect,
  ReturnStatusBadge,
  SupplierPicker,
  usePurchasingRefresh,
} from './common';
import { InvoiceDialog } from './invoices';

const STATUSES: StockStatus[] = ['sellable', 'quarantine', 'damaged'];

export function ReturnsPage() {
  const t = useTranslations('purchasing');
  const { can } = useSession();
  const format = useFormat();
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [status, setStatus] = useState('');
  const [resolution, setResolution] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['purchasing', 'returns', { supplier: supplier?.id, status, resolution }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (supplier) p.set('supplierId', supplier.id);
      if (status) p.set('status', status);
      if (resolution) p.set('resolution', resolution);
      if (pageParam) p.set('cursor', pageParam);
      return api<ReturnPage>(`purchasing/returns?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ReturnRow>[]>(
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
              {r.warehouse.name}
              {r.receipt ? ` · ${r.receipt.number}` : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'reason',
        header: t('fields.reason'),
        meta: { label: t('fields.reason') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span>{t(`returnReason.${r.reason}`)}</span>
            <span className="text-ink-3 text-xs">{t(`resolution.${r.resolution}`)}</span>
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
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => <ReturnStatusBadge status={r.status} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('returns.title')}
        description={t('returns.description')}
        actions={
          can('purchasing.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('returns.new')}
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
        <Select
          className="w-44"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          <option value="open">{t('returnStatus.open')}</option>
          <option value="settled">{t('returnStatus.settled')}</option>
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.resolution')}
          value={resolution}
          onChange={(e) => setResolution(e.target.value)}
        >
          <option value="">{t('returns.allResolutions')}</option>
          {ReturnResolution.options.map((r) => (
            <option key={r} value={r}>
              {t(`resolution.${r}`)}
            </option>
          ))}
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
      {creating ? (
        <ReturnDialog
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <ReturnDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

interface ReturnLineDraft {
  key: string;
  receiptLineId: string | null;
  item: PurchaseItem;
  /** Lo que todavía se puede devolver de la línea recibida. */
  max: string | null;
  selected: boolean;
  quantity: string;
  status: StockStatus;
  unitCost: string;
  serials: string;
  /** Series recibidas, como sugerencia. */
  received: string[];
}

const key = () => Math.random().toString(36).slice(2);

/** Devolución al proveedor: de lo recibido en una recepción o de artículos sueltos. */
export function ReturnDialog({
  receipt,
  onClose,
  onDone,
}: {
  receipt?: ReceiptDto;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const { locale } = format;
  const refresh = usePurchasingRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState(receipt?.supplier ?? null);
  const [warehouseId, setWarehouseId] = useState<string | null>(receipt?.warehouse.id ?? null);
  const [resolution, setResolution] = useState<ReturnResolution>(
    receipt?.order ? 'replacement' : 'credit',
  );
  const [reason, setReason] = useState<ReturnReason>('damaged');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<ReturnLineDraft[]>(
    receipt?.lines
      .filter((l) => l.condition !== 'rejected' && Number(l.quantity) > Number(l.returnedQuantity))
      .map((l) => {
        const max = String(Number(l.quantity) - Number(l.returnedQuantity));
        return {
          key: l.id,
          receiptLineId: l.id,
          item: l.item,
          max,
          selected: l.condition === 'damaged',
          quantity: editableDecimal(max, locale),
          status:
            l.condition === 'damaged'
              ? 'damaged'
              : l.condition === 'quarantine'
                ? 'quarantine'
                : 'sellable',
          unitCost: '',
          serials: '',
          received: l.serials,
        };
      }) ?? [],
  );
  const update = (i: number, patch: Partial<ReturnLineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const chosen = lines.filter((l) => l.selected);
  const save = useMutation({
    mutationFn: () =>
      api<ReturnDto>('purchasing/returns', {
        method: 'POST',
        body: {
          supplierId: supplier?.id,
          warehouseId,
          receiptId: receipt?.id ?? null,
          resolution,
          reason,
          note: note.trim() || null,
          idempotencyKey,
          lines: chosen.map((l) => ({
            receiptLineId: l.receiptLineId,
            presentationId: l.receiptLineId ? null : l.item.presentationId,
            quantity: dec(l.quantity),
            status: l.status,
            lotId: null,
            locationId: null,
            serials: serialList(l.serials),
            unitCost: l.receiptLineId || !l.unitCost.trim() ? null : dec(l.unitCost, 6),
          })),
        },
      }),
    onSuccess: (d) => {
      refresh();
      toast({ title: t('returns.created', { number: d.number }) });
      onDone(d.id);
    },
    onError: fromApi,
  });
  // Los errores de línea de la API usan el índice entre las líneas enviadas.
  const indexOf = (l: ReturnLineDraft) => chosen.indexOf(l);
  return (
    <Dialog
      open
      size="lg"
      dirty={chosen.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={receipt ? t('returns.fromReceipt', { number: receipt.number }) : t('returns.new')}
      description={t('returns.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!supplier || !warehouseId || !chosen.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('returns.create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {receipt ? null : (
          <>
            <Field label={t('fields.supplier')} required error={errorOf('supplierId')}>
              <SupplierPicker
                value={supplier?.id ?? null}
                selectedLabel={supplier?.name}
                onChange={setSupplier}
              />
            </Field>
            <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
              <PurchaseWarehouseSelect value={warehouseId} onChange={setWarehouseId} />
            </Field>
          </>
        )}
        <Field
          label={t('fields.resolution')}
          required
          hint={t(`resolutionHint.${resolution}`)}
          error={errorOf('resolution')}
        >
          <Select
            value={resolution}
            onChange={(e) => setResolution(e.target.value as ReturnResolution)}
          >
            {ReturnResolution.options.map((r) => (
              <option key={r} value={r}>
                {t(`resolution.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.reason')} required>
          <Select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)}>
            {ReturnReason.options.map((r) => (
              <option key={r} value={r}>
                {t(`returnReason.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.note')} className="sm:col-span-2">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {lines.map((l, i) => {
          const err = (f: string) => (l.selected ? errorOf(`lines.${indexOf(l)}.${f}`) : undefined);
          return (
            <div key={l.key} className="border-line rounded-md border p-3">
              <div className="flex items-start gap-2">
                {l.receiptLineId ? (
                  <Checkbox
                    className="mt-1"
                    checked={l.selected}
                    onCheckedChange={(v) => update(i, { selected: v === true })}
                    aria-label={l.item.productName}
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <PurchaseItemCell item={l.item} />
                  {l.max ? (
                    <p className="text-ink-3 text-xs">
                      {t('returns.returnable', { quantity: format.number(Number(l.max)) })}
                    </p>
                  ) : null}
                </div>
                {l.receiptLineId ? null : (
                  <IconButton
                    icon={X}
                    size="sm"
                    label={tc('ui.remove')}
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  />
                )}
              </div>
              {l.selected ? (
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <Field label={t('fields.quantity')} error={err('quantity')}>
                    <Input
                      value={l.quantity}
                      inputMode="decimal"
                      onChange={(e) => update(i, { quantity: e.target.value })}
                    />
                  </Field>
                  <Field label={t('returns.fromStatus')} error={err('status')}>
                    <Select
                      value={l.status}
                      onChange={(e) => update(i, { status: e.target.value as StockStatus })}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {t(`stockStatus.${s}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {l.receiptLineId ? null : (
                    <Field
                      label={t('fields.unitCost')}
                      hint={t('returns.unitCostHint')}
                      error={err('unitCost')}
                    >
                      <Input
                        value={l.unitCost}
                        inputMode="decimal"
                        onChange={(e) => update(i, { unitCost: e.target.value })}
                      />
                    </Field>
                  )}
                  {l.item.tracksSerials ? (
                    <Field
                      label={t('fields.serials')}
                      className="sm:col-span-3"
                      hint={
                        l.received.length
                          ? t('returns.receivedSerials', { serials: l.received.join(', ') })
                          : t('serialsCount', { count: serialList(l.serials).length })
                      }
                      error={err('serials')}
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
              ) : null}
            </div>
          );
        })}
        {receipt ? null : (
          <PurchasablePicker
            onPick={(s) =>
              setLines((ls) => [
                ...ls,
                {
                  key: key(),
                  receiptLineId: null,
                  item: itemFromSellable(s),
                  max: null,
                  selected: true,
                  quantity: '1',
                  status: 'damaged',
                  unitCost: '',
                  serials: '',
                  received: [],
                },
              ])
            }
          />
        )}
      </div>
    </Dialog>
  );
}

export function ReturnDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = usePurchasingRefresh();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [settling, setSettling] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [note, setNote] = useState('');
  const ret = useQuery({
    queryKey: ['purchasing', 'return', id],
    queryFn: () => api<ReturnDto>(`purchasing/returns/${id}`),
  });
  const r = ret.data;
  const settle = useMutation({
    mutationFn: () =>
      api<ReturnDto>(`purchasing/returns/${id}/settle`, {
        method: 'POST',
        body: { version: r!.version, note: note.trim() || null },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['purchasing', 'return', d.id], d);
      refresh();
      setSettling(false);
      toast({ title: t('returns.settled') });
    },
    onError: showError,
  });
  return (
    <Drawer
      open
      width={640}
      onOpenChange={(v) => !v && onClose()}
      title={r ? `${r.number} · ${r.supplier.name}` : t('returns.title')}
      footer={
        r ? (
          <>
            {r.can.settle ? (
              <Button onClick={() => setSettling(true)}>{t('returns.settle')}</Button>
            ) : null}
            {r.can.creditNote ? (
              <Button variant="primary" onClick={() => setCrediting(true)}>
                {t('returns.creditNote')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {ret.error ? (
        <LoadError error={ret.error} retry={ret.refetch} />
      ) : !r ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <ReturnStatusBadge status={r.status} />
            <Badge tone="neutral">{t(`resolution.${r.resolution}`)}</Badge>
            <span className="text-ink-3 text-xs">
              {t(`returnReason.${r.reason}`)} · {r.warehouse.name} · {r.createdBy?.name ?? ''} ·{' '}
              {format.dateTime(r.createdAt)}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <dt className="text-ink-3">{t('fields.receipt')}</dt>
            <dd>{r.receipt?.number ?? '—'}</dd>
            <dt className="text-ink-3">{t('fields.order')}</dt>
            <dd>{r.order?.number ?? '—'}</dd>
            <dt className="text-ink-3">{t('receipts.operation')}</dt>
            <dd>{r.operation?.number ?? '—'}</dd>
            {r.settledAt ? (
              <>
                <dt className="text-ink-3">{t('returns.settledAt')}</dt>
                <dd>
                  {format.date(r.settledAt)}
                  {r.settledBy ? ` · ${r.settledBy.name}` : ''}
                </dd>
              </>
            ) : null}
          </dl>
          {r.note ? <p className="text-ink-2">{r.note}</p> : null}
          {r.settleNote ? <p className="text-ink-2">{r.settleNote}</p> : null}
          <ul className="flex flex-col gap-2">
            {r.lines.map((l) => (
              <li key={l.id} className="border-line rounded-md border p-2.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <PurchaseItemCell
                      item={l.item}
                      extra={[
                        t(`stockStatus.${l.status}`),
                        l.lot ? `${t('fields.lot')} ${l.lot.code}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                    {l.serials.length ? (
                      <p className="text-ink-3 text-xs">{l.serials.join(', ')}</p>
                    ) : null}
                  </div>
                  <span className="text-right text-xs tabular-nums">
                    {format.number(Number(l.quantity))} × {format.money(l.unitCost, r.currency)}
                    <span className="block font-medium">{format.money(l.amount, r.currency)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-right font-semibold tabular-nums">
            {t('returns.total', { amount: format.money(r.amount, r.currency) })}
          </p>
          {r.creditNotes.length ? (
            <p className="text-ink-3 text-xs">
              {t('returns.creditNotes', {
                numbers: r.creditNotes
                  .map((c) => `${c.documentNumber} (${format.money(c.total, r.currency)})`)
                  .join(', '),
              })}
            </p>
          ) : null}
        </div>
      )}
      {settling && r ? (
        <Dialog
          open
          onOpenChange={(v) => !v && setSettling(false)}
          title={t('returns.settleTitle', { number: r.number })}
          description={t(`returns.settleBody.${r.resolution}`)}
          footer={
            <>
              <Button onClick={() => setSettling(false)}>{tc('ui.cancel')}</Button>
              <Button variant="primary" loading={settle.isPending} onClick={() => settle.mutate()}>
                {t('returns.settle')}
              </Button>
            </>
          }
        >
          <Field label={t('fields.note')}>
            <Textarea
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </Dialog>
      ) : null}
      {crediting && r ? (
        <InvoiceDialog
          initial={{
            supplier: r.supplier,
            currency: r.currency,
            branchId: r.branch.id,
            kind: 'credit_note',
            returnId: r.id,
          }}
          onClose={() => setCrediting(false)}
          onDone={() => setCrediting(false)}
        />
      ) : null}
    </Drawer>
  );
}
