'use client';

import {
  StockTransferStatus,
  type StockStatus,
  type TransferDto,
  type TransferPage,
  type TransferRow,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  ConfirmDialog,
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
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Truck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  ItemCell,
  LineEditor,
  serialList,
  useQty,
  useWarehouses,
  WarehouseSelect,
  type LineDraft,
} from './common';
import { useStockRefresh } from './operations';

const TONE: Record<StockTransferStatus, Tone> = {
  draft: 'neutral',
  dispatched: 'accent',
  partially_received: 'warn',
  received: 'ok',
  closed: 'ok',
  cancelled: 'neutral',
};

export function TransferStatusBadge({ status }: { status: StockTransferStatus }) {
  const t = useTranslations('inventory.transferStatus');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

export function TransfersPage() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const format = useFormat();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['inventory', 'transfers', { warehouseId, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<TransferPage>(`inventory/transfers?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<TransferRow>[]>(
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
        id: 'route',
        header: t('transfers.route'),
        meta: { label: t('transfers.route') },
        cell: ({ row: { original: r } }) => (
          <span className="text-sm">
            {r.origin.name} → {r.destination.name}
            <span className="text-ink-3 block text-xs">
              {r.origin.branch.name}
              {r.origin.branch.id !== r.destination.branch.id
                ? ` → ${r.destination.branch.name}`
                : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'lines',
        header: t('fields.lines'),
        meta: { label: t('fields.lines') },
        cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.lineCount}</span>,
      },
      {
        id: 'transit',
        header: t('levels.inTransit'),
        meta: { label: t('levels.inTransit') },
        cell: ({ row: { original: r } }) =>
          Number(r.inTransit) ? (
            <span className="tabular-nums">{format.number(Number(r.inTransit))}</span>
          ) : (
            ''
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => <TransferStatusBadge status={r.status} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('transfers.title')}
        description={t('transfers.description')}
        actions={
          can('inventory.transfer') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('transfers.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Select
          className="w-52"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {StockTransferStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`transferStatus.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('transfers.title')}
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
              icon={Truck}
              title={t('transfers.empty')}
              description={t('transfers.emptyBody')}
            />
          }
        />
      )}
      {creating ? (
        <TransferDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <TransferDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Alta de una transferencia en borrador. `initial` la arma desde la reposición. */
export function TransferDialog({
  onClose,
  onCreated,
  initial,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  initial?: { destinationWarehouseId: string; lines: LineDraft[] };
}) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const refresh = useStockRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [origin, setOrigin] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(
    initial?.destinationWarehouseId ?? null,
  );
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(initial?.lines ?? []);
  const save = useMutation({
    mutationFn: () =>
      api<TransferDto>('inventory/transfers', {
        method: 'POST',
        body: {
          originWarehouseId: origin,
          destinationWarehouseId: destination,
          note: note.trim() || null,
          idempotencyKey,
          lines: lines.map((l) => ({
            presentationId: l.presentationId,
            quantity: decimalField(l.quantity) ?? l.quantity,
            lotId: l.lotId,
          })),
        },
      }),
    onSuccess: (d) => {
      refresh();
      toast({ title: t('transfers.created', { number: d.number }) });
      onCreated(d.id);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      dirty={lines.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={t('transfers.new')}
      description={t('transfers.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!origin || !destination || !lines.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('transfers.create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('transfers.origin')} required error={errorOf('originWarehouseId')}>
          <WarehouseSelect
            value={origin}
            onChange={setOrigin}
            onlyActive
            exclude={destination}
            label={t('transfers.origin')}
          />
        </Field>
        <Field
          label={t('transfers.destination')}
          required
          error={errorOf('destinationWarehouseId')}
        >
          <WarehouseSelect
            value={destination}
            onChange={setDestination}
            onlyActive
            exclude={origin}
            label={t('transfers.destination')}
          />
        </Field>
        <Field label={t('fields.note')} className="sm:col-span-2">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <LineEditor
            lines={lines}
            onChange={setLines}
            mode="transfer"
            warehouseId={origin}
            errorOf={errorOf}
          />
        </div>
      </div>
    </Dialog>
  );
}

type ReceivePart = {
  lineId: string;
  quantity: string;
  status: StockStatus;
  locationId: string | null;
  serials: string;
};

function TransferDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const format = useFormat();
  const qty = useQty();
  const refresh = useStockRefresh();
  const queryClient = useQueryClient();
  const warehouses = useWarehouses();
  const { showError } = useErrors();
  const { errorOf, fromApi } = useFormErrors();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [receiving, setReceiving] = useState<ReceivePart[] | null>(null);
  const [confirm, setConfirm] = useState<'close' | 'cancel' | null>(null);
  const tr = useQuery({
    queryKey: ['inventory', 'transfer', id],
    queryFn: () => api<TransferDto>(`inventory/transfers/${id}`),
  });
  const x = tr.data;
  const done = (d: TransferDto, message: string) => {
    queryClient.setQueryData(['inventory', 'transfer', d.id], d);
    refresh();
    setKey(crypto.randomUUID());
    toast({ title: message });
  };
  const dispatch = useMutation({
    mutationFn: () =>
      api<TransferDto>(`inventory/transfers/${id}/dispatch`, {
        method: 'POST',
        body: {
          version: x!.version,
          idempotencyKey: key,
          serials: Object.entries(serials)
            .map(([lineId, raw]) => ({ lineId, serials: serialList(raw) }))
            .filter((s) => s.serials.length),
          locations: [],
        },
      }),
    onSuccess: (d) => done(d, t('transfers.dispatched')),
    onError: fromApi,
  });
  const receive = useMutation({
    mutationFn: (parts: ReceivePart[]) =>
      api<TransferDto>(`inventory/transfers/${id}/receive`, {
        method: 'POST',
        body: {
          version: x!.version,
          idempotencyKey: key,
          lines: parts
            .filter((p) => Number(decimalField(p.quantity) ?? 0) > 0)
            .map((p) => ({
              lineId: p.lineId,
              quantity: decimalField(p.quantity) ?? p.quantity,
              status: p.status,
              locationId: p.locationId,
              serials: serialList(p.serials),
            })),
        },
      }),
    onSuccess: (d) => {
      setReceiving(null);
      done(d, t('transfers.receivedToast'));
    },
    onError: fromApi,
  });
  const action = useMutation({
    mutationFn: (what: 'close' | 'cancel') =>
      api<TransferDto>(`inventory/transfers/${id}/${what}`, {
        method: 'POST',
        body: { version: x!.version },
      }),
    onSuccess: (d, what) => {
      setConfirm(null);
      done(d, t(what === 'close' ? 'transfers.closed' : 'transfers.cancelled'));
    },
    onError: showError,
  });
  const destinationLocations =
    warehouses.data?.find((w) => w.id === x?.destination.id)?.locations ?? [];
  const { locale } = useFormat();
  return (
    <Drawer
      open
      width={600}
      onOpenChange={(v) => !v && onClose()}
      title={x ? `${x.number} · ${x.origin.name} → ${x.destination.name}` : t('transfers.title')}
      footer={
        x ? (
          <>
            {x.can.edit ? (
              <Button onClick={() => setConfirm('cancel')}>{t('transfers.cancel')}</Button>
            ) : null}
            {x.can.close ? (
              <Button onClick={() => setConfirm('close')}>{t('transfers.close')}</Button>
            ) : null}
            {x.can.receive ? (
              <Button
                variant="primary"
                onClick={() =>
                  setReceiving(
                    x.lines
                      .filter((l) => Number(l.inTransit) > 0)
                      .map((l) => ({
                        lineId: l.id,
                        quantity: editableDecimal(l.inTransit, locale),
                        status: 'sellable',
                        locationId: null,
                        serials: l.serialsInTransit.join('\n'),
                      })),
                  )
                }
              >
                {t('transfers.receive')}
              </Button>
            ) : null}
            {x.can.dispatch ? (
              <Button
                variant="primary"
                loading={dispatch.isPending}
                onClick={() => dispatch.mutate()}
              >
                {t('transfers.dispatch')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {tr.error ? (
        <LoadError error={tr.error} retry={tr.refetch} />
      ) : !x ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <TransferStatusBadge status={x.status} />
            <span className="text-ink-3 text-xs">
              {x.origin.branch.name} → {x.destination.branch.name} · {x.createdBy?.name ?? ''} ·{' '}
              {format.dateTime(x.createdAt)}
            </span>
          </div>
          {x.note ? <p className="text-ink-2">{x.note}</p> : null}
          {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
          <ul className="flex flex-col gap-2">
            {x.lines.map((l, i) => (
              <li key={l.id} className="border-line rounded-md border p-2.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <ItemCell item={l.item} />
                    {l.lot ? (
                      <p className="text-ink-3 text-xs">
                        {t('fields.lot')} {l.lot.code}
                      </p>
                    ) : null}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 text-right text-xs">
                    <dt className="text-ink-3">{t('transfers.requested')}</dt>
                    <dd className="tabular-nums">{qty(l.quantity, l.item.baseUnit)}</dd>
                    {x.status !== 'draft' ? (
                      <>
                        <dt className="text-ink-3">{t('transfers.received')}</dt>
                        <dd className="tabular-nums">{qty(l.receivedQuantity, l.item.baseUnit)}</dd>
                        {Number(l.inTransit) ? (
                          <>
                            <dt className="text-ink-3">{t('levels.inTransit')}</dt>
                            <dd className="tabular-nums">{qty(l.inTransit, l.item.baseUnit)}</dd>
                          </>
                        ) : null}
                        {Number(l.shortQuantity) ? (
                          <>
                            <dt className="text-danger">{t('transfers.short')}</dt>
                            <dd className="text-danger tabular-nums">
                              {qty(l.shortQuantity, l.item.baseUnit)}
                            </dd>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </dl>
                </div>
                {x.can.dispatch && l.item.tracksSerials ? (
                  <Field
                    label={t('fields.serials')}
                    className="mt-2"
                    error={errorOf(`lines.${i}.serials`)}
                  >
                    <Textarea
                      rows={2}
                      placeholder={t('serialsPlaceholder')}
                      value={serials[l.id] ?? ''}
                      onChange={(e) => setSerials((s) => ({ ...s, [l.id]: e.target.value }))}
                    />
                  </Field>
                ) : null}
                {errorOf(`lines.${i}.quantity`) ? (
                  <p className="text-danger mt-1 text-xs">{errorOf(`lines.${i}.quantity`)}</p>
                ) : null}
                {l.serialsInTransit.length ? (
                  <p className="text-ink-3 mt-1 text-xs">
                    {t('transfers.serialsInTransit', { serials: l.serialsInTransit.join(', ') })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {x.operations.length ? (
            <p className="text-ink-3 text-xs">
              {t('transfers.operations', { numbers: x.operations.map((o) => o.number).join(', ') })}
            </p>
          ) : null}
        </div>
      )}
      {receiving && x ? (
        <Dialog
          open
          size="lg"
          onOpenChange={(v) => !v && setReceiving(null)}
          title={t('transfers.receiveTitle', { number: x.number })}
          description={t('transfers.receiveHint')}
          footer={
            <>
              <Button onClick={() => setReceiving(null)}>{tc('ui.cancel')}</Button>
              <Button
                variant="primary"
                loading={receive.isPending}
                onClick={() => receive.mutate(receiving)}
              >
                {t('transfers.confirmReceive')}
              </Button>
            </>
          }
        >
          <ul className="flex flex-col gap-3">
            {receiving.map((p, i) => {
              const line = x.lines.find((l) => l.id === p.lineId)!;
              const set = (patch: Partial<ReceivePart>) =>
                setReceiving((list) => list!.map((q, j) => (j === i ? { ...q, ...patch } : q)));
              return (
                <li key={`${p.lineId}:${i}`} className="border-line rounded-md border p-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <ItemCell item={line.item} />
                      <p className="text-ink-3 text-xs">
                        {t('transfers.pending', {
                          quantity: qty(line.inTransit, line.item.baseUnit),
                        })}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        setReceiving((list) => [
                          ...list!.slice(0, i + 1),
                          { ...p, quantity: '', status: 'damaged', serials: '' },
                          ...list!.slice(i + 1),
                        ])
                      }
                    >
                      {t('transfers.split')}
                    </Button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <Field label={t('fields.quantity')} error={errorOf(`lines.${i}.quantity`)}>
                      <Input
                        value={p.quantity}
                        inputMode="decimal"
                        onChange={(e) => set({ quantity: e.target.value })}
                      />
                    </Field>
                    <Field label={t('fields.status')}>
                      <Select
                        value={p.status}
                        onChange={(e) => set({ status: e.target.value as StockStatus })}
                      >
                        {(['sellable', 'quarantine', 'damaged'] as const).map((s) => (
                          <option key={s} value={s}>
                            {t(`stockStatus.${s}`)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {destinationLocations.length ? (
                      <Field label={t('fields.location')}>
                        <Select
                          value={p.locationId ?? ''}
                          onChange={(e) => set({ locationId: e.target.value || null })}
                        >
                          <option value="">{t('noLocation')}</option>
                          {destinationLocations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.code}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : null}
                  </div>
                  {line.item.tracksSerials ? (
                    <Field
                      label={t('fields.serials')}
                      className="mt-2"
                      error={errorOf(`lines.${i}.serials`)}
                    >
                      <Textarea
                        rows={2}
                        value={p.serials}
                        onChange={(e) => set({ serials: e.target.value })}
                      />
                    </Field>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Dialog>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(v) => !v && setConfirm(null)}
        title={confirm === 'close' ? t('transfers.closeTitle') : t('transfers.cancelTitle')}
        description={confirm === 'close' ? t('transfers.closeBody') : t('transfers.cancelBody')}
        confirmLabel={confirm === 'close' ? t('transfers.close') : t('transfers.cancel')}
        danger={confirm === 'close'}
        loading={action.isPending}
        onConfirm={() => confirm && action.mutate(confirm)}
      />
    </Drawer>
  );
}
