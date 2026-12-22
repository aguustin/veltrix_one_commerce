'use client';

import {
  IvaRate,
  UnitOfMeasure,
  type ProductDetail,
  type ProductPage,
  type ProductRow,
  type ProductStatus,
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
  Segmented,
  Select,
  Switch,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Package, Plus, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  BrandPicker,
  CategoryPicker,
  StatusBadge,
  blank,
  useIvaLabel,
  usePriceLists,
} from './common';

type StatusFilter = 'all' | ProductStatus;

export function ProductsPage() {
  const t = useTranslations('catalog');
  const router = useRouter();
  const { can } = useSession();
  const format = useFormat();
  const ivaLabel = useIvaLabel();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brandId, setBrandId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const query = useDebounced(q, 250);
  const products = useInfiniteQuery({
    queryKey: ['catalog', 'products', { query, status, categoryId, brandId }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (query) params.set('q', query);
      if (status !== 'all') params.set('status', status);
      if (categoryId) params.set('categoryId', categoryId);
      if (brandId) params.set('brandId', brandId);
      if (pageParam) params.set('cursor', pageParam);
      return api<ProductPage>(`products?${params}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => products.data?.pages.flatMap((p) => p.items) ?? [], [products.data]);

  const columns = useMemo<ColumnDef<ProductRow>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('fields.name'),
        meta: { label: t('fields.name') },
        cell: ({ row: { original: p } }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{p.name}</span>
            {p.kind === 'variants' ? (
              <span className="text-ink-3 text-xs">
                {t('variantCount', { count: p.variantCount })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'code',
        header: t('fields.skuOrCode'),
        meta: { label: t('fields.skuOrCode') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-2 tabular-nums">
            {[p.sku, p.barcode].filter(Boolean).join(' · ')}
          </span>
        ),
      },
      {
        id: 'category',
        header: t('fields.category'),
        meta: { label: t('fields.category') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-2 truncate">{p.category?.path ?? ''}</span>
        ),
      },
      {
        id: 'brand',
        header: t('fields.brand'),
        meta: { label: t('fields.brand') },
        cell: ({ row: { original: p } }) => p.brand?.name ?? '',
      },
      {
        accessorKey: 'ivaRate',
        header: t('fields.ivaRate'),
        meta: { label: t('fields.ivaRate') },
        cell: ({ row: { original: p } }) =>
          p.ivaRate ? ivaLabel(p.ivaRate) : <Badge tone="warn">{ivaLabel(null)}</Badge>,
      },
      {
        accessorKey: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: p } }) => <StatusBadge status={p.status} />,
      },
      {
        accessorKey: 'updatedAt',
        header: t('fields.updatedAt'),
        meta: { label: t('fields.updatedAt') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-3 text-xs">{format.relative(p.updatedAt)}</span>
        ),
      },
    ],
    [t, format, ivaLabel],
  );

  return (
    <>
      <PageHeader
        title={t('products.title')}
        description={t('products.description')}
        actions={
          can('catalog.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('products.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="relative w-72 max-w-full">
          <Search
            size={16}
            aria-hidden
            className="text-ink-3 pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
          />
          <Input
            aria-label={t('products.search')}
            placeholder={t('products.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-8"
          />
        </div>
        <Segmented
          label={t('fields.status')}
          value={status}
          onChange={setStatus}
          options={(['all', 'active', 'draft', 'inactive'] as const).map((s) => ({
            value: s,
            label: s === 'all' ? t('products.all') : t(`status.${s}`),
          }))}
        />
        <div className="w-56">
          <CategoryPicker
            value={categoryId}
            onChange={setCategoryId}
            placeholder={t('fields.category')}
          />
        </div>
        <div className="w-44">
          <BrandPicker value={brandId} onChange={setBrandId} placeholder={t('fields.brand')} />
        </div>
      </div>
      {products.error ? (
        <LoadError error={products.error} retry={products.refetch} />
      ) : (
        <DataTable
          caption={t('products.title')}
          columns={columns}
          data={rows}
          getRowId={(p) => p.id}
          loading={products.isPending}
          onRowClick={(p) => router.push(`/catalog/products/${p.id}`)}
          keyboard
          hasMore={products.hasNextPage}
          loadingMore={products.isFetchingNextPage}
          onLoadMore={() => void products.fetchNextPage()}
          empty={
            <EmptyState
              icon={Package}
              title={query || status !== 'all' ? t('products.noMatches') : t('products.empty')}
              description={query ? undefined : t('products.emptyBody')}
            />
          }
        />
      )}
      {creating ? (
        <NewProductDialog
          onClose={() => setCreating(false)}
          onCreated={(p) => router.push(`/catalog/products/${p.id}`)}
        />
      ) : null}
    </>
  );
}

/** Alta rápida (04 §6): con el nombre alcanza; lo demás se completa en la ficha. */
function NewProductDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (p: ProductDetail) => void;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const { can } = useSession();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const lists = usePriceLists();
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brandId, setBrandId] = useState<string | null>(null);
  const [baseUnit, setBaseUnit] = useState<UnitOfMeasure>('unit');
  const [ivaRate, setIvaRate] = useState<IvaRate | ''>('iva_21');
  const [price, setPrice] = useState('');
  const [priceListId, setPriceListId] = useState('');
  const [activate, setActivate] = useState(true);
  const canPrice = can('catalog.prices.manage');
  const parsedPrice = decimalField(price, 2);
  const save = useMutation({
    mutationFn: () =>
      api<ProductDetail>('products', {
        method: 'POST',
        body: {
          name,
          sku: blank(sku),
          barcode: blank(barcode),
          categoryId,
          brandId,
          baseUnit,
          ivaRate: ivaRate || null,
          ...(canPrice && parsedPrice
            ? { price: parsedPrice, priceListId: priceListId || null }
            : {}),
          activate,
        },
      }),
    onSuccess: (p) => {
      toast({
        title: t('products.created'),
        ...(activate && p.status !== 'active' ? { description: t('products.createdAsDraft') } : {}),
      });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onCreated(p);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      dirty={name !== ''}
      title={t('products.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || parsedPrice === undefined}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('products.create')}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate();
        }}
      >
        <Field label={t('fields.name')} required error={errorOf('name')} className="sm:col-span-2">
          <Input value={name} maxLength={200} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('fields.sku')} error={errorOf('sku')}>
          <Input value={sku} maxLength={60} onChange={(e) => setSku(e.target.value)} />
        </Field>
        <Field label={t('fields.barcode')} error={errorOf('barcode') ?? errorOf('code')}>
          <Input
            value={barcode}
            maxLength={48}
            inputMode="numeric"
            onChange={(e) => setBarcode(e.target.value)}
          />
        </Field>
        <Field label={t('fields.category')} error={errorOf('categoryId')}>
          <CategoryPicker value={categoryId} onChange={setCategoryId} />
        </Field>
        <Field label={t('fields.brand')} error={errorOf('brandId')}>
          <BrandPicker value={brandId} onChange={setBrandId} />
        </Field>
        <Field label={t('fields.baseUnit')}>
          <Select value={baseUnit} onChange={(e) => setBaseUnit(e.target.value as UnitOfMeasure)}>
            {UnitOfMeasure.options.map((u) => (
              <option key={u} value={u}>
                {t(`units.${u}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.ivaRate')} hint={t('products.ivaHint')}>
          <Select value={ivaRate} onChange={(e) => setIvaRate(e.target.value as IvaRate | '')}>
            <option value="">{t('iva.missing')}</option>
            {IvaRate.options.map((r) => (
              <option key={r} value={r}>
                {t(`iva.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        {canPrice ? (
          <>
            <Field
              label={t('fields.price')}
              error={parsedPrice === undefined ? tc('validation.invalid_money') : errorOf('price')}
            >
              <Input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
            </Field>
            <Field label={t('fields.priceList')} hint={t('products.priceListHint')}>
              <Select value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
                <option value="">{t('products.generalList')}</option>
                {(lists.data ?? [])
                  .filter((l) => l.isActive)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </>
        ) : null}
        <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
          <span>
            {t('products.activate')}
            <span className="text-ink-3 block text-xs">{t('products.activateHint')}</span>
          </span>
          <Switch checked={activate} onCheckedChange={setActivate} />
        </label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
