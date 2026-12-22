'use client';

import {
  StockOperationKind,
  StockOperationStatus,
  type MovementPage,
  type MovementRow,
  type OperationDto,
  type OperationPage,
  type OperationRow,
  type StockReason,
} from '@commerce/contracts';
import {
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
  Segmented,
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  ItemCell,
  LineEditor,
  OperationStatusBadge,
  serialList,
  signed,
  StockStatusBadge,
  useKindLabel,
  useQty,
  WarehouseSelect,
  type LineDraft,
  type LineMode,
} from './common';

type ManualKind = 'receipt' | 'issue' | 'adjustment' | 'reclassify' | 'return_in';
const MANUAL: ManualKind[] = ['receipt', 'issue', 'adjustment', 'reclassify', 'return_in'];
const REASONS: Record<ManualKind, StockReason[]> = {
  receipt: ['initial_load', 'found', 'correction', 'other'],
  issue: ['internal_use', 'sample', 'loss', 'theft', 'expired', 'discard', 'other'],
  adjustment: ['correction', 'found', 'loss', 'theft', 'expired', 'damage', 'other'],
  reclassify: ['damage', 'inspection', 'relocation', 'other'],
  return_in: ['customer_return', 'other'],
};
const MODE: Record<ManualKind, LineMode> = {
  receipt: 'in',
  return_in: 'in',
  issue: 'out',
  adjustment: 'adjust',
  reclassify: 'reclassify',
};

export function OperationsPage() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const view = params.get('view') === 'movements' ? 'movements' : 'operations';
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title={t('operations.title')}
        description={t('operations.description')}
        actions={
          can('inventory.move') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('operations.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('operations.view')}
          value={view}
          onChange={(v) =>
            router.replace(
              v === 'movements' ? '/inventory/operations?view=movements' : '/inventory/operations',
            )
          }
          options={[
            { value: 'operations', label: t('operations.title') },
            { value: 'movements', label: t('movements.title') },
          ]}
        />
      </div>
      {view === 'movements' ? (
        <MovementsTable variantId={params.get('variantId')} />
      ) : (
        <OperationsTable />
      )}
      {creating ? <OperationDialog warehouseId={null} onClose={() => setCreating(false)} /> : null}
    </>
  );
}

function OperationsTable() {
  const t = useTranslations('inventory');
  const format = useFormat();
  const kindLabel = useKindLabel();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [kind, setKind] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [open, setOpen] = useState<string | null>(null);
  const ops = useInfiniteQuery({
    queryKey: ['inventory', 'operations', { warehouseId, kind, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (kind) p.set('kind', kind);
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<OperationPage>(`inventory/operations?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => ops.data?.pages.flatMap((p) => p.items) ?? [], [ops.data]);
  const columns = useMemo<ColumnDef<OperationRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{o.number}</span>
            <span className="text-ink-3 text-xs">{format.dateTime(o.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'kind',
        header: t('fields.kind'),
        meta: { label: t('fields.kind') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span>{kindLabel(o.kind)}</span>
            {o.reason ? (
              <span className="text-ink-3 text-xs">{t(`reasons.${o.reason}`)}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'warehouse',
        header: t('fields.warehouse'),
        meta: { label: t('fields.warehouse') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span>{o.warehouse.name}</span>
            <span className="text-ink-3 text-xs">{o.branch.name}</span>
          </span>
        ),
      },
      {
        id: 'lines',
        header: t('fields.lines'),
        meta: { label: t('fields.lines') },
        cell: ({ row: { original: o } }) => <span className="tabular-nums">{o.lineCount}</span>,
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: o } }) => <OperationStatusBadge status={o.status} />,
      },
      {
        id: 'by',
        header: t('fields.createdBy'),
        meta: { label: t('fields.createdBy') },
        cell: ({ row: { original: o } }) => (
          <span className="text-ink-2 text-xs">{o.createdBy?.name ?? ''}</span>
        ),
      },
    ],
    [t, format, kindLabel],
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Select
          className="w-48"
          aria-label={t('fields.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('allKinds')}</option>
          {StockOperationKind.options.map((k) => (
            <option key={k} value={k}>
              {kindLabel(k)}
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
          {StockOperationStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`operationStatus.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {ops.error ? (
        <LoadError error={ops.error} retry={ops.refetch} />
      ) : (
        <DataTable
          caption={t('operations.title')}
          columns={columns}
          data={rows}
          getRowId={(o) => o.id}
          loading={ops.isPending}
          onRowClick={(o) => setOpen(o.id)}
          hasMore={ops.hasNextPage}
          loadingMore={ops.isFetchingNextPage}
          onLoadMore={() => void ops.fetchNextPage()}
          empty={
            <EmptyState
              icon={ArrowLeftRight}
              title={t('operations.empty')}
              description={t('operations.emptyBody')}
            />
          }
        />
      )}
      {open ? <OperationDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function MovementsTable({ variantId }: { variantId: string | null }) {
  const t = useTranslations('inventory');
  const format = useFormat();
  const qty = useQty();
  const kindLabel = useKindLabel();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const moves = useInfiniteQuery({
    queryKey: ['inventory', 'movements', { warehouseId, variantId, from, to }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '100' });
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (variantId) p.set('variantId', variantId);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<MovementPage>(`inventory/movements?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => moves.data?.pages.flatMap((p) => p.items) ?? [], [moves.data]);
  const columns = useMemo<ColumnDef<MovementRow>[]>(
    () => [
      {
        id: 'when',
        header: t('fields.date'),
        meta: { label: t('fields.date') },
        cell: ({ row: { original: m } }) => (
          <span className="text-xs tabular-nums">{format.dateTime(m.occurredAt)}</span>
        ),
      },
      {
        id: 'item',
        header: t('fields.item'),
        meta: { label: t('fields.item') },
        cell: ({ row: { original: m } }) => <ItemCell item={m.item} />,
      },
      {
        id: 'op',
        header: t('fields.operation'),
        meta: { label: t('fields.operation') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">{m.operation.number}</span>
            <span className="text-ink-3 text-xs">{kindLabel(m.operation.kind)}</span>
          </span>
        ),
      },
      {
        id: 'where',
        header: t('fields.warehouse'),
        meta: { label: t('fields.warehouse') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col text-xs">
            <span>{m.warehouse.name}</span>
            <span className="text-ink-3">
              {[m.location?.code, m.lot?.code, ...m.serials].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: m } }) => <StockStatusBadge status={m.status} />,
      },
      {
        id: 'qty',
        header: t('fields.quantity'),
        meta: { label: t('fields.quantity') },
        cell: ({ row: { original: m } }) => (
          <span className="flex flex-col">
            <span
              className={
                Number(m.quantity) < 0 ? 'text-danger tabular-nums' : 'text-ok tabular-nums'
              }
            >
              {signed(qty(m.quantity, m.item.baseUnit))}
            </span>
            {m.presentation && m.presentation.factor !== '1' ? (
              <span className="text-ink-3 text-xs">
                {t('presentationQuantity', {
                  quantity: format.number(Number(m.presentation.quantity)),
                  name: m.presentation.name,
                  factor: format.number(Number(m.presentation.factor)),
                })}
              </span>
            ) : null}
          </span>
        ),
      },
    ],
    [t, format, qty, kindLabel],
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Input
          type="date"
          className="w-40"
          aria-label={t('fields.from')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          type="date"
          className="w-40"
          aria-label={t('fields.to')}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        {variantId && rows[0] ? (
          <span className="text-ink-2 text-sm">
            {t('movements.forItem', { name: rows[0].item.productName })}
          </span>
        ) : null}
      </div>
      {moves.error ? (
        <LoadError error={moves.error} retry={moves.refetch} />
      ) : (
        <DataTable
          caption={t('movements.title')}
          columns={columns}
          data={rows}
          getRowId={(m) => m.id}
          loading={moves.isPending}
          onRowClick={(m) => setOpen(m.operation.id)}
          hasMore={moves.hasNextPage}
          loadingMore={moves.isFetchingNextPage}
          onLoadMore={() => void moves.fetchNextPage()}
          empty={
            <EmptyState
              icon={ArrowLeftRight}
              title={t('movements.empty')}
              description={t('movements.emptyBody')}
            />
          }
        />
      )}
      {open ? <OperationDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Invalida todo lo que muestra existencias después de un cambio. */
export function useStockRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ['inventory'] });
}

export function OperationDialog({
  warehouseId: initialWarehouse,
  onClose,
}: {
  warehouseId: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const { can } = useSession();
  const refresh = useStockRefresh();
  const kindLabel = useKindLabel();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<ManualKind>('receipt');
  const [warehouseId, setWarehouseId] = useState<string | null>(initialWarehouse);
  const [reason, setReason] = useState<StockReason>('initial_load');
  const [note, setNote] = useState('');
  const [allowNegative, setAllowNegative] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [opened, setOpened] = useState<string | null>(null);

  const q = (l: LineDraft) => decimalField(l.quantity) ?? l.quantity;
  const body = () => ({
    kind,
    warehouseId,
    reason,
    note: note.trim() || null,
    allowNegative,
    idempotencyKey,
    lines: lines.map((l) => {
      const base = {
        presentationId: l.presentationId,
        locationId: l.locationId,
        serials: serialList(l.serials),
      };
      const lot = l.lotCode.trim()
        ? { code: l.lotCode.trim(), expiresOn: l.expiresOn || null }
        : null;
      switch (kind) {
        case 'receipt':
        case 'return_in':
          return { ...base, quantity: q(l), status: l.status, lot };
        case 'issue':
          return { ...base, quantity: q(l), status: l.status, lotId: l.lotId };
        case 'adjustment':
          return {
            ...base,
            quantity: l.sign === '-' ? `-${q(l)}` : q(l),
            status: l.status,
            lotId: l.sign === '-' ? l.lotId : null,
            lot: l.sign === '+' ? lot : null,
          };
        case 'reclassify':
          return {
            ...base,
            quantity: q(l),
            lotId: l.lotId,
            fromStatus: l.status,
            toStatus: l.toStatus,
            toLocationId: l.toLocationId,
          };
      }
    }),
  });
  const save = useMutation({
    mutationFn: () => api<OperationDto>('inventory/operations', { method: 'POST', body: body() }),
    onSuccess: (op) => {
      refresh();
      toast({
        title:
          op.status === 'pending_approval'
            ? t('operations.sentForApproval', { number: op.number })
            : t('operations.posted', { number: op.number }),
      });
      setOpened(op.id);
    },
    onError: fromApi,
  });
  if (opened) return <OperationDrawer id={opened} onClose={onClose} />;
  const negativeAllowed =
    can('inventory.negative_stock') && (kind === 'issue' || kind === 'adjustment');
  return (
    <Dialog
      open
      size="lg"
      dirty={lines.length > 0}
      onOpenChange={(o) => !o && onClose()}
      title={t('operations.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!warehouseId || !lines.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('operations.register')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.kind')} hint={t(`kindHints.${kind}`)}>
          <Select
            value={kind}
            onChange={(e) => {
              const k = e.target.value as ManualKind;
              setKind(k);
              setReason(REASONS[k][0]!);
            }}
          >
            {MANUAL.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} onlyActive />
        </Field>
        <Field label={t('fields.reason')} error={errorOf('reason')}>
          <Select value={reason} onChange={(e) => setReason(e.target.value as StockReason)}>
            {REASONS[kind].map((r) => (
              <option key={r} value={r}>
                {t(`reasons.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {negativeAllowed ? (
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <Checkbox
              checked={allowNegative}
              onCheckedChange={(v) => setAllowNegative(v === true)}
            />
            <span>
              {t('allowNegative')}
              <span className="text-ink-3 block text-xs">{t('allowNegativeHint')}</span>
            </span>
          </label>
        ) : null}
        <div className="sm:col-span-2">
          <LineEditor
            lines={lines}
            onChange={setLines}
            mode={MODE[kind]}
            warehouseId={warehouseId}
            errorOf={errorOf}
          />
        </div>
      </div>
    </Dialog>
  );
}

export function OperationDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const format = useFormat();
  const qty = useQty();
  const kindLabel = useKindLabel();
  const refresh = useStockRefresh();
  const { showError } = useErrors();
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const op = useQuery({
    queryKey: ['inventory', 'operation', id],
    queryFn: () => api<OperationDto>(`inventory/operations/${id}`),
  });
  const queryClient = useQueryClient();
  const done = (d: OperationDto, message: string) => {
    queryClient.setQueryData(['inventory', 'operation', d.id], d);
    refresh();
    toast({ title: message });
  };
  const decide = useMutation({
    mutationFn: (action: 'approve' | 'reject') =>
      api<OperationDto>(`inventory/operations/${id}/${action}`, {
        method: 'POST',
        body: { version: op.data!.version, note: null },
      }),
    onSuccess: (d, action) =>
      done(d, t(action === 'approve' ? 'operations.approvedToast' : 'operations.rejectedToast')),
    onError: showError,
  });
  const reverse = useMutation({
    mutationFn: () =>
      api<OperationDto>(`inventory/operations/${id}/reverse`, {
        method: 'POST',
        body: { version: op.data!.version, reason: reason.trim(), idempotencyKey },
      }),
    onSuccess: (d) => {
      setReversing(false);
      done(d, t('operations.reversed', { number: d.number }));
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'operation', id] });
    },
    onError: showError,
  });
  const o = op.data;
  return (
    <Drawer
      open
      width={560}
      onOpenChange={(v) => !v && onClose()}
      title={o ? `${o.number} · ${kindLabel(o.kind)}` : t('operations.title')}
      footer={
        o && (o.can.approve || o.can.reverse) ? (
          <>
            {o.can.approve ? (
              <>
                <Button
                  loading={decide.isPending && decide.variables === 'reject'}
                  onClick={() => decide.mutate('reject')}
                >
                  {t('operations.reject')}
                </Button>
                <Button
                  variant="primary"
                  loading={decide.isPending && decide.variables === 'approve'}
                  onClick={() => decide.mutate('approve')}
                >
                  {t('operations.approve')}
                </Button>
              </>
            ) : null}
            {o.can.reverse ? (
              <Button variant="danger" onClick={() => setReversing(true)}>
                {t('operations.reverse')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {op.error ? (
        <LoadError error={op.error} retry={op.refetch} />
      ) : !o ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          {o.status === 'pending_approval' ? (
            <Banner tone="warn">{t('operations.pendingBanner')}</Banner>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Info label={t('fields.status')}>
              <OperationStatusBadge status={o.status} />
            </Info>
            <Info label={t('fields.warehouse')}>
              {o.warehouse.name} · {o.branch.name}
            </Info>
            {o.reason ? <Info label={t('fields.reason')}>{t(`reasons.${o.reason}`)}</Info> : null}
            <Info label={t('fields.createdBy')}>
              {o.createdBy?.name ?? '—'} · {format.dateTime(o.createdAt)}
            </Info>
            {o.decidedBy ? (
              <Info label={t('fields.decidedBy')}>
                {o.decidedBy.name} · {o.decidedAt ? format.dateTime(o.decidedAt) : ''}
              </Info>
            ) : null}
            {o.source ? (
              <Info label={t('fields.source')}>
                {t(
                  `sources.${o.source.type === 'purchase_return' ? 'purchase_return' : o.source.type === 'purchase_receipt' ? 'purchase_receipt' : 'other'}`,
                )}{' '}
                {o.source.number ?? ''}
              </Info>
            ) : null}
            {o.reversalOf ? (
              <Info label={t('fields.reversalOf')}>{o.reversalOf.number}</Info>
            ) : null}
            {o.reversedBy ? (
              <Info label={t('fields.reversedBy')}>{o.reversedBy.number}</Info>
            ) : null}
            {o.transfer ? <Info label={t('fields.transfer')}>{o.transfer.number}</Info> : null}
            {o.count ? <Info label={t('fields.count')}>{o.count.number}</Info> : null}
            {o.allowNegative ? <Info label={t('allowNegative')}>{tc('common.yes')}</Info> : null}
            {o.note ? (
              <div className="col-span-2">
                <dt className="text-ink-3 text-xs">{t('fields.note')}</dt>
                <dd>{o.note}</dd>
              </div>
            ) : null}
          </dl>
          <ul className="flex flex-col gap-2">
            {o.lines.map((l) => (
              <li key={l.id} className="border-line flex items-start gap-3 rounded-md border p-2.5">
                <div className="min-w-0 flex-1">
                  <ItemCell item={l.item} />
                  <p className="text-ink-3 mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                    <StockStatusBadge status={l.status} />
                    {[
                      l.location?.code,
                      l.lot ? `${t('fields.lot')} ${l.lot.code}` : null,
                      l.lot?.expiresOn ? format.day(l.lot.expiresOn) : null,
                      l.serials.length ? l.serials.join(', ') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="text-right">
                  <p
                    className={
                      Number(l.quantity) < 0 ? 'text-danger tabular-nums' : 'text-ok tabular-nums'
                    }
                  >
                    {signed(qty(l.quantity, l.item.baseUnit))}
                  </p>
                  {l.presentation && l.presentation.factor !== '1' ? (
                    <p className="text-ink-3 text-xs">
                      {t('presentationQuantity', {
                        quantity: format.number(Number(l.presentation.quantity)),
                        name: l.presentation.name,
                        factor: format.number(Number(l.presentation.factor)),
                      })}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {reversing ? (
        <Dialog
          open
          onOpenChange={(v) => !v && setReversing(false)}
          title={t('operations.reverseTitle', { number: o?.number ?? '' })}
          description={t('operations.reverseBody')}
          footer={
            <>
              <Button onClick={() => setReversing(false)}>{tc('ui.cancel')}</Button>
              <Button
                variant="danger"
                disabled={!reason.trim()}
                loading={reverse.isPending}
                onClick={() => reverse.mutate()}
              >
                {t('operations.reverse')}
              </Button>
            </>
          }
        >
          <Field label={t('fields.reverseReason')} required>
            <Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Dialog>
      ) : null}
    </Drawer>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-3 text-xs">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
