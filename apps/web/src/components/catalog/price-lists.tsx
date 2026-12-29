'use client';

import {
  PriceListScope,
  SalesChannel,
  type PriceListDto,
  type PriceListRow,
  type PriceListRows,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  toast,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Percent, Plus, Search, Tags } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { BrandPicker, CategoryPicker, usePriceLists } from './common';

export function PriceListsPage() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const lists = usePriceLists();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [editing, setEditing] = useState<PriceListDto | 'new' | null>(null);
  const selectedId = params.get('list') ?? lists.data?.[0]?.id;
  const selected = lists.data?.find((l) => l.id === selectedId);
  const select = (id: string) => router.replace(`${pathname}?list=${id}`, { scroll: false });

  return (
    <>
      <PageHeader
        title={t('priceLists.title')}
        description={t('priceLists.description')}
        actions={
          can('catalog.prices.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
              {t('priceLists.new')}
            </Button>
          ) : null
        }
      />
      {lists.error ? (
        <LoadError error={lists.error} retry={lists.refetch} />
      ) : lists.isPending ? (
        <Skeleton className="h-60 w-full" />
      ) : lists.data.length === 0 ? (
        <EmptyState
          icon={Tags}
          title={t('priceLists.empty')}
          description={t('priceLists.emptyBody')}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <Card title={t('priceLists.lists')}>
            <p className="text-ink-3 -mt-2 mb-3 text-xs">{t('priceLists.orderHint')}</p>
            <ul className="-mx-2 flex flex-col gap-0.5">
              {lists.data.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    onClick={() => select(l.id)}
                    aria-current={l.id === selected?.id ? 'true' : undefined}
                    className={
                      l.id === selected?.id
                        ? 'bg-accent-subtle flex w-full items-start gap-2 rounded-sm px-2 py-2 text-left'
                        : 'hover:bg-muted flex w-full items-start gap-2 rounded-sm px-2 py-2 text-left'
                    }
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{l.name}</span>
                      <span className="text-ink-3 block text-xs">
                        <ScopeText list={l} /> · {l.currency} ·{' '}
                        {t('priceLists.itemCount', { count: l.itemCount })}
                      </span>
                    </span>
                    {l.isActive ? null : <Badge>{t('status.inactive')}</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected ? (
            <ListEditor key={selected.id} list={selected} onEdit={() => setEditing(selected)} />
          ) : null}
        </div>
      )}
      {editing ? (
        <ListDialog
          key={editing === 'new' ? 'new' : editing.id}
          list={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(l) => select(l.id)}
        />
      ) : null}
    </>
  );
}

function ScopeText({ list: l }: { list: PriceListDto }) {
  const t = useTranslations();
  if (l.scope === 'branch') return <>{l.branch?.name}</>;
  if (l.scope === 'channel' && l.channel) return <>{t(`organization.channels.${l.channel}`)}</>;
  if (l.scope === 'customer') return <>{t('catalog.scopes.customer')}</>;
  return <>{t('catalog.scopes.general')}</>;
}

type Target = { productId: string } | { variantId: string } | { presentationId: string };
const targetKey = (x: Target) => Object.entries(x)[0]!.join(':');

function ListEditor({ list, onEdit }: { list: PriceListDto; onEdit: () => void }) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const { can } = useSession();
  const format = useFormat();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [q, setQ] = useState('');
  const [onlyPriced, setOnlyPriced] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [pending, setPending] = useState<Map<string, { target: Target; raw: string }>>(new Map());
  const query = useDebounced(q, 250);
  const editable = can('catalog.prices.manage');
  const rows = useInfiniteQuery({
    queryKey: ['catalog', 'list-items', list.id, { query, onlyPriced }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '30' });
      if (query) params.set('q', query);
      if (onlyPriced) params.set('onlyPriced', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return api<PriceListRows>(`price-lists/${list.id}/items?${params}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const items = useMemo(() => rows.data?.pages.flatMap((p) => p.items) ?? [], [rows.data]);
  const invalid = [...pending.values()].some((p) => decimalField(p.raw, 2) === undefined);
  const save = useMutation({
    mutationFn: () =>
      api<{ changed: number }>(`price-lists/${list.id}/items`, {
        method: 'PUT',
        body: {
          items: [...pending.values()].map((p) => ({ ...p.target, price: decimalField(p.raw, 2) })),
        },
      }),
    onSuccess: (r) => {
      setPending(new Map());
      toast({ title: t('priceLists.saved', { count: r.changed }) });
    },
    onError: showError,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['catalog'] }),
  });

  const cell = (
    target: Target,
    current: string | null,
    label: string,
    placeholder?: string | null,
  ) => {
    const k = targetKey(target);
    const draft = pending.get(k);
    const initial = editableDecimal(current, format.locale);
    const value = draft ? draft.raw : initial;
    const bad = draft && decimalField(draft.raw, 2) === undefined;
    if (!editable)
      return (
        <span className="tabular-nums">{current ? format.money(current, list.currency) : ''}</span>
      );
    return (
      <Input
        aria-label={label}
        aria-invalid={bad ? true : undefined}
        inputMode="decimal"
        value={value}
        placeholder={
          placeholder
            ? Number(placeholder).toLocaleString(format.locale, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })
            : t('priceLists.inherits')
        }
        className="h-8 w-32 text-right tabular-nums"
        onChange={(e) => {
          const raw = e.target.value;
          setPending((m) => {
            const next = new Map(m);
            if (raw === initial) next.delete(k);
            else next.set(k, { target, raw });
            return next;
          });
        }}
      />
    );
  };

  return (
    <Card
      title={list.name}
      description={
        <>
          <ScopeText list={list} /> · {list.currency} ·{' '}
          {list.taxIncluded ? t('priceLists.taxIncluded') : t('priceLists.taxExcluded')} ·{' '}
          {t('priceLists.priority', { priority: list.priority })}
          {list.validFrom || list.validUntil
            ? ` · ${list.validFrom ? format.day(list.validFrom) : '…'} – ${list.validUntil ? format.day(list.validUntil) : '…'}`
            : ''}
        </>
      }
      action={
        editable ? (
          <div className="flex gap-2">
            <Button icon={Percent} onClick={() => setAdjusting(true)}>
              {t('priceLists.adjust')}
            </Button>
            <Button icon={Pencil} onClick={onEdit}>
              {tc('common.edit')}
            </Button>
          </div>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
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
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={onlyPriced} onCheckedChange={(v) => setOnlyPriced(v === true)} />
          {t('priceLists.onlyPriced')}
        </label>
        {pending.size > 0 ? (
          <div className="ml-auto flex items-center gap-2">
            <Button onClick={() => setPending(new Map())}>{t('priceLists.discard')}</Button>
            <Button
              variant="primary"
              disabled={invalid || pending.size > 500}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t('priceLists.saveCount', { count: pending.size })}
            </Button>
          </div>
        ) : null}
      </div>
      <p className="text-ink-3 mb-3 text-xs">{t('priceLists.inheritHint')}</p>
      {rows.error ? (
        <LoadError error={rows.error} retry={rows.refetch} />
      ) : rows.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : items.length === 0 ? (
        <EmptyState icon={Tags} title={t('products.noMatches')} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{list.name}</caption>
            <thead className="text-ink-3 border-line border-b text-left text-xs">
              <tr>
                <th className="py-2 font-medium">{t('fields.item')}</th>
                <th className="py-2 text-right font-medium">{t('priceLists.ownPrice')}</th>
                <th className="py-2 pl-4 text-right font-medium">{t('priceLists.effective')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <ProductRows key={row.product.id} row={row} cell={cell} currency={list.currency} />
              ))}
            </tbody>
          </table>
          {rows.hasNextPage ? (
            <div className="mt-3 flex justify-center">
              <Button loading={rows.isFetchingNextPage} onClick={() => void rows.fetchNextPage()}>
                {tc('ui.loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {adjusting ? <AdjustDialog list={list} onClose={() => setAdjusting(false)} /> : null}
    </Card>
  );
}

function ProductRows({
  row,
  cell,
  currency,
}: {
  row: PriceListRow;
  cell: (
    target: Target,
    current: string | null,
    label: string,
    placeholder?: string | null,
  ) => ReactNode;
  currency: string;
}) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const p = row.product;
  const simple = p.kind === 'simple';
  const base = (v: PriceListRow['variants'][number]) => v.presentations.find((x) => x.isBase);
  return (
    <>
      <tr className="border-line border-t">
        <td className="py-2 font-medium">
          {p.name} {p.status === 'draft' ? <Badge tone="warn">{t('status.draft')}</Badge> : null}
        </td>
        <td className="py-2 text-right">
          {cell({ productId: p.id }, row.price, t('priceLists.priceOf', { name: p.name }))}
        </td>
        <td className="py-2 pl-4 text-right tabular-nums">
          {simple && row.variants[0] && base(row.variants[0])?.effective
            ? format.money(base(row.variants[0])!.effective!, currency)
            : ''}
        </td>
      </tr>
      {row.variants.map((v) => (
        <VariantRows
          key={v.id}
          v={v}
          simple={simple}
          cell={cell}
          currency={currency}
          productName={p.name}
        />
      ))}
    </>
  );
}

function VariantRows({
  v,
  simple,
  cell,
  currency,
  productName,
}: {
  v: PriceListRow['variants'][number];
  simple: boolean;
  cell: (
    target: Target,
    current: string | null,
    label: string,
    placeholder?: string | null,
  ) => ReactNode;
  currency: string;
  productName: string;
}) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const base = v.presentations.find((x) => x.isBase);
  const others = v.presentations.filter((x) => !x.isBase);
  return (
    <>
      {simple ? null : (
        <tr>
          <td className="text-ink-2 py-1.5 pl-5">
            {v.label}
            {v.sku ? <span className="text-ink-3 ml-2 text-xs tabular-nums">{v.sku}</span> : null}
          </td>
          <td className="py-1.5 text-right">
            {cell(
              { variantId: v.id },
              v.price,
              t('priceLists.priceOf', { name: `${productName} ${v.label}` }),
              base?.effective,
            )}
          </td>
          <td className="py-1.5 pl-4 text-right tabular-nums">
            {base?.effective ? format.money(base.effective, currency) : ''}
          </td>
        </tr>
      )}
      {others.map((pr) => (
        <tr key={pr.id}>
          <td className="text-ink-2 py-1.5 pl-10 text-xs">
            {pr.name} <span className="text-ink-3 tabular-nums">× {pr.factor}</span>
          </td>
          <td className="py-1.5 text-right">
            {cell(
              { presentationId: pr.id },
              pr.price,
              t('priceLists.priceOf', { name: `${productName} ${v.label} ${pr.name}` }),
              pr.price ? null : pr.effective,
            )}
          </td>
          <td className="py-1.5 pl-4 text-right text-xs tabular-nums">
            {pr.effective ? format.money(pr.effective, currency) : ''}
            {pr.source && pr.source !== 'presentation' ? (
              <span className="text-ink-3 block">{t(`priceSource.${pr.source}`)}</span>
            ) : null}
          </td>
        </tr>
      ))}
    </>
  );
}

function AdjustDialog({ list, onClose }: { list: PriceListDto; onClose: () => void }) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [percent, setPercent] = useState('');
  const [roundTo, setRoundTo] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brandId, setBrandId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const pct = percent.trim().replace(',', '.');
  const validPct =
    /^-?\d{1,4}(\.\d{1,2})?$/.test(pct) &&
    Number(pct) >= -90 &&
    Number(pct) <= 1000 &&
    Number(pct) !== 0;
  const round = decimalField(roundTo, 2);
  const adjust = useMutation({
    mutationFn: () =>
      api<{ changed: number }>(`price-lists/${list.id}/adjust`, {
        method: 'POST',
        body: { percent: pct, roundTo: round, categoryId, brandId, reason: reason.trim() },
      }),
    onSuccess: (r) => {
      toast({ title: t('priceLists.adjusted', { count: r.changed }) });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('priceLists.adjustTitle', { name: list.name })}
      description={t('priceLists.adjustHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!validPct || round === undefined || !reason.trim()}
            loading={adjust.isPending}
            onClick={() => adjust.mutate()}
          >
            {t('priceLists.apply')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('priceLists.percent')}
          required
          hint={t('priceLists.percentHint')}
          error={errorOf('percent')}
        >
          <Input value={percent} inputMode="decimal" onChange={(e) => setPercent(e.target.value)} />
        </Field>
        <Field
          label={t('priceLists.roundTo')}
          hint={t('priceLists.roundToHint')}
          error={errorOf('roundTo')}
        >
          <Input value={roundTo} inputMode="decimal" onChange={(e) => setRoundTo(e.target.value)} />
        </Field>
        <Field label={t('fields.category')}>
          <CategoryPicker
            value={categoryId}
            onChange={setCategoryId}
            placeholder={t('priceLists.allCategories')}
          />
        </Field>
        <Field label={t('fields.brand')}>
          <BrandPicker
            value={brandId}
            onChange={setBrandId}
            placeholder={t('priceLists.allBrands')}
          />
        </Field>
        <Field
          label={t('priceLists.reason')}
          required
          className="sm:col-span-2"
          error={errorOf('reason')}
        >
          <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4">
        <Banner tone="info">{t('priceLists.adjustNote')}</Banner>
      </div>
    </Dialog>
  );
}

function ListDialog({
  list,
  onClose,
  onSaved,
}: {
  list: PriceListDto | null;
  onClose: () => void;
  onSaved: (l: PriceListDto) => void;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const branches = useQuery({
    queryKey: ['me', 'branches'],
    queryFn: () => api<{ items: { id: string; name: string }[] }>('me/branches'),
    select: (d) => d.items,
  });
  const [name, setName] = useState(list?.name ?? '');
  const [currency, setCurrency] = useState(list?.currency ?? 'ARS');
  const [scope, setScope] = useState<PriceListScope>(list?.scope ?? 'general');
  const [branchId, setBranchId] = useState(list?.branch?.id ?? '');
  const [channel, setChannel] = useState<SalesChannel | ''>(list?.channel ?? '');
  const [priority, setPriority] = useState(String(list?.priority ?? 0));
  const [taxIncluded, setTaxIncluded] = useState(list?.taxIncluded ?? true);
  const [validFrom, setValidFrom] = useState(list?.validFrom ?? '');
  const [validUntil, setValidUntil] = useState(list?.validUntil ?? '');
  const [isActive, setIsActive] = useState(list?.isActive ?? true);
  const fields = {
    name,
    scope,
    branchId: scope === 'branch' ? branchId || null : null,
    channel: scope === 'channel' ? channel || null : null,
    priority: Number.parseInt(priority, 10) || 0,
    taxIncluded,
    validFrom: validFrom || null,
    validUntil: validUntil || null,
  };
  const save = useMutation({
    mutationFn: () =>
      list
        ? api<PriceListDto>(`price-lists/${list.id}`, {
            method: 'PATCH',
            body: { ...fields, isActive, version: list.version },
          })
        : api<PriceListDto>('price-lists', { method: 'POST', body: { ...fields, currency } }),
    onSuccess: (l) => {
      toast({ title: tc('common.saved') });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onSaved(l);
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={list ? t('priceLists.edit') : t('priceLists.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={
              !name.trim() || (scope === 'branch' && !branchId) || (scope === 'channel' && !channel)
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.name')} required className="sm:col-span-2" error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label={t('priceLists.currency')}
          hint={list ? t('priceLists.currencyLocked') : undefined}
        >
          <Input
            value={currency}
            maxLength={3}
            disabled={list !== null}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={t('priceLists.priorityLabel')} hint={t('priceLists.priorityHint')}>
          <Input
            value={priority}
            inputMode="numeric"
            onChange={(e) => setPriority(e.target.value)}
          />
        </Field>
        <Field label={t('priceLists.scope')} error={errorOf('scope')}>
          <Select value={scope} onChange={(e) => setScope(e.target.value as PriceListScope)}>
            {PriceListScope.options.map((s) => (
              <option key={s} value={s}>
                {t(`scopes.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        {scope === 'branch' ? (
          <Field label={t('priceLists.branch')} required>
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">{tc('ui.select')}</option>
              {(branches.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : scope === 'channel' ? (
          <Field label={t('priceLists.channel')} required>
            <Select value={channel} onChange={(e) => setChannel(e.target.value as SalesChannel)}>
              <option value="">{tc('ui.select')}</option>
              {SalesChannel.options.map((c) => (
                <option key={c} value={c}>
                  {tc(`organization.channels.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <span />
        )}
        <Field label={t('priceLists.validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field label={t('priceLists.validUntil')} error={errorOf('validUntil')}>
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
          <span>
            {t('priceLists.taxIncluded')}
            <span className="text-ink-3 block text-xs">{t('priceLists.taxIncludedHint')}</span>
          </span>
          <Switch checked={taxIncluded} onCheckedChange={setTaxIncluded} />
        </label>
        {list ? (
          <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            {t('fields.active')}
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
