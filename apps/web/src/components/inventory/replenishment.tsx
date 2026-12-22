'use client';

import type { ReplenishmentPage, ReplenishmentRow } from '@commerce/contracts';
import {
  Button,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Segmented,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  ItemCell,
  itemLabel,
  useQty,
  useWarehouses,
  WarehouseSelect,
  type LineDraft,
} from './common';
import { useStockRefresh } from './operations';
import { TransferDialog } from './transfers';

type RuleDraft = { min: string; target: string };

export function ReplenishmentPage() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const qty = useQty();
  const { locale } = useFormat();
  const refresh = useStockRefresh();
  const warehouses = useWarehouses();
  const { fromApi } = useFormErrors();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [onlyBelow, setOnlyBelow] = useState<'below' | 'all'>('below');
  const [q, setQ] = useState('');
  const [rules, setRules] = useState<Record<string, RuleDraft>>({});
  const [suggested, setSuggested] = useState<Record<string, string>>({});
  const [transfer, setTransfer] = useState<LineDraft[] | null>(null);
  const query = useDebounced(q, 250);
  useEffect(() => {
    if (!warehouseId && warehouses.data?.[0]) setWarehouseId(warehouses.data[0].id);
  }, [warehouseId, warehouses.data]);
  const list = useInfiniteQuery({
    queryKey: ['inventory', 'replenishment', { warehouseId, onlyBelow, query }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({
        limit: '100',
        warehouseId: warehouseId!,
        onlyBelow: String(onlyBelow === 'below'),
      });
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<ReplenishmentPage>(`inventory/replenishment?${p}`);
    },
    enabled: !!warehouseId,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const editable = can('inventory.move');
  const save = useMutation({
    mutationFn: () =>
      api('inventory/replenishment/rules', {
        method: 'PUT',
        body: {
          warehouseId,
          rules: Object.entries(rules).map(([variantId, r]) => ({
            variantId,
            minQuantity: r.min.trim() === '' ? null : (decimalField(r.min) ?? r.min),
            targetQuantity: r.target.trim() === '' ? null : (decimalField(r.target) ?? r.target),
          })),
        },
      }),
    onSuccess: () => {
      setRules({});
      refresh();
      toast({ title: t('replenishment.saved') });
    },
    onError: fromApi,
  });
  const ruleOf = (r: ReplenishmentRow): RuleDraft =>
    rules[r.item.variantId] ?? {
      min: editableDecimal(r.minQuantity, locale),
      target: editableDecimal(r.targetQuantity, locale),
    };
  const setRule = (r: ReplenishmentRow, patch: Partial<RuleDraft>) =>
    setRules((all) => ({ ...all, [r.item.variantId]: { ...ruleOf(r), ...patch } }));
  const suggestionOf = (r: ReplenishmentRow) =>
    suggested[r.item.variantId] ?? editableDecimal(r.suggested, locale);
  const columns: ColumnDef<ReplenishmentRow>[] = [
    {
      id: 'item',
      header: t('fields.item'),
      meta: { label: t('fields.item') },
      cell: ({ row: { original: r } }) => <ItemCell item={r.item} />,
    },
    {
      id: 'available',
      header: t('levels.available'),
      meta: { label: t('levels.available') },
      cell: ({ row: { original: r } }) => (
        <span className={Number(r.available) < 0 ? 'text-danger tabular-nums' : 'tabular-nums'}>
          {qty(r.available, r.item.baseUnit)}
        </span>
      ),
    },
    {
      id: 'transit',
      header: t('levels.inTransit'),
      meta: { label: t('levels.inTransit') },
      cell: ({ row: { original: r } }) =>
        Number(r.inTransit) ? (
          <span className="tabular-nums">{qty(r.inTransit, r.item.baseUnit)}</span>
        ) : (
          ''
        ),
    },
    ...(['min', 'target'] as const).map((k): ColumnDef<ReplenishmentRow> => ({
      id: k,
      header: t(k === 'min' ? 'fields.minQuantity' : 'fields.targetQuantity'),
      meta: { label: t(k === 'min' ? 'fields.minQuantity' : 'fields.targetQuantity') },
      cell: ({ row: { original: r } }) =>
        editable ? (
          <Input
            aria-label={`${t(k === 'min' ? 'fields.minQuantity' : 'fields.targetQuantity')} · ${itemLabel(r.item)}`}
            className="h-8 w-24"
            inputMode="decimal"
            value={ruleOf(r)[k]}
            onChange={(e) => setRule(r, { [k]: e.target.value })}
          />
        ) : (
          <span className="tabular-nums">{ruleOf(r)[k]}</span>
        ),
    })),
    {
      id: 'suggested',
      header: t('replenishment.suggested'),
      meta: { label: t('replenishment.suggested') },
      cell: ({ row: { original: r } }) => (
        <Input
          aria-label={`${t('replenishment.suggested')} · ${itemLabel(r.item)}`}
          className="h-8 w-24"
          inputMode="decimal"
          value={suggestionOf(r)}
          onChange={(e) => setSuggested((s) => ({ ...s, [r.item.variantId]: e.target.value }))}
        />
      ),
    },
  ];
  const toTransfer = rows
    .filter((r) => r.item.basePresentationId && Number(decimalField(suggestionOf(r)) ?? 0) > 0)
    .map((r): LineDraft => ({
      key: r.item.variantId,
      presentationId: r.item.basePresentationId!,
      variantId: r.item.variantId,
      label: itemLabel(r.item),
      quantity: suggestionOf(r),
      sign: '+',
      lotId: null,
      lotCode: '',
      expiresOn: '',
      status: 'sellable',
      toStatus: 'sellable',
      locationId: null,
      toLocationId: null,
      serials: '',
    }));
  const dirty = Object.keys(rules).length;
  return (
    <>
      <PageHeader
        title={t('replenishment.title')}
        description={t('replenishment.description')}
        actions={
          <>
            {editable ? (
              <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                {t('replenishment.saveRules', { count: dirty })}
              </Button>
            ) : null}
            {can('inventory.transfer') ? (
              <Button
                variant="primary"
                disabled={!toTransfer.length}
                onClick={() => setTransfer(toTransfer)}
              >
                {t('replenishment.createTransfer', { count: toTransfer.length })}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} />
        </div>
        <Segmented
          label={t('replenishment.show')}
          value={onlyBelow}
          onChange={setOnlyBelow}
          options={[
            { value: 'below', label: t('replenishment.onlyBelow') },
            { value: 'all', label: t('replenishment.allItems') },
          ]}
        />
        <Input
          type="search"
          className="w-64"
          placeholder={t('stock.search')}
          aria-label={t('stock.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('replenishment.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.item.variantId}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={TrendingUp}
              title={
                onlyBelow === 'below' ? t('replenishment.emptyBelow') : t('replenishment.empty')
              }
              description={t('replenishment.emptyBody')}
            />
          }
        />
      )}
      {transfer && warehouseId ? (
        <TransferDialog
          initial={{ destinationWarehouseId: warehouseId, lines: transfer }}
          onClose={() => setTransfer(null)}
          onCreated={() => {
            setTransfer(null);
            setSuggested({});
          }}
        />
      ) : null}
    </>
  );
}
