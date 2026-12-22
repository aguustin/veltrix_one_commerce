'use client';

import {
  IvaRate,
  ProductCodeKind,
  UnitOfMeasure,
  VARIANTS_MAX,
  type CatalogHistoryEntry,
  type FactorHistory,
  type PresentationDto,
  type PriceListRows,
  type ProductDetail,
  type ProductStatus,
  type VariantDto,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Tabs,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Layers, Pencil, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { editableDecimal, toDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  BrandPicker,
  CategoryPicker,
  StatusBadge,
  blank,
  useAttributes,
  usePriceLists,
} from './common';

const key = (id: string) => ['catalog', 'product', id];

export function ProductDetailPage({ id }: { id: string }) {
  const t = useTranslations('catalog');
  const [tab, setTab] = useState('general');
  const product = useQuery({
    queryKey: key(id),
    queryFn: () => api<ProductDetail>(`products/${id}`),
  });

  if (product.error) return <LoadError error={product.error} retry={product.refetch} />;
  if (product.isPending) return <Skeleton className="h-80 w-full" />;
  const p = product.data;
  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('breadcrumbs')}
            items={[
              <Link key="list" href="/catalog">
                {t('products.title')}
              </Link>,
              p.name,
            ]}
          />
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {p.name} <StatusBadge status={p.status} />
          </span>
        }
        description={[p.category?.path, p.brand?.name].filter(Boolean).join(' · ') || undefined}
        actions={<StatusActions product={p} />}
      />
      {p.status !== 'active' && !p.readiness.ready ? (
        <div className="mb-4">
          <Banner tone="warn">
            <p className="font-medium">{t('readiness.title')}</p>
            <ul className="mt-1 list-disc pl-5">
              {p.readiness.issues.map((i) => (
                <li key={i}>{t(`readiness.${i}`)}</li>
              ))}
            </ul>
          </Banner>
        </div>
      ) : null}
      <Tabs
        label={t('detail.tabs')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'general', label: t('detail.general'), content: <General product={p} /> },
          { value: 'variants', label: t('detail.variants'), content: <Variants product={p} /> },
          {
            value: 'presentations',
            label: t('detail.presentations'),
            content: <Presentations product={p} />,
          },
          { value: 'prices', label: t('detail.prices'), content: <Prices product={p} /> },
          { value: 'history', label: t('detail.history'), content: <ProductHistory id={p.id} /> },
        ]}
      />
    </>
  );
}

function useSaveProduct(id: string) {
  const queryClient = useQueryClient();
  return (detail: ProductDetail) => {
    queryClient.setQueryData(key(id), detail);
    void queryClient.invalidateQueries({ queryKey: ['catalog', 'products'] });
  };
}

function StatusActions({ product: p }: { product: ProductDetail }) {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const save = useSaveProduct(p.id);
  const { showError } = useErrors();
  const change = useMutation({
    mutationFn: (status: ProductStatus) =>
      api<ProductDetail>(`products/${p.id}`, {
        method: 'PATCH',
        body: { status, version: p.version },
      }),
    onSuccess: (d) => {
      save(d);
      toast({ title: t(`statusChanged.${d.status}`) });
    },
    onError: showError,
  });
  if (!can('catalog.manage')) return null;
  return (
    <>
      {p.status !== 'active' ? (
        <Button
          variant="primary"
          disabled={!p.readiness.ready}
          loading={change.isPending && change.variables === 'active'}
          onClick={() => change.mutate('active')}
        >
          {t('actions.activate')}
        </Button>
      ) : (
        <Button
          loading={change.isPending && change.variables === 'inactive'}
          onClick={() => change.mutate('inactive')}
        >
          {t('actions.deactivate')}
        </Button>
      )}
      {p.status === 'inactive' ? (
        <Button onClick={() => change.mutate('draft')}>{t('actions.toDraft')}</Button>
      ) : null}
    </>
  );
}

// ── General ────────────────────────────────────────────────────
function General({ product: p }: { product: ProductDetail }) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const { can } = useSession();
  const save = useSaveProduct(p.id);
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description ?? '');
  const [categoryId, setCategoryId] = useState(p.category?.id ?? null);
  const [brandId, setBrandId] = useState(p.brand?.id ?? null);
  const [baseUnit, setBaseUnit] = useState<UnitOfMeasure>(p.baseUnit);
  const [ivaRate, setIvaRate] = useState<IvaRate | ''>(p.ivaRate ?? '');
  const [isSellable, setIsSellable] = useState(p.isSellable);
  const [isPurchasable, setIsPurchasable] = useState(p.isPurchasable);
  const [tracksStock, setTracksStock] = useState(p.tracksStock);
  const [tracksLots, setTracksLots] = useState(p.tracksLots);
  const [tracksExpiry, setTracksExpiry] = useState(p.tracksExpiry);
  const [tracksSerials, setTracksSerials] = useState(p.tracksSerials);
  const editable = can('catalog.manage');
  const update = useMutation({
    mutationFn: () =>
      api<ProductDetail>(`products/${p.id}`, {
        method: 'PATCH',
        body: {
          name,
          description: blank(description),
          categoryId,
          brandId,
          baseUnit,
          ivaRate: ivaRate || null,
          isSellable,
          isPurchasable,
          tracksStock,
          tracksLots: tracksStock && tracksLots,
          tracksExpiry: tracksStock && tracksLots && tracksExpiry,
          tracksSerials: tracksStock && tracksSerials,
          version: p.version,
        },
      }),
    onSuccess: (d) => {
      save(d);
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  return (
    <Card
      footer={
        editable ? (
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={update.isPending}
            onClick={() => update.mutate()}
          >
            {tc('common.save')}
          </Button>
        ) : undefined
      }
    >
      <fieldset disabled={!editable} className="grid max-w-200 gap-4 sm:grid-cols-2">
        <Field label={t('fields.name')} required error={errorOf('name')} className="sm:col-span-2">
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('fields.description')} className="sm:col-span-2">
          <Textarea
            value={description}
            maxLength={4000}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field label={t('fields.category')} error={errorOf('categoryId')}>
          <CategoryPicker value={categoryId} onChange={setCategoryId} />
        </Field>
        <Field label={t('fields.brand')} error={errorOf('brandId')}>
          <BrandPicker value={brandId} onChange={setBrandId} />
        </Field>
        <Field
          label={t('fields.baseUnit')}
          hint={p.stockLocked ? t('detail.stockLockedHint') : t('detail.baseUnitHint')}
          error={errorOf('baseUnit')}
        >
          <Select
            value={baseUnit}
            disabled={p.stockLocked}
            onChange={(e) => setBaseUnit(e.target.value as UnitOfMeasure)}
          >
            {UnitOfMeasure.options.map((u) => (
              <option key={u} value={u}>
                {t(`units.${u}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.ivaRate')} hint={t('products.ivaHint')} error={errorOf('ivaRate')}>
          <Select value={ivaRate} onChange={(e) => setIvaRate(e.target.value as IvaRate | '')}>
            <option value="">{t('iva.missing')}</option>
            {IvaRate.options.map((r) => (
              <option key={r} value={r}>
                {t(`iva.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        {(
          [
            ['isSellable', isSellable, setIsSellable],
            ['isPurchasable', isPurchasable, setIsPurchasable],
            ['tracksStock', tracksStock, setTracksStock],
          ] as const
        ).map(([k, v, set]) => (
          <label
            key={k}
            className="flex items-center justify-between gap-3 text-sm sm:col-span-2 sm:max-w-100"
          >
            <span>
              {t(`fields.${k}`)}
              <span className="text-ink-3 block text-xs">{t(`detail.${k}Hint`)}</span>
              {errorOf(k) ? <span className="text-danger block text-xs">{errorOf(k)}</span> : null}
            </span>
            <Switch
              checked={v}
              disabled={k === 'tracksStock' && p.stockLocked}
              onCheckedChange={set}
            />
          </label>
        ))}
        {tracksStock ? (
          <fieldset className="sm:col-span-2 sm:max-w-100">
            <legend className="mb-1 text-sm font-medium">{t('detail.tracking')}</legend>
            <p className="text-ink-3 mb-2 text-xs">
              {p.stockLocked ? t('detail.stockLockedHint') : t('detail.trackingHint')}
            </p>
            {(
              [
                ['tracksLots', tracksLots, setTracksLots, false],
                ['tracksExpiry', tracksExpiry, setTracksExpiry, !tracksLots],
                ['tracksSerials', tracksSerials, setTracksSerials, false],
              ] as const
            ).map(([k, v, set, off]) => (
              <label key={k} className="flex items-center justify-between gap-3 py-1 text-sm">
                <span>
                  {t(`fields.${k}`)}
                  <span className="text-ink-3 block text-xs">{t(`detail.${k}Hint`)}</span>
                  {errorOf(k) ? (
                    <span className="text-danger block text-xs">{errorOf(k)}</span>
                  ) : null}
                </span>
                <Switch checked={v && !off} disabled={p.stockLocked || off} onCheckedChange={set} />
              </label>
            ))}
          </fieldset>
        ) : null}
      </fieldset>
    </Card>
  );
}

// ── Variantes ──────────────────────────────────────────────────
function Variants({ product: p }: { product: ProductDetail }) {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const [generating, setGenerating] = useState(false);
  const editable = can('catalog.manage');
  const columns = useMemo<ColumnDef<VariantDto>[]>(
    () => [
      {
        accessorKey: 'label',
        header: t('fields.variant'),
        meta: { label: t('fields.variant') },
        cell: ({ row: { original: v } }) => (
          <span className="font-medium">{v.label || t('detail.defaultVariant')}</span>
        ),
      },
      {
        accessorKey: 'sku',
        header: t('fields.sku'),
        meta: { label: t('fields.sku') },
        cell: ({ row: { original: v } }) => <SkuCell product={p} variant={v} editable={editable} />,
      },
      {
        id: 'presentations',
        header: t('detail.presentations'),
        meta: { label: t('detail.presentations') },
        cell: ({ row: { original: v } }) => (
          <span className="tabular-nums">{v.presentations.filter((x) => x.isActive).length}</span>
        ),
      },
      {
        accessorKey: 'isActive',
        header: t('fields.active'),
        meta: { label: t('fields.active') },
        cell: ({ row: { original: v } }) => (
          <VariantActive product={p} variant={v} editable={editable} />
        ),
      },
    ],
    [t, p, editable],
  );
  return (
    <Card
      title={t('detail.variants')}
      description={
        p.attributes.length
          ? t('detail.variantsBy', { attributes: p.attributes.map((a) => a.name).join(', ') })
          : t('detail.simpleProduct')
      }
      action={
        editable ? (
          <Button icon={Layers} onClick={() => setGenerating(true)}>
            {p.kind === 'simple' ? t('detail.createVariants') : t('detail.addCombinations')}
          </Button>
        ) : null
      }
    >
      <DataTable
        caption={t('detail.variants')}
        columns={columns}
        data={p.variants}
        getRowId={(v) => v.id}
        empty={<EmptyState icon={Layers} title={t('detail.noVariants')} />}
      />
      {generating ? <GenerateDialog product={p} onClose={() => setGenerating(false)} /> : null}
    </Card>
  );
}

function SkuCell({
  product,
  variant: v,
  editable,
}: {
  product: ProductDetail;
  variant: VariantDto;
  editable: boolean;
}) {
  const t = useTranslations('catalog');
  const save = useSaveProduct(product.id);
  const { message, showError } = useErrors();
  const [value, setValue] = useState(v.sku ?? '');
  const [error, setError] = useState<string | null>(null);
  const update = useMutation({
    mutationFn: () =>
      api<ProductDetail>(`variants/${v.id}`, {
        method: 'PATCH',
        body: { sku: blank(value), version: v.version },
      }),
    onSuccess: (d) => {
      setError(null);
      save(d);
    },
    onError: (e) => {
      setError(message(e));
      showError(e);
    },
  });
  if (!editable) return <span className="tabular-nums">{v.sku ?? ''}</span>;
  return (
    <Input
      aria-label={t('detail.skuOf', { variant: v.label || product.name })}
      aria-invalid={error ? true : undefined}
      value={value}
      maxLength={60}
      className="h-8 w-44"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== (v.sku ?? '') && update.mutate()}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

function VariantActive({
  product,
  variant: v,
  editable,
}: {
  product: ProductDetail;
  variant: VariantDto;
  editable: boolean;
}) {
  const t = useTranslations('catalog');
  const save = useSaveProduct(product.id);
  const { showError } = useErrors();
  const toggle = useMutation({
    mutationFn: () =>
      api<ProductDetail>(`variants/${v.id}`, {
        method: 'PATCH',
        body: { isActive: !v.isActive, version: v.version },
      }),
    onSuccess: save,
    onError: showError,
  });
  return (
    <Switch
      checked={v.isActive}
      disabled={!editable || toggle.isPending}
      onCheckedChange={() => toggle.mutate()}
      aria-label={t('detail.variantActive', { variant: v.label || product.name })}
    />
  );
}

/** Elige atributos y valores; se crean las combinaciones que falten. */
function GenerateDialog({ product: p, onClose }: { product: ProductDetail; onClose: () => void }) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const attributes = useAttributes();
  const save = useSaveProduct(p.id);
  const { showError } = useErrors();
  const fixed = p.attributes.map((a) => a.id);
  const used = (attributeId: string) =>
    new Set(
      p.variants.flatMap((v) =>
        v.values.filter((x) => x.attributeId === attributeId).map((x) => x.valueId),
      ),
    );
  const [chosen, setChosen] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(fixed.map((id) => [id, [...used(id)]])),
  );
  const selected = Object.entries(chosen).filter(([, ids]) => ids.length > 0);
  const total = selected.reduce((n, [, ids]) => n * ids.length, selected.length ? 1 : 0);
  const generate = useMutation({
    mutationFn: () =>
      api<ProductDetail>(`products/${p.id}/variants/generate`, {
        method: 'POST',
        body: {
          attributes: selected.map(([attributeId, valueIds]) => ({ attributeId, valueIds })),
          version: p.version,
        },
      }),
    onSuccess: (d) => {
      save(d);
      toast({ title: t('detail.variantsGenerated', { count: d.variants.length }) });
      onClose();
    },
    onError: showError,
  });
  const available = (attributes.data ?? []).filter((a) =>
    fixed.length ? fixed.includes(a.id) : a.isActive,
  );
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={p.kind === 'simple' ? t('detail.createVariants') : t('detail.addCombinations')}
      description={
        p.kind === 'simple' ? t('detail.createVariantsHint') : t('detail.addCombinationsHint')
      }
      footer={
        <>
          <span className="text-ink-2 mr-auto self-center text-sm tabular-nums">
            {t('detail.combinations', { count: total })}
          </span>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={total === 0 || total > VARIANTS_MAX || selected.length > 3}
            loading={generate.isPending}
            onClick={() => generate.mutate()}
          >
            {t('detail.generate')}
          </Button>
        </>
      }
    >
      {attributes.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : available.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={t('detail.noAttributes')}
          actions={<Link href="/catalog/classification">{t('detail.goToAttributes')}</Link>}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {selected.length > 3 ? <Banner tone="warn">{t('detail.maxAttributes')}</Banner> : null}
          {total > VARIANTS_MAX ? (
            <Banner tone="warn">{t('detail.tooManyVariants', { max: VARIANTS_MAX })}</Banner>
          ) : null}
          {available.map((a) => {
            const lock = used(a.id);
            const ids = chosen[a.id] ?? [];
            return (
              <fieldset key={a.id}>
                <legend className="mb-1.5 text-sm font-medium">{a.name}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {a.values
                    .filter((v) => v.isActive || lock.has(v.id))
                    .map((v) => (
                      <label key={v.id} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={ids.includes(v.id)}
                          disabled={lock.has(v.id)}
                          onCheckedChange={(c) =>
                            setChosen((s) => ({
                              ...s,
                              [a.id]: c === true ? [...ids, v.id] : ids.filter((x) => x !== v.id),
                            }))
                          }
                        />
                        {v.value}
                      </label>
                    ))}
                </div>
              </fieldset>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

// ── Presentaciones y códigos ───────────────────────────────────
function Presentations({ product: p }: { product: ProductDetail }) {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const [variantId, setVariantId] = useState(p.variants[0]?.id ?? '');
  const [editing, setEditing] = useState<PresentationDto | 'new' | null>(null);
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  const editable = can('catalog.manage');
  if (!variant) return null;
  return (
    <Card
      title={t('detail.presentations')}
      description={t('detail.presentationsHint', { unit: t(`units.${p.baseUnit}`) })}
      action={
        editable ? (
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('detail.newPresentation')}
          </Button>
        ) : null
      }
    >
      {p.variants.length > 1 ? (
        <Field label={t('fields.variant')} className="mb-4 max-w-80">
          <Select value={variant.id} onChange={(e) => setVariantId(e.target.value)}>
            {p.variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
                {v.isActive ? '' : ` (${t('status.inactive')})`}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <ul className="divide-line flex flex-col divide-y">
        {variant.presentations.map((pr) => (
          <li key={pr.id} className="flex flex-wrap items-start gap-3 py-3">
            <div className="min-w-48 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {pr.name}
                {pr.isBase ? <Badge tone="accent">{t('detail.base')}</Badge> : null}
                {pr.isActive ? null : <Badge>{t('status.inactive')}</Badge>}
                {pr.isSellable ? null : <Badge>{t('detail.notSellable')}</Badge>}
              </p>
              <p className="text-ink-2 text-xs tabular-nums">
                {t('detail.factorLine', { factor: pr.factor, unit: t(`units.${p.baseUnit}`) })}
                {pr.factorVersion > 1
                  ? ` · ${t('detail.factorVersion', { version: pr.factorVersion })}`
                  : ''}
              </p>
            </div>
            <Codes product={p} presentation={pr} editable={editable} />
            {editable ? (
              <IconButton
                icon={Pencil}
                size="sm"
                label={t('detail.editPresentation', { name: pr.name })}
                onClick={() => setEditing(pr)}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? (
        <PresentationDialog
          key={editing === 'new' ? 'new' : editing.id}
          product={p}
          variantId={variant.id}
          presentation={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

function Codes({
  product,
  presentation: pr,
  editable,
}: {
  product: ProductDetail;
  presentation: PresentationDto;
  editable: boolean;
}) {
  const t = useTranslations('catalog');
  const save = useSaveProduct(product.id);
  const { fromApi, errorOf, clear } = useFormErrors();
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<ProductCodeKind>('barcode');
  const add = useMutation({
    mutationFn: () =>
      api<ProductDetail>('product-codes', {
        method: 'POST',
        body: { presentationId: pr.id, kind, code: code.trim() },
      }),
    onSuccess: (d) => {
      save(d);
      setCode('');
      clear();
    },
    onError: fromApi,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<ProductDetail>(`product-codes/${id}`, { method: 'DELETE' }),
    onSuccess: save,
    onError: fromApi,
  });
  return (
    <div className="flex w-full max-w-110 flex-col gap-2">
      <ul className="flex flex-wrap gap-1.5" aria-label={t('detail.codesOf', { name: pr.name })}>
        {pr.codes.map((c) => (
          <li
            key={c.id}
            className="bg-muted inline-flex h-6 items-center gap-1 rounded-sm pr-0.5 pl-2 text-xs tabular-nums"
          >
            <span className="text-ink-3">{t(`codeKinds.${c.kind}`)}</span> {c.code}
            {editable ? (
              <IconButton
                icon={X}
                size="sm"
                label={t('detail.removeCode', { code: c.code })}
                onClick={() => remove.mutate(c.id)}
              />
            ) : null}
          </li>
        ))}
        {pr.codes.length === 0 ? (
          <li className="text-ink-3 text-xs">{t('detail.noCodes')}</li>
        ) : null}
      </ul>
      {editable ? (
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) add.mutate();
          }}
        >
          <Select
            aria-label={t('detail.codeKind')}
            value={kind}
            className="h-8 w-36"
            onChange={(e) => setKind(e.target.value as ProductCodeKind)}
          >
            {ProductCodeKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`codeKinds.${k}`)}
              </option>
            ))}
          </Select>
          <Field
            label={<span className="sr-only">{t('detail.newCode')}</span>}
            error={errorOf('code')}
            className="flex-1"
          >
            <Input
              value={code}
              maxLength={48}
              placeholder={t('detail.newCode')}
              className="h-8"
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Button type="submit" size="sm" loading={add.isPending} disabled={!code.trim()}>
            {t('detail.addCode')}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function PresentationDialog({
  product: p,
  variantId,
  presentation: pr,
  onClose,
}: {
  product: ProductDetail;
  variantId: string;
  presentation: PresentationDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const save = useSaveProduct(p.id);
  const format = useFormat();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(pr?.name ?? '');
  const [factor, setFactor] = useState(editableDecimal(pr?.factor ?? null, format.locale));
  const [barcode, setBarcode] = useState('');
  const [isSellable, setIsSellable] = useState(pr?.isSellable ?? true);
  const [isPurchasable, setIsPurchasable] = useState(pr?.isPurchasable ?? true);
  const [isActive, setIsActive] = useState(pr?.isActive ?? true);
  const parsed = toDecimal(factor, 6);
  const factorChanged = pr !== null && parsed !== null && Number(parsed) !== Number(pr.factor);
  const history = useQuery({
    queryKey: ['catalog', 'factor-history', pr?.id],
    queryFn: () => api<FactorHistory>(`presentations/${pr!.id}/factor-history`),
    enabled: pr !== null && !pr.isBase,
  });
  const submit = useMutation({
    mutationFn: () =>
      pr
        ? api<ProductDetail>(`presentations/${pr.id}`, {
            method: 'PATCH',
            body: {
              name,
              ...(factorChanged ? { factor: parsed } : {}),
              isSellable,
              isPurchasable,
              ...(pr.isBase ? {} : { isActive }),
              version: pr.version,
            },
          })
        : api<ProductDetail>('presentations', {
            method: 'POST',
            body: {
              variantId,
              name,
              factor: parsed,
              isSellable,
              isPurchasable,
              barcode: blank(barcode),
            },
          }),
    onSuccess: (d) => {
      save(d);
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={pr ? t('detail.editPresentation', { name: pr.name }) : t('detail.newPresentation')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || parsed === null}
            loading={submit.isPending}
            onClick={() => submit.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('fields.name')}
          required
          hint={t('detail.presentationNameHint')}
          error={errorOf('name')}
        >
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label={t('fields.factor', { unit: t(`units.${p.baseUnit}`) })}
          required
          hint={pr?.isBase ? t('detail.baseFactorHint') : t('detail.factorHint')}
          error={factor && parsed === null ? tc('validation.invalid_factor') : errorOf('factor')}
        >
          <Input
            value={factor}
            inputMode="decimal"
            disabled={pr?.isBase}
            onChange={(e) => setFactor(e.target.value)}
          />
        </Field>
        {factorChanged ? <Banner tone="warn">{t('detail.factorChangeWarning')}</Banner> : null}
        {!pr ? (
          <Field label={t('fields.barcode')} error={errorOf('code') ?? errorOf('barcode')}>
            <Input value={barcode} maxLength={48} onChange={(e) => setBarcode(e.target.value)} />
          </Field>
        ) : null}
        <label className="flex items-center justify-between gap-3 text-sm">
          {t('fields.sellable')}
          <Switch checked={isSellable} onCheckedChange={setIsSellable} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          {t('fields.purchasable')}
          <Switch checked={isPurchasable} onCheckedChange={setIsPurchasable} />
        </label>
        {pr && !pr.isBase ? (
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('fields.active')}
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        ) : null}
        {history.data && history.data.items.length > 0 ? (
          <section aria-label={t('detail.factorHistory')}>
            <h3 className="mb-1 text-sm font-medium">{t('detail.factorHistory')}</h3>
            {history.data.openOperationsOnPreviousVersions > 0 ? (
              <p className="text-ink-2 mb-1 text-xs">
                {t('detail.openOperations', {
                  count: history.data.openOperationsOnPreviousVersions,
                })}
              </p>
            ) : null}
            <ul className="text-ink-2 flex flex-col gap-1 text-xs tabular-nums">
              {history.data.items.map((h) => (
                <li key={h.factorVersion}>
                  {t('detail.factorVersion', { version: h.factorVersion })} ·{' '}
                  {h.previousFactor ?? '—'} → {h.factor} · {format.dateTime(h.changedAt)}
                  {h.changedBy ? ` · ${h.changedBy.name}` : ''}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

// ── Precios ────────────────────────────────────────────────────
function Prices({ product: p }: { product: ProductDetail }) {
  const t = useTranslations('catalog');
  const lists = usePriceLists();
  const active = (lists.data ?? []).filter((l) => l.isActive);
  if (lists.isPending) return <Skeleton className="h-40 w-full" />;
  if (active.length === 0) return <EmptyState icon={Layers} title={t('detail.noLists')} />;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-2 text-sm">{t('detail.pricesHint')}</p>
      {active.map((l) => (
        <ListPrices key={l.id} productId={p.id} listId={l.id} name={l.name} currency={l.currency} />
      ))}
    </div>
  );
}

function ListPrices({
  productId,
  listId,
  name,
  currency,
}: {
  productId: string;
  listId: string;
  name: string;
  currency: string;
}) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const rows = useQuery({
    queryKey: ['catalog', 'list-items', listId, { productId }],
    queryFn: () => api<PriceListRows>(`price-lists/${listId}/items?productId=${productId}&limit=1`),
    select: (d) => d.items[0],
  });
  return (
    <Card
      title={name}
      action={
        <Link href={`/catalog/price-lists?list=${listId}`} className="text-accent-ink text-sm">
          {t('detail.editInList')}
        </Link>
      }
    >
      {rows.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : !rows.data ? null : (
        <table className="w-full text-sm">
          <thead className="text-ink-3 text-left text-xs">
            <tr>
              <th className="py-1 font-medium">{t('fields.presentation')}</th>
              <th className="py-1 text-right font-medium">{t('fields.price')}</th>
              <th className="py-1 pl-3 font-medium">{t('detail.priceSource')}</th>
            </tr>
          </thead>
          <tbody className="divide-line divide-y">
            {rows.data.variants.flatMap((v) =>
              v.presentations.map((pr) => (
                <tr key={pr.id}>
                  <td className="py-1.5">{[v.label, pr.name].filter(Boolean).join(' · ')}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {pr.effective ? format.money(pr.effective, currency) : '—'}
                  </td>
                  <td className="text-ink-3 py-1.5 pl-3 text-xs">
                    {pr.source ? t(`priceSource.${pr.source}`) : t('detail.noPrice')}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// ── Historial ──────────────────────────────────────────────────
function ProductHistory({ id }: { id: string }) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const history = useQuery({
    queryKey: ['catalog', 'product-history', id],
    queryFn: () => api<{ items: CatalogHistoryEntry[] }>(`products/${id}/history`),
    select: (d) => d.items,
  });
  if (history.error) return <LoadError error={history.error} retry={history.refetch} />;
  if (history.isPending) return <Skeleton className="h-40 w-full" />;
  if (history.data.length === 0) return <EmptyState icon={History} title={t('detail.noHistory')} />;
  return (
    <Card>
      <ol className="divide-line flex flex-col divide-y">
        {history.data.map((h) => (
          <li key={h.id} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2.5 text-sm">
            <span className="text-ink-3 w-36 shrink-0 text-xs tabular-nums">
              {format.dateTime(h.occurredAt)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">
                {t.has(`historyActions.${h.action.replaceAll('.', '_')}`)
                  ? t(`historyActions.${h.action.replaceAll('.', '_')}`)
                  : h.action}
              </span>
              {h.price ? (
                <span className="text-ink-2 block text-xs tabular-nums">
                  {h.price.priceList.name} · {h.price.target}: {h.price.previousPrice ?? '—'} →{' '}
                  {h.price.price ?? t('detail.priceRemoved')} ·{' '}
                  {t(`priceChangeSource.${h.price.source}`)}
                  {h.price.reason ? ` · ${h.price.reason}` : ''}
                </span>
              ) : Object.keys(h.changes).length ? (
                <span className="text-ink-2 block text-xs">
                  {Object.keys(h.changes)
                    .map((f) => (t.has(`fields.${f}`) ? t(`fields.${f}`, { unit: '' }) : f))
                    .join(', ')}
                </span>
              ) : null}
            </span>
            <span className="text-ink-3 text-xs">{h.actor?.name ?? t('detail.system')}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
