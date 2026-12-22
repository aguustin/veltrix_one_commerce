'use client';

import {
  StockCountStatus,
  type CountDto,
  type CountLineDto,
  type CountPage,
  type CountRow,
} from '@commerce/contracts';
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  toast,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { CategoryPicker } from '../catalog/common';
import { ItemCell, OperationStatusBadge, useQty, WarehouseSelect } from './common';
import { OperationDrawer, useStockRefresh } from './operations';

const TONE: Record<StockCountStatus, Tone> = {
  open: 'accent',
  pending_approval: 'warn',
  posted: 'ok',
  cancelled: 'neutral',
};

function CountStatusBadge({ status }: { status: StockCountStatus }) {
  const t = useTranslations('inventory.countStatus');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

export function CountsPage() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const format = useFormat();
  const router = useRouter();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['inventory', 'counts', { warehouseId, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (warehouseId) p.set('warehouseId', warehouseId);
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<CountPage>(`inventory/counts?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<CountRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: c } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{c.number}</span>
            <span className="text-ink-3 text-xs">{format.dateTime(c.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'warehouse',
        header: t('fields.warehouse'),
        meta: { label: t('fields.warehouse') },
        cell: ({ row: { original: c } }) => (
          <span className="flex flex-col">
            <span>{c.warehouse.name}</span>
            <span className="text-ink-3 text-xs">
              {[c.category?.name, c.blind ? t('counts.blind') : null].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'progress',
        header: t('counts.progress'),
        meta: { label: t('counts.progress') },
        cell: ({ row: { original: c } }) => (
          <span className="tabular-nums">
            {c.progress.counted} / {c.progress.total}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: c } }) => <CountStatusBadge status={c.status} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('counts.title')}
        description={t('counts.description')}
        actions={
          can('inventory.count') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('counts.new')}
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
          {StockCountStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`countStatus.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('counts.title')}
          columns={columns}
          data={rows}
          getRowId={(c) => c.id}
          loading={list.isPending}
          onRowClick={(c) => router.push(`/inventory/counts/${c.id}`)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={ClipboardList}
              title={t('counts.empty')}
              description={t('counts.emptyBody')}
            />
          }
        />
      )}
      {creating ? <CountDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

function CountDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const router = useRouter();
  const refresh = useStockRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [blind, setBlind] = useState(false);
  const [note, setNote] = useState('');
  const create = useMutation({
    mutationFn: () =>
      api<CountDto>('inventory/counts', {
        method: 'POST',
        body: { warehouseId, categoryId, blind, note: note.trim() || null, variantIds: [] },
      }),
    onSuccess: (c) => {
      refresh();
      router.push(`/inventory/counts/${c.id}`);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('counts.new')}
      description={t('counts.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!warehouseId}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            {t('counts.start')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('fields.warehouse')} required error={errorOf('warehouseId')}>
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} onlyActive />
        </Field>
        <Field
          label={t('fields.category')}
          hint={t('counts.categoryHint')}
          error={errorOf('categoryId') ?? errorOf('variantIds')}
        >
          <CategoryPicker
            value={categoryId}
            onChange={setCategoryId}
            placeholder={t('counts.wholeWarehouse')}
          />
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            {t('counts.blind')}
            <span className="text-ink-3 block text-xs">{t('counts.blindHint')}</span>
          </span>
          <Switch checked={blind} onCheckedChange={setBlind} />
        </label>
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

export function CountDetailPage({ id }: { id: string }) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const qty = useQty();
  const format = useFormat();
  const { locale } = format;
  const queryClient = useQueryClient();
  const refresh = useStockRefresh();
  const { showError } = useErrors();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [asZero, setAsZero] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [openOp, setOpenOp] = useState(false);
  const count = useQuery({
    queryKey: ['inventory', 'count', id],
    queryFn: () => api<CountDto>(`inventory/counts/${id}`),
  });
  const c = count.data;
  const apply = (d: CountDto) => {
    queryClient.setQueryData(['inventory', 'count', id], d);
    refresh();
  };
  const saveLines = useMutation({
    mutationFn: (lines: { lineId: string; countedQuantity: string | null }[]) =>
      api<CountDto>(`inventory/counts/${id}/lines`, { method: 'PUT', body: { lines } }),
    onSuccess: (d, lines) => {
      apply(d);
      setDrafts((all) => {
        const next = { ...all };
        for (const l of lines) delete next[l.lineId];
        return next;
      });
    },
    onError: showError,
  });
  const submit = useMutation({
    mutationFn: () =>
      api<CountDto>(`inventory/counts/${id}/submit`, {
        method: 'POST',
        body: { version: c!.version, uncountedAsZero: asZero },
      }),
    onSuccess: (d) => {
      setSubmitting(false);
      apply(d);
      toast({
        title: d.status === 'posted' ? t('counts.posted') : t('counts.sentForApproval'),
      });
    },
    onError: showError,
  });
  const cancel = useMutation({
    mutationFn: () =>
      api<CountDto>(`inventory/counts/${id}/cancel`, {
        method: 'POST',
        body: { version: c!.version },
      }),
    onSuccess: (d) => {
      setCancelling(false);
      apply(d);
    },
    onError: showError,
  });
  const pending = Object.entries(drafts).map(([lineId, raw]) => ({
    lineId,
    countedQuantity: raw.trim() === '' ? null : (decimalField(raw) ?? raw),
  }));
  const visible = (c?.lines ?? []).filter(
    (l) =>
      !q ||
      `${l.item.productName} ${l.item.variantLabel} ${l.item.sku ?? ''} ${l.lot?.code ?? ''}`
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  const columns: ColumnDef<CountLineDto>[] = [
    {
      id: 'item',
      header: t('fields.item'),
      meta: { label: t('fields.item') },
      cell: ({ row: { original: l } }) => (
        <span className="flex flex-col">
          <ItemCell item={l.item} />
          {l.location || l.lot ? (
            <span className="text-ink-3 text-xs">
              {[l.location?.code, l.lot ? `${t('fields.lot')} ${l.lot.code}` : null]
                .filter(Boolean)
                .join(' · ')}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'expected',
      header: t('counts.expected'),
      meta: { label: t('counts.expected') },
      cell: ({ row: { original: l } }) =>
        l.expectedQuantity === null ? (
          <span className="text-ink-3 text-xs">{t('counts.hidden')}</span>
        ) : (
          <span className="tabular-nums">{qty(l.expectedQuantity, l.item.baseUnit)}</span>
        ),
    },
    {
      id: 'counted',
      header: t('counts.counted'),
      meta: { label: t('counts.counted') },
      cell: ({ row: { original: l } }) =>
        c?.can.count ? (
          <Input
            aria-label={t('counts.countedOf', { name: l.item.productName })}
            className="h-8 w-28"
            inputMode="decimal"
            value={drafts[l.id] ?? editableDecimal(l.countedQuantity, locale)}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDrafts((d) => ({ ...d, [l.id]: e.target.value }))}
          />
        ) : (
          <span className="tabular-nums">
            {l.countedQuantity === null ? '—' : qty(l.countedQuantity, l.item.baseUnit)}
          </span>
        ),
    },
    {
      id: 'difference',
      header: t('counts.difference'),
      meta: { label: t('counts.difference') },
      cell: ({ row: { original: l } }) =>
        l.difference === null || Number(l.difference) === 0 ? (
          ''
        ) : (
          <span
            className={
              Number(l.difference) < 0 ? 'text-danger tabular-nums' : 'text-ok tabular-nums'
            }
          >
            {Number(l.difference) > 0 ? '+' : ''}
            {qty(l.difference, l.item.baseUnit)}
          </span>
        ),
    },
    {
      id: 'by',
      header: t('counts.countedBy'),
      meta: { label: t('counts.countedBy') },
      cell: ({ row: { original: l } }) =>
        l.countedBy ? (
          <span className="text-ink-3 text-xs">
            {l.countedBy.name}
            {l.countedAt ? ` · ${format.time(l.countedAt)}` : ''}
          </span>
        ) : (
          ''
        ),
    },
  ];
  if (count.error) return <LoadError error={count.error} retry={count.refetch} />;
  if (!c) return <Skeleton className="h-64" />;
  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('counts.breadcrumbs')}
            items={[
              <Link key="c" href="/inventory/counts" className="hover:underline">
                {t('counts.title')}
              </Link>,
            ]}
          />
        }
        title={`${c.number} · ${c.warehouse.name}`}
        description={[c.category?.name, c.blind ? t('counts.blind') : null, c.note]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {c.can.count ? (
              <>
                <Button onClick={() => setCancelling(true)}>{t('counts.cancel')}</Button>
                <Button
                  disabled={!pending.length}
                  loading={saveLines.isPending}
                  onClick={() => saveLines.mutate(pending)}
                >
                  {t('counts.saveCounted', { count: pending.length })}
                </Button>
                <Button
                  variant="primary"
                  disabled={pending.length > 0}
                  onClick={() => setSubmitting(true)}
                >
                  {t('counts.submit')}
                </Button>
              </>
            ) : null}
            {c.operation ? (
              <Button onClick={() => setOpenOp(true)}>
                {t('counts.seeOperation', { number: c.operation.number })}
              </Button>
            ) : null}
          </>
        }
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <CountStatusBadge status={c.status} />
          <span>
            {t('counts.progress')}:{' '}
            <span className="tabular-nums">
              {c.progress.counted} / {c.progress.total}
            </span>
          </span>
          {c.operation ? <OperationStatusBadge status={c.operation.status} /> : null}
          <Input
            type="search"
            className="ml-auto w-64"
            placeholder={t('stock.search')}
            aria-label={t('stock.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </Card>
      <DataTable
        caption={c.number}
        columns={columns}
        data={visible}
        getRowId={(l) => l.id}
        empty={<EmptyState icon={ClipboardList} title={t('counts.noLines')} />}
      />
      <Dialog
        open={submitting}
        onOpenChange={setSubmitting}
        title={t('counts.submitTitle')}
        description={t('counts.submitBody')}
        footer={
          <>
            <Button onClick={() => setSubmitting(false)}>{tc('ui.cancel')}</Button>
            <Button variant="primary" loading={submit.isPending} onClick={() => submit.mutate()}>
              {t('counts.submit')}
            </Button>
          </>
        }
      >
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={asZero} onCheckedChange={(v) => setAsZero(v === true)} />
          <span>
            {t('counts.uncountedAsZero', { count: c.progress.total - c.progress.counted })}
            <span className="text-ink-3 block text-xs">{t('counts.uncountedAsZeroHint')}</span>
          </span>
        </label>
      </Dialog>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t('counts.cancelTitle')}
        description={t('counts.cancelBody')}
        confirmLabel={t('counts.cancel')}
        danger
        loading={cancel.isPending}
        onConfirm={() => cancel.mutate()}
      />
      {openOp && c.operation ? (
        <OperationDrawer
          id={c.operation.id}
          onClose={() => {
            setOpenOp(false);
            void count.refetch();
          }}
        />
      ) : null}
    </>
  );
}
