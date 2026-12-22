'use client';

import type { StockFilter, StockPage, StockRow } from '@commerce/contracts';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  Input,
  PageHeader,
  Segmented,
  Skeleton,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Boxes, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { CategoryPicker } from '../catalog/common';
import {
  ItemCell,
  itemLabel,
  StockStatusBadge,
  useQty,
  useStockDetail,
  WarehouseSelect,
} from './common';
import { OperationDialog } from './operations';

const FILTERS: StockFilter[] = ['all', 'with_stock', 'low', 'reserved', 'unavailable', 'negative'];

export function StockPageView() {
  const t = useTranslations('inventory');
  const { can } = useSession();
  const qty = useQty();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [filter, setFilter] = useState<StockFilter>('all');
  const [open, setOpen] = useState<StockRow | null>(null);
  const [creating, setCreating] = useState(false);
  const query = useDebounced(q, 250);
  const stock = useInfiniteQuery({
    queryKey: ['inventory', 'stock', 'list', { warehouseId, query, categoryId, filter }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50', filter });
      if (warehouseId) params.set('warehouseId', warehouseId);
      if (query) params.set('q', query);
      if (categoryId) params.set('categoryId', categoryId);
      if (pageParam) params.set('cursor', pageParam);
      return api<StockPage>(`inventory/stock?${params}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => stock.data?.pages.flatMap((p) => p.items) ?? [], [stock.data]);
  const num = (v: string, unit: string, tone?: 'danger') => (
    <span className={tone && Number(v) < 0 ? 'text-danger tabular-nums' : 'tabular-nums'}>
      {qty(v, unit)}
    </span>
  );
  const columns = useMemo<ColumnDef<StockRow>[]>(
    () => [
      {
        id: 'item',
        header: t('fields.item'),
        meta: { label: t('fields.item') },
        cell: ({ row: { original: r } }) => <ItemCell item={r.item} />,
      },
      {
        id: 'physical',
        header: t('levels.physical'),
        meta: { label: t('levels.physical') },
        cell: ({ row: { original: r } }) => num(r.physical, r.item.baseUnit, 'danger'),
      },
      {
        id: 'reserved',
        header: t('levels.reserved'),
        meta: { label: t('levels.reserved') },
        cell: ({ row: { original: r } }) => num(r.reserved, r.item.baseUnit),
      },
      {
        id: 'available',
        header: t('levels.available'),
        meta: { label: t('levels.available') },
        cell: ({ row: { original: r } }) => (
          <span className="flex items-center gap-2">
            <span className="font-medium">{num(r.available, r.item.baseUnit, 'danger')}</span>
            {r.low ? <Badge tone="warn">{t('low')}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'unavailable',
        header: t('levels.unavailable'),
        meta: { label: t('levels.unavailable') },
        cell: ({ row: { original: r } }) =>
          Number(r.unavailable) ? num(r.unavailable, r.item.baseUnit) : '',
      },
      {
        id: 'inTransit',
        header: t('levels.inTransit'),
        meta: { label: t('levels.inTransit') },
        cell: ({ row: { original: r } }) =>
          Number(r.inTransit) ? num(r.inTransit, r.item.baseUnit) : '',
      },
      {
        id: 'min',
        header: t('fields.minQuantity'),
        meta: { label: t('fields.minQuantity') },
        cell: ({ row: { original: r } }) =>
          r.minQuantity !== null ? num(r.minQuantity, r.item.baseUnit) : '',
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `num` depende de qty
    [t, qty],
  );
  return (
    <>
      <PageHeader
        title={t('stock.title')}
        description={t('stock.description')}
        actions={
          can('inventory.move') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('operations.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-64">
          <WarehouseSelect value={warehouseId} onChange={setWarehouseId} allowAll />
        </div>
        <Input
          type="search"
          className="w-64"
          placeholder={t('stock.search')}
          aria-label={t('stock.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="w-56">
          <CategoryPicker
            value={categoryId}
            onChange={setCategoryId}
            placeholder={t('allCategories')}
          />
        </div>
        <Segmented
          label={t('stock.filter')}
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((f) => ({ value: f, label: t(`filters.${f}`) }))}
        />
      </div>
      {stock.error ? (
        <LoadError error={stock.error} retry={stock.refetch} />
      ) : (
        <DataTable
          caption={t('stock.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.item.variantId}
          loading={stock.isPending}
          onRowClick={setOpen}
          hasMore={stock.hasNextPage}
          loadingMore={stock.isFetchingNextPage}
          onLoadMore={() => void stock.fetchNextPage()}
          empty={
            <EmptyState icon={Boxes} title={t('stock.empty')} description={t('stock.emptyBody')} />
          }
        />
      )}
      {open ? <StockDrawer row={open} onClose={() => setOpen(null)} /> : null}
      {creating ? (
        <OperationDialog warehouseId={warehouseId} onClose={() => setCreating(false)} />
      ) : null}
    </>
  );
}

function StockDrawer({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const t = useTranslations('inventory');
  const qty = useQty();
  const format = useFormat();
  const detail = useStockDetail(row.item.variantId);
  const unit = row.item.baseUnit;
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={itemLabel(row.item)}>
      {detail.error ? (
        <LoadError error={detail.error} retry={detail.refetch} />
      ) : !detail.data ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-5 text-sm">
          <section>
            <h3 className="mb-2 font-medium">{t('stock.byWarehouse')}</h3>
            {detail.data.warehouses.length ? (
              <ul className="flex flex-col gap-2">
                {detail.data.warehouses.map((w) => (
                  <li key={w.warehouse.id} className="border-line rounded-md border p-3">
                    <p className="font-medium">
                      {w.warehouse.name}
                      <span className="text-ink-3 font-normal"> · {w.branch.name}</span>
                    </p>
                    <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                      {(
                        [
                          ['physical', w.physical],
                          ['reserved', w.reserved],
                          ['available', w.available],
                          ['quarantine', w.quarantine],
                          ['damaged', w.damaged],
                          ['inTransit', w.inTransit],
                        ] as const
                      ).map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-ink-3">{t(`levels.${k}`)}</dt>
                          <dd
                            className={Number(v) < 0 ? 'text-danger tabular-nums' : 'tabular-nums'}
                          >
                            {qty(v, unit)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {w.rule ? (
                      <p className="text-ink-3 mt-2 text-xs">
                        {t('stock.rule', {
                          min: qty(w.rule.minQuantity, unit),
                          target: qty(w.rule.targetQuantity, unit),
                        })}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-3">{t('stock.noStock')}</p>
            )}
          </section>
          {detail.data.balances.length ? (
            <section>
              <h3 className="mb-2 font-medium">{t('stock.balances')}</h3>
              <table className="w-full text-xs">
                <thead className="text-ink-3 text-left">
                  <tr>
                    <th className="py-1 font-normal">{t('fields.warehouse')}</th>
                    <th className="py-1 font-normal">{t('fields.location')}</th>
                    <th className="py-1 font-normal">{t('fields.lot')}</th>
                    <th className="py-1 font-normal">{t('fields.status')}</th>
                    <th className="py-1 text-right font-normal">{t('fields.quantity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.balances.map((b, i) => (
                    <tr key={i} className="border-line border-t">
                      <td className="py-1.5">{b.warehouse.name}</td>
                      <td>{b.location?.code ?? '—'}</td>
                      <td>
                        {b.lot ? (
                          <>
                            {b.lot.code}
                            {b.lot.expiresOn ? (
                              <span className="text-ink-3"> · {format.day(b.lot.expiresOn)}</span>
                            ) : null}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <StockStatusBadge status={b.status} />
                      </td>
                      <td className="text-right tabular-nums">{qty(b.quantity, unit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          {detail.data.serials.length ? (
            <section>
              <h3 className="mb-2 font-medium">{t('stock.serials')}</h3>
              <ul className="flex flex-wrap gap-1.5">
                {detail.data.serials.map((s) => (
                  <li key={s.id}>
                    <Badge tone={s.status === 'in_transit' ? 'warn' : 'neutral'}>
                      {s.serial}
                      {s.warehouse ? ` · ${s.warehouse.name}` : ''}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <Link
            className="text-accent text-sm hover:underline"
            href={`/inventory/operations?view=movements&variantId=${row.item.variantId}`}
          >
            {t('stock.seeMovements')}
          </Link>
        </div>
      )}
    </Drawer>
  );
}
