'use client';

import {
  StockReservationStatus,
  type ReservationDto,
  type ReservationPage,
  type Sellable,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  toast,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { Lock, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { SellablePicker, sellableLabel } from '../catalog/common';
import { ItemCell, useQty, WarehouseSelect } from './common';
import { useStockRefresh } from './operations';

const TONE: Record<StockReservationStatus, Tone> = {
  active: 'accent',
  released: 'neutral',
  consumed: 'ok',
  expired: 'warn',
};

export function ReservationsPage() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const format = useFormat();
  const qty = useQty();
  const refresh = useStockRefresh();
  const { showError } = useErrors();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [status, setStatus] = useState('active');
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['inventory', 'reservations', { warehouseId, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<ReservationPage>(`inventory/reservations?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const release = useMutation({
    mutationFn: (r: ReservationDto) =>
      api<ReservationDto>(`inventory/reservations/${r.id}/release`, {
        method: 'POST',
        body: { version: r.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('reservations.released') });
    },
    onError: showError,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ReservationDto>[]>(
    () => [
      {
        id: 'item',
        header: t('fields.item'),
        meta: { label: t('fields.item') },
        cell: ({ row: { original: r } }) => <ItemCell item={r.item} />,
      },
      {
        id: 'warehouse',
        header: t('fields.warehouse'),
        meta: { label: t('fields.warehouse') },
        cell: ({ row: { original: r } }) => r.warehouse.name,
      },
      {
        id: 'quantity',
        header: t('fields.quantity'),
        meta: { label: t('fields.quantity') },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">{qty(r.quantity, r.item.baseUnit)}</span>
        ),
      },
      {
        id: 'expires',
        header: t('reservations.expiresAt'),
        meta: { label: t('reservations.expiresAt') },
        cell: ({ row: { original: r } }) =>
          r.expiresAt ? (
            <span className="text-xs">{format.dateTime(r.expiresAt)}</span>
          ) : (
            <span className="text-ink-3 text-xs">{t('reservations.noExpiry')}</span>
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: r } }) => (
          <Badge tone={TONE[r.status]}>{t(`reservationStatus.${r.status}`)}</Badge>
        ),
      },
      {
        id: 'note',
        header: t('fields.note'),
        meta: { label: t('fields.note') },
        cell: ({ row: { original: r } }) => (
          <span className="text-ink-2 text-xs">
            {[r.note, r.createdBy?.name].filter(Boolean).join(' · ')}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row: { original: r } }) =>
          r.status === 'active' && can('inventory.move') ? (
            <Button
              size="sm"
              loading={release.isPending && release.variables?.id === r.id}
              onClick={(e) => {
                e.stopPropagation();
                release.mutate(r);
              }}
            >
              {t('reservations.release')}
            </Button>
          ) : null,
      },
    ],
    [t, format, qty, can, release],
  );
  return (
    <>
      <PageHeader
        title={t('reservations.title')}
        description={t('reservations.description')}
        actions={
          can('inventory.move') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('reservations.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Select
          className="w-48"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {StockReservationStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`reservationStatus.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('reservations.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Lock}
              title={t('reservations.empty')}
              description={t('reservations.emptyBody')}
            />
          }
        />
      )}
      {creating ? <ReservationDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

function ReservationDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const refresh = useStockRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [item, setItem] = useState<Sellable | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<ReservationDto>('inventory/reservations', {
        method: 'POST',
        body: {
          warehouseId,
          presentationId: item?.presentationId,
          quantity: decimalField(quantity) ?? quantity,
          ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
          note: note.trim() || null,
          idempotencyKey,
        },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('reservations.created') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('reservations.new')}
      description={t('reservations.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!warehouseId || !item}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('reservations.reserve')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} onlyActive />
        </Field>
        <Field label={t('fields.item')} required error={errorOf('presentationId')}>
          <SellablePicker
            value={item?.presentationId ?? null}
            onChange={setItem}
            selectedLabel={item ? sellableLabel(item) : undefined}
          />
        </Field>
        <Field label={t('fields.quantity')} required error={errorOf('quantity')}>
          <Input
            value={quantity}
            inputMode="decimal"
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        <Field
          label={t('reservations.expiresAt')}
          hint={t('reservations.expiresHint')}
          error={errorOf('expiresAt')}
        >
          <Input
            type="datetime-local"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </Field>
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
