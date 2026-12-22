'use client';

import type {
  AttributeDto,
  BrandDto,
  CategoryDto,
  IvaRate,
  PriceListDto,
  ProductStatus,
  Sellable,
} from '@commerce/contracts';
import { Badge, Combobox, type Tone } from '@commerce/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { useDebounced } from '@/lib/use-debounced';

export const useCategories = () =>
  useQuery({
    queryKey: ['catalog', 'categories'],
    queryFn: () => api<{ items: CategoryDto[] }>('categories'),
    select: (d) => d.items,
  });

export const useBrands = () =>
  useQuery({
    queryKey: ['catalog', 'brands'],
    queryFn: () => api<{ items: BrandDto[] }>('brands'),
    select: (d) => d.items,
  });

export const useAttributes = () =>
  useQuery({
    queryKey: ['catalog', 'attributes'],
    queryFn: () => api<{ items: AttributeDto[] }>('attributes'),
    select: (d) => d.items,
  });

export const usePriceLists = () =>
  useQuery({
    queryKey: ['catalog', 'price-lists'],
    queryFn: () => api<{ items: PriceListDto[] }>('price-lists'),
    select: (d) => d.items,
  });

const STATUS_TONE: Record<ProductStatus, Tone> = {
  draft: 'warn',
  active: 'ok',
  inactive: 'neutral',
};

export function StatusBadge({ status }: { status: ProductStatus }) {
  const t = useTranslations('catalog.status');
  return <Badge tone={STATUS_TONE[status]}>{t(status)}</Badge>;
}

export function useIvaLabel() {
  const t = useTranslations('catalog.iva');
  return (rate: IvaRate | null) => (rate ? t(rate) : t('missing'));
}

/** Selector de categoría con la ruta completa ("Bebidas › Gaseosas"). */
export function CategoryPicker({
  value,
  onChange,
  exclude,
  placeholder,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  /** Una categoría y sus descendientes (para no elegir un padre que forme un ciclo). */
  exclude?: string;
  placeholder?: string;
}) {
  const categories = useCategories();
  const options = (categories.data ?? [])
    .filter((c) => c.isActive || c.id === value)
    .filter(
      (c) => !exclude || (c.id !== exclude && !isDescendant(categories.data ?? [], c, exclude)),
    )
    .map((c) => ({ value: c.id, label: c.path }));
  return (
    <Combobox
      options={options}
      value={value}
      onChange={onChange}
      clearable
      loading={categories.isPending}
      placeholder={placeholder}
    />
  );
}

function isDescendant(all: CategoryDto[], c: CategoryDto, ancestorId: string): boolean {
  let at = c.parentId;
  for (let i = 0; at && i < 10; i++) {
    if (at === ancestorId) return true;
    at = all.find((x) => x.id === at)?.parentId ?? null;
  }
  return false;
}

export function BrandPicker({
  value,
  onChange,
  placeholder,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  placeholder?: string;
}) {
  const brands = useBrands();
  return (
    <Combobox
      options={(brands.data ?? [])
        .filter((b) => b.isActive || b.id === value)
        .map((b) => ({ value: b.id, label: b.name }))}
      value={value}
      onChange={onChange}
      clearable
      loading={brands.isPending}
      placeholder={placeholder}
    />
  );
}

/** Búsqueda de presentaciones vendibles por nombre, SKU o código. */
export function SellablePicker({
  value,
  onChange,
  placeholder,
  selectedLabel,
}: {
  value: string | null;
  onChange: (s: Sellable | null) => void;
  placeholder?: string;
  selectedLabel?: string;
}) {
  const [q, setQ] = useState('');
  const query = useDebounced(q, 250);
  const found = useQuery({
    queryKey: ['catalog', 'sellables', query],
    queryFn: () => api<{ items: Sellable[] }>(`catalog/sellables?q=${encodeURIComponent(query)}`),
    select: (d) => d.items,
    placeholderData: (p) => p,
  });
  return (
    <Combobox
      options={(found.data ?? []).map((s) => ({
        value: s.presentationId,
        label: sellableLabel(s),
        hint: [s.sku, ...s.codes].filter(Boolean).join(' · ') || undefined,
      }))}
      value={value}
      onChange={(id) => onChange(found.data?.find((s) => s.presentationId === id) ?? null)}
      onSearch={setQ}
      loading={found.isFetching}
      placeholder={placeholder}
      selectedLabel={selectedLabel}
    />
  );
}

export const sellableLabel = (s: Sellable) =>
  [s.productName, s.variantLabel, s.presentationName].filter(Boolean).join(' · ');

/** Texto opcional: vacío → null. */
export const blank = (v: string) => (v.trim() === '' ? null : v.trim());
