'use client';

import {
  SupplierKind,
  TaxCondition,
  type OrderPage,
  type PurchaseItem,
  type ReceiptPage,
  type SupplierDetail,
  type SupplierDto,
  type SupplierPage,
  type SupplierProductDto,
  type SupplierRow,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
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
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Trash2, Truck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { blank } from '../catalog/common';
import {
  decOrNull,
  itemFromSellable,
  OrderStatusBadge,
  PurchasablePicker,
  PurchaseItemCell,
  ReceiptStatusBadge,
  useBaseCurrency,
  usePurchasingRefresh,
} from './common';
import { OrderDialog, OrderDrawer } from './orders';
import { ReceiptDrawer } from './receipts';

export function SuppliersPage() {
  const t = useTranslations('purchasing');
  const { can } = useSession();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['purchasing', 'suppliers', { q, status }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50', status });
      if (q.trim()) p.set('q', q.trim());
      if (pageParam) p.set('cursor', pageParam);
      return api<SupplierPage>(`purchasing/suppliers?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<SupplierRow>[]>(
    () => [
      {
        id: 'name',
        header: t('fields.name'),
        meta: { label: t('fields.name') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="font-medium">{s.tradeName ?? s.name}</span>
            <span className="text-ink-3 text-xs">
              {[s.tradeName ? s.name : null, s.code].filter(Boolean).join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'taxId',
        header: t('fields.taxId'),
        meta: { label: t('fields.taxId') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">{s.taxId ?? ''}</span>
            <span className="text-ink-3 text-xs">
              {s.taxCondition ? t(`taxCondition.${s.taxCondition}`) : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'contact',
        header: t('fields.contact'),
        meta: { label: t('fields.contact') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col text-sm">
            <span>{s.phone ?? ''}</span>
            <span className="text-ink-3 text-xs">{s.email ?? ''}</span>
          </span>
        ),
      },
      {
        id: 'products',
        header: t('suppliers.products'),
        meta: { label: t('suppliers.products'), align: 'right' },
        cell: ({ row: { original: s } }) => <span className="tabular-nums">{s.productCount}</span>,
      },
      {
        id: 'orders',
        header: t('suppliers.openOrders'),
        meta: { label: t('suppliers.openOrders'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="flex items-center justify-end gap-2">
            <span className="tabular-nums">{s.openOrders || ''}</span>
            {s.isActive ? null : <Badge tone="neutral">{t('suppliers.inactive')}</Badge>}
          </span>
        ),
      },
    ],
    [t],
  );
  return (
    <>
      <PageHeader
        title={t('suppliers.title')}
        description={t('suppliers.description')}
        actions={
          can('suppliers.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('suppliers.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          className="w-64"
          aria-label={t('suppliers.search')}
          placeholder={t('suppliers.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          className="w-40"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="active">{t('suppliers.active')}</option>
          <option value="inactive">{t('suppliers.inactive')}</option>
          <option value="all">{t('suppliers.all')}</option>
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('suppliers.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => router.push(`/purchasing/suppliers/${r.id}`)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Truck}
              title={t('suppliers.empty')}
              description={t('suppliers.emptyBody')}
            />
          }
        />
      )}
      {creating ? (
        <SupplierDialog
          onClose={() => setCreating(false)}
          onSaved={(s) => router.push(`/purchasing/suppliers/${s.id}`)}
        />
      ) : null}
    </>
  );
}

function SupplierDialog({
  supplier: s,
  onClose,
  onSaved,
}: {
  supplier?: SupplierDto;
  onClose: () => void;
  onSaved: (s: SupplierDto) => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const refresh = usePurchasingRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [f, setF] = useState({
    kind: s?.kind ?? ('company' as SupplierKind),
    name: s?.name ?? '',
    tradeName: s?.tradeName ?? '',
    code: s?.code ?? '',
    taxId: s?.taxId ?? '',
    taxCondition: s?.taxCondition ?? ('' as TaxCondition | ''),
    email: s?.email ?? '',
    phone: s?.phone ?? '',
    address: s?.address ?? '',
    city: s?.city ?? '',
    contactName: s?.contactName ?? '',
    currency: s?.currency ?? '',
    paymentTermDays: s?.paymentTermDays?.toString() ?? '',
    notes: s?.notes ?? '',
    isActive: s?.isActive ?? true,
  });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        kind: f.kind,
        name: f.name.trim(),
        tradeName: blank(f.tradeName),
        code: blank(f.code),
        taxId: blank(f.taxId.replace(/[\s-]/g, '')),
        taxCondition: f.taxCondition || null,
        email: blank(f.email),
        phone: blank(f.phone),
        address: blank(f.address),
        city: blank(f.city),
        contactName: blank(f.contactName),
        currency: blank(f.currency.toUpperCase()),
        paymentTermDays: f.paymentTermDays.trim() ? Number.parseInt(f.paymentTermDays, 10) : null,
        notes: blank(f.notes),
      };
      return s
        ? api<SupplierDto>(`purchasing/suppliers/${s.id}`, {
            method: 'PATCH',
            body: { ...body, isActive: f.isActive, version: s.version },
          })
        : api<SupplierDto>('purchasing/suppliers', { method: 'POST', body });
    },
    onSuccess: (d) => {
      refresh();
      toast({ title: s ? tc('common.saved') : t('suppliers.created', { name: d.name }) });
      onSaved(d);
    },
    onError: fromApi,
  });
  const text = (
    field: keyof typeof f,
    label: string,
    max: number,
    extra?: { className?: string; required?: boolean; hint?: string },
  ) => (
    <Field
      label={label}
      required={extra?.required}
      hint={extra?.hint}
      className={extra?.className}
      error={errorOf(field)}
    >
      <Input
        value={String(f[field])}
        maxLength={max}
        onChange={(e) => set({ [field]: e.target.value } as Partial<typeof f>)}
      />
    </Field>
  );
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={s ? t('suppliers.editTitle', { name: s.name }) : t('suppliers.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!f.name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.supplierKind')}>
          <Select value={f.kind} onChange={(e) => set({ kind: e.target.value as SupplierKind })}>
            {SupplierKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`supplierKind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        {text('code', t('fields.code'), 40)}
        {text('name', f.kind === 'company' ? t('fields.legalName') : t('fields.fullName'), 200, {
          required: true,
        })}
        {text('tradeName', t('fields.tradeName'), 200)}
        {text('taxId', t('fields.taxId'), 13, { hint: t('taxIdHint') })}
        <Field label={t('fields.taxCondition')} error={errorOf('taxCondition')}>
          <Select
            value={f.taxCondition}
            onChange={(e) => set({ taxCondition: e.target.value as TaxCondition })}
          >
            <option value="">—</option>
            {TaxCondition.options.map((c) => (
              <option key={c} value={c}>
                {t(`taxCondition.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
        {text('contactName', t('fields.contactName'), 120)}
        {text('phone', t('fields.phone'), 40)}
        {text('email', t('fields.email'), 200)}
        {text('city', t('fields.city'), 120)}
        {text('address', t('fields.address'), 300, { className: 'sm:col-span-2' })}
        {text('currency', t('fields.currency'), 3, { hint: t('supplierCurrencyHint') })}
        {text('paymentTermDays', t('fields.paymentTermDays'), 3, { hint: t('paymentTermHint') })}
        <Field label={t('fields.notes')} className="sm:col-span-2">
          <Textarea
            rows={2}
            maxLength={2000}
            value={f.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </Field>
        {s ? (
          <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            <span>
              {t('suppliers.isActive')}
              <span className="text-ink-3 block text-xs">{t('suppliers.isActiveHint')}</span>
            </span>
            <Switch checked={f.isActive} onCheckedChange={(v) => set({ isActive: v })} />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Ficha del proveedor: datos, artículos que provee, actividad y saldo. */
export function SupplierDetailPage({ id }: { id: string }) {
  const t = useTranslations('purchasing');
  const format = useFormat();
  const { can } = useSession();
  const [tab, setTab] = useState('products');
  const [editing, setEditing] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ['purchasing', 'supplier', id],
    queryFn: () => api<SupplierDetail>(`purchasing/suppliers/${id}`),
  });
  const s = detail.data;
  if (detail.error) return <LoadError error={detail.error} retry={detail.refetch} />;
  if (!s) return <Skeleton className="h-64" />;
  return (
    <>
      <Link
        href="/purchasing/suppliers"
        className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden /> {t('suppliers.title')}
      </Link>
      <PageHeader
        title={s.tradeName ?? s.name}
        description={[
          s.tradeName ? s.name : null,
          s.taxId,
          s.taxCondition ? t(`taxCondition.${s.taxCondition}`) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {s.can.manage ? (
              <Button icon={Pencil} onClick={() => setEditing(true)}>
                {t('suppliers.edit')}
              </Button>
            ) : null}
            {can('purchasing.manage') && s.isActive ? (
              <Button variant="primary" icon={Plus} onClick={() => setOrdering(true)}>
                {t('orders.new')}
              </Button>
            ) : null}
          </>
        }
      />
      {s.isActive ? null : (
        <p className="mb-3">
          <Badge tone="neutral">{t('suppliers.inactive')}</Badge>
        </p>
      )}
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-ink-3 text-xs">{t('suppliers.openOrders')}</p>
          <p className="text-xl font-semibold tabular-nums">{s.summary.openOrders}</p>
        </Card>
        <Card>
          <p className="text-ink-3 text-xs">{t('suppliers.lastReceipt')}</p>
          <p className="text-xl font-semibold">
            {s.summary.lastReceiptOn ? format.day(s.summary.lastReceiptOn) : '—'}
          </p>
          <p className="text-ink-3 text-xs">
            {t('suppliers.receiptCount', { count: s.summary.receipts })}
          </p>
        </Card>
        <Card>
          <p className="text-ink-3 text-xs">{t('suppliers.uninvoiced')}</p>
          <p className="text-xl font-semibold tabular-nums">{s.summary.uninvoicedReceipts}</p>
          <p className="text-ink-3 text-xs">
            {t('suppliers.openReturns', { count: s.summary.openReturns })}
          </p>
        </Card>
        <Card>
          <p className="text-ink-3 text-xs">{t('suppliers.balance')}</p>
          {s.balances === null ? (
            <p className="text-ink-3 text-sm">{t('suppliers.balanceHidden')}</p>
          ) : s.balances.length ? (
            s.balances.map((b) => (
              <p key={b.currency} className="text-sm tabular-nums">
                {Number(b.payable) ? (
                  <span className="block font-semibold">
                    {t('suppliers.payable', { amount: format.money(b.payable, b.currency) })}
                  </span>
                ) : null}
                {Number(b.receivable) ? (
                  <span className="text-ok block">
                    {t('suppliers.receivable', { amount: format.money(b.receivable, b.currency) })}
                  </span>
                ) : null}
              </p>
            ))
          ) : (
            <p className="text-xl font-semibold">—</p>
          )}
        </Card>
      </div>
      <Tabs
        label={t('suppliers.sections')}
        value={tab}
        onChange={setTab}
        items={[
          {
            value: 'products',
            label: t('suppliers.products'),
            content: <SupplierProducts supplier={s} />,
          },
          {
            value: 'activity',
            label: t('suppliers.activity'),
            content: <SupplierActivity supplierId={s.id} onOrder={setOpenOrder} />,
          },
          { value: 'data', label: t('suppliers.data'), content: <SupplierData supplier={s} /> },
        ]}
      />
      {editing ? (
        <SupplierDialog
          supplier={s}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void queryClient.invalidateQueries({ queryKey: ['purchasing', 'supplier', id] });
          }}
        />
      ) : null}
      {ordering ? (
        <OrderDialogFor
          supplier={s}
          onClose={() => setOrdering(false)}
          onSaved={(orderId) => {
            setOrdering(false);
            setOpenOrder(orderId);
          }}
        />
      ) : null}
      {openOrder ? <OrderDrawer id={openOrder} onClose={() => setOpenOrder(null)} /> : null}
    </>
  );
}

/** Orden nueva con el proveedor ya elegido. */
function OrderDialogFor({
  supplier,
  onClose,
  onSaved,
}: {
  supplier: SupplierDto;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  return (
    <OrderDialog
      preset={{
        supplier: { id: supplier.id, name: supplier.tradeName ?? supplier.name },
        currency: supplier.currency,
      }}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function SupplierData({ supplier: s }: { supplier: SupplierDetail }) {
  const t = useTranslations('purchasing');
  const rows: [string, string | null][] = [
    [t('fields.supplierKind'), t(`supplierKind.${s.kind}`)],
    [t('fields.code'), s.code],
    [t('fields.contactName'), s.contactName],
    [t('fields.phone'), s.phone],
    [t('fields.email'), s.email],
    [t('fields.address'), [s.address, s.city].filter(Boolean).join(', ') || null],
    [t('fields.currency'), s.currency ?? t('baseCurrency')],
    [t('fields.paymentTermDays'), s.paymentTermDays?.toString() ?? t('defaultTerm')],
    [t('fields.notes'), s.notes],
  ];
  return (
    <Card>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-ink-3">{label}</dt>
            <dd className="whitespace-pre-line">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function SupplierProducts({ supplier }: { supplier: SupplierDetail }) {
  const t = useTranslations('purchasing');
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = usePurchasingRefresh();
  const [editing, setEditing] = useState<SupplierProductDto | { item: PurchaseItem } | null>(null);
  const [removing, setRemoving] = useState<SupplierProductDto | null>(null);
  const products = useQuery({
    queryKey: ['purchasing', 'supplier-products', supplier.id],
    queryFn: () =>
      api<{ items: SupplierProductDto[] }>(
        `purchasing/supplier-products?supplierId=${supplier.id}`,
      ),
    select: (d) => d.items,
  });
  const remove = useMutation({
    mutationFn: (p: SupplierProductDto) =>
      api(`purchasing/supplier-products/${p.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setRemoving(null);
      refresh();
    },
    onError: showError,
  });
  const columns = useMemo<ColumnDef<SupplierProductDto>[]>(
    () => [
      {
        id: 'item',
        header: t('fields.item'),
        meta: { label: t('fields.item') },
        cell: ({ row: { original: p } }) => (
          <PurchaseItemCell item={p.item} extra={p.supplierCode} />
        ),
      },
      {
        id: 'cost',
        header: t('suppliers.cost'),
        meta: { label: t('suppliers.cost'), align: 'right' },
        cell: ({ row: { original: p } }) => (
          <span className="tabular-nums">{p.cost ? format.money(p.cost, p.currency) : '—'}</span>
        ),
      },
      {
        id: 'last',
        header: t('suppliers.lastCost'),
        meta: { label: t('suppliers.lastCost'), align: 'right' },
        cell: ({ row: { original: p } }) =>
          p.lastCost ? (
            <span className="flex flex-col items-end">
              <span className="tabular-nums">{format.money(p.lastCost, p.currency)}</span>
              {p.lastCostOn ? (
                <span className="text-ink-3 text-xs">{format.day(p.lastCostOn)}</span>
              ) : null}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'terms',
        header: t('suppliers.terms'),
        meta: { label: t('suppliers.terms') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-2 text-xs">
            {[
              p.minQuantity
                ? t('suppliers.min', { quantity: format.number(Number(p.minQuantity)) })
                : null,
              p.multiple
                ? t('suppliers.multiple', { quantity: format.number(Number(p.multiple)) })
                : null,
              p.leadTimeDays !== null ? t('suppliers.leadTime', { days: p.leadTimeDays }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        ),
      },
      {
        id: 'preferred',
        header: t('suppliers.preferred'),
        meta: { label: t('suppliers.preferred') },
        cell: ({ row: { original: p } }) =>
          p.isPreferred ? <Badge tone="accent">{t('suppliers.preferred')}</Badge> : '',
      },
      ...(supplier.can.manage
        ? [
            {
              id: 'actions',
              header: '',
              meta: { actions: true },
              cell: ({ row: { original: p } }: { row: { original: SupplierProductDto } }) => (
                <span className="flex justify-end gap-1">
                  <IconButton
                    icon={Pencil}
                    size="sm"
                    label={t('suppliers.editProduct')}
                    onClick={() => setEditing(p)}
                  />
                  <IconButton
                    icon={Trash2}
                    size="sm"
                    label={t('suppliers.removeProduct')}
                    onClick={() => setRemoving(p)}
                  />
                </span>
              ),
            } satisfies ColumnDef<SupplierProductDto>,
          ]
        : []),
    ],
    [t, format, supplier.can.manage],
  );
  return (
    <div className="flex flex-col gap-3">
      {supplier.can.manage ? (
        <div className="max-w-md">
          <PurchasablePicker
            placeholder={t('suppliers.addProduct')}
            onPick={(s) => setEditing({ item: itemFromSellable(s) })}
          />
        </div>
      ) : null}
      {products.error ? (
        <LoadError error={products.error} retry={products.refetch} />
      ) : (
        <DataTable
          caption={t('suppliers.products')}
          columns={columns}
          data={products.data ?? []}
          getRowId={(r) => r.id}
          loading={products.isPending}
          empty={
            <EmptyState
              icon={Truck}
              title={t('suppliers.noProducts')}
              description={t('suppliers.noProductsBody')}
            />
          }
        />
      )}
      {editing ? (
        <SupplierProductDialog
          supplier={supplier}
          product={'id' in editing ? editing : null}
          item={editing.item}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t('suppliers.removeTitle')}
        description={removing ? t('suppliers.removeBody', { item: removing.item.productName }) : ''}
        confirmLabel={t('suppliers.removeProduct')}
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}

function SupplierProductDialog({
  supplier,
  product: p,
  item,
  onClose,
}: {
  supplier: SupplierDetail;
  product: SupplierProductDto | null;
  item: PurchaseItem;
  onClose: () => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const { locale } = useFormat();
  const base = useBaseCurrency();
  const refresh = usePurchasingRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [f, setF] = useState({
    supplierCode: p?.supplierCode ?? '',
    cost: editableDecimal(p?.cost ?? null, locale),
    currency: p?.currency ?? supplier.currency ?? base ?? '',
    minQuantity: editableDecimal(p?.minQuantity ?? null, locale),
    multiple: editableDecimal(p?.multiple ?? null, locale),
    leadTimeDays: p?.leadTimeDays?.toString() ?? '',
    isPreferred: p?.isPreferred ?? false,
  });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        supplierCode: blank(f.supplierCode),
        cost: decOrNull(f.cost, 2),
        currency: f.currency.toUpperCase(),
        minQuantity: decOrNull(f.minQuantity),
        multiple: decOrNull(f.multiple),
        leadTimeDays: f.leadTimeDays.trim() ? Number.parseInt(f.leadTimeDays, 10) : null,
        isPreferred: f.isPreferred,
      };
      return p
        ? api(`purchasing/supplier-products/${p.id}`, {
            method: 'PATCH',
            body: { ...body, version: p.version },
          })
        : api(`purchasing/suppliers/${supplier.id}/products`, {
            method: 'POST',
            body: { ...body, presentationId: item.presentationId },
          });
    },
    onSuccess: () => {
      refresh();
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={p ? t('suppliers.editProduct') : t('suppliers.addProduct')}
      description={<PurchaseItemCell item={item} />}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.supplierCode')} error={errorOf('supplierCode')}>
          <Input
            value={f.supplierCode}
            maxLength={60}
            onChange={(e) => set({ supplierCode: e.target.value })}
          />
        </Field>
        <Field label={t('fields.currency')} required error={errorOf('currency')}>
          <Input
            value={f.currency}
            maxLength={3}
            className="w-24 uppercase"
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label={t('suppliers.cost')} hint={t('suppliers.costHint')} error={errorOf('cost')}>
          <Input
            value={f.cost}
            inputMode="decimal"
            onChange={(e) => set({ cost: e.target.value })}
          />
        </Field>
        <Field label={t('suppliers.leadTimeDays')} error={errorOf('leadTimeDays')}>
          <Input
            value={f.leadTimeDays}
            inputMode="numeric"
            onChange={(e) => set({ leadTimeDays: e.target.value })}
          />
        </Field>
        <Field label={t('suppliers.minQuantity')} error={errorOf('minQuantity')}>
          <Input
            value={f.minQuantity}
            inputMode="decimal"
            onChange={(e) => set({ minQuantity: e.target.value })}
          />
        </Field>
        <Field label={t('suppliers.multipleOf')} error={errorOf('multiple')}>
          <Input
            value={f.multiple}
            inputMode="decimal"
            onChange={(e) => set({ multiple: e.target.value })}
          />
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
          <span>
            {t('suppliers.preferred')}
            <span className="text-ink-3 block text-xs">{t('suppliers.preferredHint')}</span>
          </span>
          <Switch checked={f.isPreferred} onCheckedChange={(v) => set({ isPreferred: v })} />
        </label>
      </div>
    </Dialog>
  );
}

function SupplierActivity({
  supplierId,
  onOrder,
}: {
  supplierId: string;
  onOrder: (id: string) => void;
}) {
  const t = useTranslations('purchasing');
  const format = useFormat();
  const [receipt, setReceipt] = useState<string | null>(null);
  const orders = useQuery({
    queryKey: ['purchasing', 'orders', { supplier: supplierId, recent: true }],
    queryFn: () => api<OrderPage>(`purchasing/orders?supplierId=${supplierId}&limit=10`),
  });
  const receipts = useQuery({
    queryKey: ['purchasing', 'receipts', { supplier: supplierId, recent: true }],
    queryFn: () => api<ReceiptPage>(`purchasing/receipts?supplierId=${supplierId}&limit=10`),
  });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h3 className="mb-2 text-sm font-semibold">{t('suppliers.recentOrders')}</h3>
        {orders.isPending ? (
          <Skeleton className="h-24" />
        ) : orders.data?.items.length ? (
          <ul className="divide-line divide-y text-sm">
            {orders.data.items.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  className="hover:bg-muted flex w-full items-center gap-2 px-1 py-2 text-left"
                  onClick={() => onOrder(o.id)}
                >
                  <span className="font-medium tabular-nums">{o.number}</span>
                  <span className="text-ink-3 flex-1 text-xs">{format.date(o.createdAt)}</span>
                  <span className="tabular-nums">{format.money(o.totals.total, o.currency)}</span>
                  <OrderStatusBadge status={o.status} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-3 text-sm">{t('orders.empty')}</p>
        )}
      </Card>
      <Card>
        <h3 className="mb-2 text-sm font-semibold">{t('suppliers.recentReceipts')}</h3>
        {receipts.isPending ? (
          <Skeleton className="h-24" />
        ) : receipts.data?.items.length ? (
          <ul className="divide-line divide-y text-sm">
            {receipts.data.items.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="hover:bg-muted flex w-full items-center gap-2 px-1 py-2 text-left"
                  onClick={() => setReceipt(r.id)}
                >
                  <span className="font-medium tabular-nums">{r.number}</span>
                  <span className="text-ink-3 flex-1 text-xs">
                    {format.day(r.receivedOn)} · {r.order?.number ?? t('receipts.direct')}
                  </span>
                  <span className="tabular-nums">{format.money(r.totals.total, r.currency)}</span>
                  <ReceiptStatusBadge status={r.status} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-3 text-sm">{t('receipts.empty')}</p>
        )}
      </Card>
      {receipt ? <ReceiptDrawer id={receipt} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}
