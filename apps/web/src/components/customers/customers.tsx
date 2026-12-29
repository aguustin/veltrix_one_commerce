'use client';

import {
  CustomerDocType,
  CustomerKind,
  TaxCondition,
  type AccountEntryDto,
  type AccountPaymentResult,
  type AccountStatement,
  type CustomerBalance,
  type CustomerDto,
  type CustomerDuplicate,
  type CustomerGroupDto,
  type CustomerPage,
  type CustomerRow,
  type SalePage,
  type SaleRow,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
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
import { ArrowLeft, Plus, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { Attachments } from '@/components/attachments';
import { usePriceLists } from '../catalog/common';
import {
  CustomerPicker,
  customerHint,
  newPayment,
  num,
  paymentInputs,
  paymentsSum,
  PaymentsEditor,
  RegisterSelect,
  SalePaymentBadge,
  SaleStatusBadge,
  useBaseCurrency,
  useOpenRegister,
  useSalesRefresh,
  type PaymentDraft,
  type PickedCustomer,
} from '../sales/common';

export const useCustomerGroups = () =>
  useQuery({
    queryKey: ['customers', 'groups'],
    queryFn: () => api<{ items: CustomerGroupDto[] }>('customers/groups'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

/** Saldos de cuenta corriente: positivo = debe; negativo = a favor. */
export function BalancesText({ balances }: { balances: CustomerBalance[] }) {
  const t = useTranslations('customers');
  const format = useFormat();
  const shown = balances.filter((b) => Number(b.balance) !== 0);
  if (!shown.length) return <span className="text-ink-3">{t('noBalance')}</span>;
  return (
    <span className="flex flex-col items-end">
      {shown.map((b) => (
        <span
          key={b.currency}
          className={Number(b.balance) > 0 ? 'tabular-nums' : 'text-ok tabular-nums'}
        >
          {Number(b.balance) < 0
            ? t('inFavor', { amount: format.money(-Number(b.balance), b.currency) })
            : format.money(b.balance, b.currency)}
          {Number(b.overdue) > 0 ? (
            <span className="text-danger ml-1 text-xs">
              {t('overdueAmount', { amount: format.money(b.overdue, b.currency) })}
            </span>
          ) : null}
        </span>
      ))}
    </span>
  );
}

export function CustomersPage() {
  const t = useTranslations('customers');
  const { can } = useSession();
  const router = useRouter();
  const groups = useCustomerGroups();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 250);
  const [status, setStatus] = useState('active');
  const [groupId, setGroupId] = useState('');
  const [withDebt, setWithDebt] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['customers', 'list', { query, status, groupId, withDebt }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50', status });
      if (query) p.set('q', query);
      if (groupId) p.set('groupId', groupId);
      if (withDebt) p.set('withDebt', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api<CustomerPage>(`customers?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<CustomerRow>[]>(
    () => [
      {
        id: 'name',
        header: t('fields.name'),
        meta: { label: t('fields.name') },
        cell: ({ row: { original: c } }) => (
          <span className="flex flex-col">
            <span className="font-medium">
              {c.tradeName ?? c.name}
              {!c.isActive ? (
                <span className="ml-2">
                  <Badge tone="neutral">{c.mergedInto ? t('merged') : t('inactive')}</Badge>
                </span>
              ) : null}
            </span>
            <span className="text-ink-3 text-xs">{customerHint(c)}</span>
          </span>
        ),
      },
      {
        id: 'group',
        header: t('fields.group'),
        meta: { label: t('fields.group') },
        cell: ({ row: { original: c } }) => c.group?.name ?? '',
      },
      {
        id: 'tax',
        header: t('fields.taxCondition'),
        meta: { label: t('fields.taxCondition') },
        cell: ({ row: { original: c } }) =>
          c.taxCondition ? t(`taxCondition.${c.taxCondition}`) : '',
      },
      {
        id: 'balance',
        header: t('fields.balance'),
        meta: { label: t('fields.balance'), align: 'right' },
        cell: ({ row: { original: c } }) => <BalancesText balances={c.balances} />,
      },
    ],
    [t],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('customers.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          className="w-64"
          aria-label={t('search')}
          placeholder={t('search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          className="w-40"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {['active', 'inactive', 'all'].map((s) => (
            <option key={s} value={s}>
              {t(`statusFilter.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.group')}
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
        >
          <option value="">{t('allGroups')}</option>
          {(groups.data ?? []).map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={withDebt} onCheckedChange={(v) => setWithDebt(v === true)} />
          {t('withDebt')}
        </label>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => router.push(`/customers/${r.id}`)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={<EmptyState icon={UsersRound} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {creating ? (
        <CustomerDialog
          onClose={() => setCreating(false)}
          onSaved={(c) => router.push(`/customers/${c.id}`)}
        />
      ) : null}
    </>
  );
}

const opt = (v: string) => v.trim() || null;

/** Alta o edición de la ficha. Avisa posibles duplicados antes de crear (02 §6). */
export function CustomerDialog({
  customer,
  initialName,
  onClose,
  onSaved,
}: {
  customer?: CustomerDto;
  initialName?: string;
  onClose: () => void;
  onSaved: (c: CustomerDto) => void;
}) {
  const t = useTranslations('customers');
  const tc = useTranslations();
  const { can } = useSession();
  const { locale } = useFormat();
  const queryClient = useQueryClient();
  const groups = useCustomerGroups();
  const lists = usePriceLists();
  const { errorOf, fromApi } = useFormErrors();
  const credit = customer ? customer.can.credit : can('customers.credit.manage');
  const [f, setF] = useState({
    kind: customer?.kind ?? 'person',
    name: customer?.name ?? initialName ?? '',
    tradeName: customer?.tradeName ?? '',
    code: customer?.code ?? '',
    docType: customer?.docType ?? '',
    docNumber: customer?.docNumber ?? '',
    taxCondition: customer?.taxCondition ?? '',
    email: customer?.email ?? '',
    phone: customer?.phone ?? '',
    address: customer?.address ?? '',
    city: customer?.city ?? '',
    notes: customer?.notes ?? '',
    groupId: customer?.group?.id ?? '',
    priceListId: customer?.priceList?.id ?? '',
    discountPercent: editableDecimal(customer?.discountPercent ?? null, locale),
    creditEnabled: customer?.creditEnabled ?? false,
    creditLimit: editableDecimal(customer?.creditLimit ?? null, locale),
    creditTermDays: String(customer?.creditTermDays ?? 30),
    blockOnOverdue: customer?.blockOnOverdue ?? true,
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const dupKey = useDebounced(
    JSON.stringify({
      name: f.name.trim(),
      docNumber: f.docNumber.trim(),
      email: f.email.trim(),
      phone: f.phone.trim(),
    }),
    400,
  );
  const duplicates = useQuery({
    queryKey: ['customers', 'duplicates', dupKey, customer?.id],
    queryFn: () => {
      const d = JSON.parse(dupKey) as Record<string, string>;
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(d)) if (v) p.set(k, v);
      if (customer) p.set('excludeId', customer.id);
      return api<{ items: CustomerDuplicate[] }>(`customers/duplicates?${p}`);
    },
    enabled: (JSON.parse(dupKey) as { name: string }).name.length >= 3,
    select: (d) => d.items,
  });
  const body = () => {
    const data: Record<string, unknown> = {
      kind: f.kind,
      name: f.name.trim(),
      tradeName: opt(f.tradeName),
      code: opt(f.code),
      docType: f.docType || null,
      docNumber: opt(f.docNumber),
      taxCondition: f.taxCondition || null,
      email: opt(f.email),
      phone: opt(f.phone),
      address: opt(f.address),
      city: opt(f.city),
      notes: opt(f.notes),
      groupId: f.groupId || null,
    };
    if (credit) {
      Object.assign(data, {
        priceListId: f.priceListId || null,
        discountPercent: f.discountPercent.trim()
          ? (decimalField(f.discountPercent) ?? f.discountPercent)
          : null,
        creditEnabled: f.creditEnabled,
        creditLimit: f.creditLimit.trim()
          ? (decimalField(f.creditLimit, 2) ?? f.creditLimit)
          : null,
        creditTermDays: Number.parseInt(f.creditTermDays, 10) || 0,
        blockOnOverdue: f.blockOnOverdue,
      });
    }
    return data;
  };
  const save = useMutation({
    mutationFn: () =>
      customer
        ? api<CustomerDto>(`customers/${customer.id}`, {
            method: 'PATCH',
            body: { ...body(), version: customer.version },
          })
        : api<CustomerDto>('customers', { method: 'POST', body: body() }),
    onSuccess: (c) => {
      queryClient.setQueryData(['customers', 'detail', c.id], c);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast({ title: customer ? tc('common.saved') : t('created', { name: c.name }) });
      onSaved(c);
    },
    onError: fromApi,
  });
  const customerLists = (lists.data ?? []).filter((l) => l.scope === 'customer' && l.isActive);
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={customer ? t('editTitle', { name: customer.name }) : t('new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!f.name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {customer ? tc('common.save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fields.kind')}>
          <Select value={f.kind} onChange={(e) => set({ kind: e.target.value as typeof f.kind })}>
            {CustomerKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.code')} error={errorOf('code')}>
          <Input value={f.code} maxLength={40} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field
          label={f.kind === 'company' ? t('fields.legalName') : t('fields.name')}
          required
          error={errorOf('name')}
        >
          <Input value={f.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t('fields.tradeName')} error={errorOf('tradeName')}>
          <Input
            value={f.tradeName}
            maxLength={200}
            onChange={(e) => set({ tradeName: e.target.value })}
          />
        </Field>
        <Field label={t('fields.docType')} error={errorOf('docType')}>
          <Select
            value={f.docType}
            onChange={(e) => set({ docType: e.target.value as typeof f.docType })}
          >
            <option value="">{t('noDoc')}</option>
            {CustomerDocType.options.map((d) => (
              <option key={d} value={d}>
                {t(`docTypes.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.docNumber')} error={errorOf('docNumber')}>
          <Input
            value={f.docNumber}
            maxLength={20}
            onChange={(e) => set({ docNumber: e.target.value })}
          />
        </Field>
        <Field label={t('fields.taxCondition')} error={errorOf('taxCondition')}>
          <Select
            value={f.taxCondition}
            onChange={(e) => set({ taxCondition: e.target.value as typeof f.taxCondition })}
          >
            <option value="">{tc('common.notSet')}</option>
            {TaxCondition.options.map((c) => (
              <option key={c} value={c}>
                {t(`taxCondition.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.group')} error={errorOf('groupId')}>
          <Select value={f.groupId} onChange={(e) => set({ groupId: e.target.value })}>
            <option value="">{t('noGroup')}</option>
            {(groups.data ?? [])
              .filter((g) => g.isActive || g.id === f.groupId)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('fields.email')} error={errorOf('email')}>
          <Input
            type="email"
            value={f.email}
            maxLength={200}
            onChange={(e) => set({ email: e.target.value })}
          />
        </Field>
        <Field label={t('fields.phone')} error={errorOf('phone')}>
          <Input value={f.phone} maxLength={40} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
        <Field label={t('fields.address')} error={errorOf('address')}>
          <Input
            value={f.address}
            maxLength={300}
            onChange={(e) => set({ address: e.target.value })}
          />
        </Field>
        <Field label={t('fields.city')} error={errorOf('city')}>
          <Input value={f.city} maxLength={120} onChange={(e) => set({ city: e.target.value })} />
        </Field>
        <Field label={t('fields.notes')} className="sm:col-span-2">
          <Textarea
            rows={2}
            value={f.notes}
            maxLength={2000}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </Field>
      </div>
      {duplicates.data?.length ? (
        <div className="mt-3">
          <Banner tone="warn">
            <strong className="font-semibold">{t('duplicates.title')}</strong>{' '}
            {t('duplicates.body')}
            <ul className="mt-1 list-disc pl-5">
              {duplicates.data.map((d) => (
                <li key={d.id}>
                  <Link href={`/customers/${d.id}`} className="underline" target="_blank">
                    {d.name}
                  </Link>{' '}
                  <span className="text-xs">
                    ({d.reasons.map((r) => t(`duplicates.reasons.${r}`)).join(', ')})
                  </span>
                </li>
              ))}
            </ul>
          </Banner>
        </div>
      ) : null}
      {credit ? (
        <fieldset className="border-line mt-4 grid gap-3 rounded-md border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">{t('conditions')}</legend>
          <Field
            label={t('fields.priceList')}
            hint={t('priceListHint')}
            error={errorOf('priceListId')}
          >
            <Select value={f.priceListId} onChange={(e) => set({ priceListId: e.target.value })}>
              <option value="">{t('noPriceList')}</option>
              {customerLists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} · {l.currency}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('fields.discountPercent')}
            hint={t('discountHint')}
            error={errorOf('discountPercent')}
          >
            <Input
              value={f.discountPercent}
              inputMode="decimal"
              className="w-28"
              onChange={(e) => set({ discountPercent: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Switch checked={f.creditEnabled} onCheckedChange={(v) => set({ creditEnabled: v })} />
            {t('fields.creditEnabled')}
          </label>
          {f.creditEnabled ? (
            <>
              <Field
                label={t('fields.creditLimit')}
                hint={t('creditLimitHint')}
                error={errorOf('creditLimit')}
              >
                <Input
                  value={f.creditLimit}
                  inputMode="decimal"
                  className="w-40"
                  onChange={(e) => set({ creditLimit: e.target.value })}
                />
              </Field>
              <Field label={t('fields.creditTermDays')} error={errorOf('creditTermDays')}>
                <Input
                  value={f.creditTermDays}
                  inputMode="numeric"
                  className="w-24"
                  onChange={(e) => set({ creditTermDays: e.target.value })}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <Switch
                  checked={f.blockOnOverdue}
                  onCheckedChange={(v) => set({ blockOnOverdue: v })}
                />
                {t('fields.blockOnOverdue')}
              </label>
            </>
          ) : null}
        </fieldset>
      ) : null}
    </Dialog>
  );
}

// ── Ficha ────────────────────────────────────────────────────
export function CustomerDetailPage({ id }: { id: string }) {
  const t = useTranslations('customers');
  const tc = useTranslations();
  const format = useFormat();
  const [tab, setTab] = useState('account');
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [toggling, setToggling] = useState(false);
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const customer = useQuery({
    queryKey: ['customers', 'detail', id],
    queryFn: () => api<CustomerDto>(`customers/${id}`),
  });
  const c = customer.data;
  const toggle = useMutation({
    mutationFn: () =>
      api<CustomerDto>(`customers/${id}`, {
        method: 'PATCH',
        body: { isActive: !c!.isActive, version: c!.version },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['customers', 'detail', id], d);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      setToggling(false);
      toast({ title: tc('common.saved') });
    },
    onError: showError,
  });
  if (customer.error) return <LoadError error={customer.error} retry={customer.refetch} />;
  if (!c) return <Skeleton className="h-64" />;
  return (
    <>
      <PageHeader
        title={c.tradeName ?? c.name}
        description={[
          c.tradeName ? c.name : null,
          c.code,
          c.docType && c.docNumber ? `${t(`docTypes.${c.docType}`)} ${c.docNumber}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        breadcrumbs={
          <Link href="/customers" className="text-ink-2 inline-flex items-center gap-1 text-sm">
            <ArrowLeft size={14} aria-hidden /> {t('title')}
          </Link>
        }
        actions={
          <>
            {c.can.merge && c.isActive ? (
              <Button onClick={() => setMerging(true)}>{t('merge.action')}</Button>
            ) : null}
            {c.can.manage && !c.mergedInto ? (
              <Button onClick={() => setToggling(true)}>
                {c.isActive ? t('deactivate') : t('activate')}
              </Button>
            ) : null}
            {c.can.manage && !c.mergedInto ? (
              <Button variant="primary" onClick={() => setEditing(true)}>
                {tc('ui.edit')}
              </Button>
            ) : null}
          </>
        }
      />
      {c.mergedInto ? (
        <div className="mb-4">
          <Banner tone="info">
            {t('mergedInto')}{' '}
            <Link className="underline" href={`/customers/${c.mergedInto.id}`}>
              {c.mergedInto.name}
            </Link>
          </Banner>
        </div>
      ) : !c.isActive ? (
        <div className="mb-4">
          <Banner tone="warn">{t('inactiveBody')}</Banner>
        </div>
      ) : null}
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Card title={t('summary.balance')}>
          <BalancesText balances={c.balances} />
        </Card>
        <Card title={t('summary.credit')}>
          {c.creditEnabled
            ? c.creditAvailable !== null
              ? t('summary.available', { amount: format.money(c.creditAvailable, null) })
              : t('summary.noLimit')
            : t('summary.noCredit')}
        </Card>
        <Card title={t('summary.sales')}>
          {t('summary.salesCount', { count: c.summary.sales })}
          <span className="text-ink-3 block text-xs">
            {c.summary.lastSaleAt
              ? t('summary.lastSale', { date: format.date(c.summary.lastSaleAt) })
              : ''}
          </span>
        </Card>
        <Card title={t('summary.orders')}>{c.summary.openOrders}</Card>
      </div>
      <Tabs
        label={t('title')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'account', label: t('tabs.account'), content: <AccountTab customer={c} /> },
          { value: 'sales', label: t('tabs.sales'), content: <CustomerSales customerId={c.id} /> },
          { value: 'data', label: t('tabs.data'), content: <CustomerData customer={c} /> },
          {
            value: 'files',
            label: t('tabs.files'),
            content: <Attachments ownerType="customer" ownerId={c.id} />,
          },
        ]}
      />
      {editing ? (
        <CustomerDialog
          customer={c}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
      {merging ? <MergeDialog customer={c} onClose={() => setMerging(false)} /> : null}
      {toggling ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setToggling(false)}
          title={c.isActive ? t('deactivate') : t('activate')}
          description={c.isActive ? t('deactivateBody') : undefined}
          footer={
            <>
              <Button onClick={() => setToggling(false)}>{tc('ui.cancel')}</Button>
              <Button
                variant={c.isActive ? 'danger' : 'primary'}
                loading={toggle.isPending}
                onClick={() => toggle.mutate()}
              >
                {c.isActive ? t('deactivate') : t('activate')}
              </Button>
            </>
          }
        >
          <span />
        </Dialog>
      ) : null}
    </>
  );
}

function CustomerData({ customer: c }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const format = useFormat();
  const row = (label: string, v: React.ReactNode) => (
    <>
      <dt className="text-ink-3">{label}</dt>
      <dd>{v || '—'}</dd>
    </>
  );
  return (
    <dl className="grid max-w-3xl grid-cols-[12rem_1fr] gap-x-4 gap-y-2 text-sm">
      {row(t('fields.kind'), t(`kinds.${c.kind}`))}
      {row(t('fields.taxCondition'), c.taxCondition ? t(`taxCondition.${c.taxCondition}`) : null)}
      {row(t('fields.email'), c.email)}
      {row(t('fields.phone'), c.phone)}
      {row(t('fields.address'), [c.address, c.city].filter(Boolean).join(', '))}
      {row(t('fields.group'), c.group?.name)}
      {row(t('fields.priceList'), c.priceList?.name)}
      {row(t('fields.discountPercent'), c.discountPercent ? `${c.discountPercent} %` : null)}
      {row(
        t('fields.creditLimit'),
        c.creditEnabled
          ? c.creditLimit
            ? format.money(c.creditLimit, null)
            : t('summary.noLimit')
          : t('summary.noCredit'),
      )}
      {c.creditEnabled
        ? row(t('fields.creditTermDays'), t('days', { count: c.creditTermDays }))
        : null}
      {c.creditEnabled
        ? row(t('fields.blockOnOverdue'), c.blockOnOverdue ? t('yes') : t('no'))
        : null}
      {row(t('fields.notes'), c.notes)}
      {row(
        t('fields.createdAt'),
        `${format.dateTime(c.createdAt)}${c.createdBy ? ` · ${c.createdBy.name}` : ''}`,
      )}
    </dl>
  );
}

function CustomerSales({ customerId }: { customerId: string }) {
  const t = useTranslations('sales');
  const format = useFormat();
  const list = useInfiniteQuery({
    queryKey: ['sales', 'list', { customerId, view: 'all' }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50', view: 'all', customerId });
      if (pageParam) p.set('cursor', pageParam);
      return api<SalePage>(`sales?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<SaleRow>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: s } }) => (
          <Link href={`/sales?open=${s.id}`} className="flex flex-col">
            <span className="font-medium tabular-nums">
              {s.number ?? s.orderNumber ?? t('held')}
            </span>
            <span className="text-ink-3 text-xs">
              {format.dateTime(s.confirmedAt ?? s.createdAt)}
            </span>
          </Link>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: s } }) => (
          <span className="flex gap-1">
            <SaleStatusBadge status={s.status} order={!!s.orderNumber} />
            {s.status === 'confirmed' ? <SalePaymentBadge status={s.paymentStatus} /> : null}
          </span>
        ),
      },
      {
        id: 'total',
        header: t('totals.total'),
        meta: { label: t('totals.total'), align: 'right' },
        cell: ({ row: { original: s } }) => (
          <span className="tabular-nums">{format.money(s.total, s.currency)}</span>
        ),
      },
    ],
    [t, format],
  );
  return (
    <DataTable
      caption={t('title')}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      loading={list.isPending}
      hasMore={list.hasNextPage}
      loadingMore={list.isFetchingNextPage}
      onLoadMore={() => void list.fetchNextPage()}
      empty={<EmptyState icon={UsersRound} title={t('empty')} />}
    />
  );
}

// ── Cuenta corriente ─────────────────────────────────────────
function AccountTab({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers.account');
  const format = useFormat();
  const base = useBaseCurrency();
  const [open, setOpen] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const statement = useQuery({
    queryKey: ['customers', 'account', customer.id, { open }],
    queryFn: () =>
      api<AccountStatement>(`customers/${customer.id}/account${open ? '?open=true' : ''}`),
  });
  const s = statement.data;
  const columns = useMemo<ColumnDef<AccountEntryDto>[]>(
    () => [
      {
        id: 'date',
        header: t('date'),
        meta: { label: t('date') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col">
            <span>{format.day(e.issuedOn)}</span>
            <span className="text-ink-3 text-xs tabular-nums">{e.number}</span>
          </span>
        ),
      },
      {
        id: 'description',
        header: t('description'),
        meta: { label: t('description') },
        cell: ({ row: { original: e } }) => (
          <span className="flex flex-col">
            <span>
              {t(`kinds.${e.kind}`)}
              {e.source?.number ? ` · ${e.source.number}` : ''}
            </span>
            <span className="text-ink-3 text-xs">
              {e.description}
              {e.dueOn ? ` · ${t('dueOn', { date: format.day(e.dueOn) })}` : ''}
              {e.overdue ? ` · ${t('overdue')}` : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'debit',
        header: t('debit'),
        meta: { label: t('debit'), align: 'right' },
        cell: ({ row: { original: e } }) =>
          e.side === 'debit' ? (
            <span className="tabular-nums">{format.money(e.amount, e.currency)}</span>
          ) : (
            ''
          ),
      },
      {
        id: 'credit',
        header: t('credit'),
        meta: { label: t('credit'), align: 'right' },
        cell: ({ row: { original: e } }) =>
          e.side === 'credit' ? (
            <span className="tabular-nums">{format.money(e.amount, e.currency)}</span>
          ) : (
            ''
          ),
      },
      {
        id: 'open',
        header: t('openAmount'),
        meta: { label: t('openAmount'), align: 'right' },
        cell: ({ row: { original: e } }) =>
          Number(e.openAmount) ? (
            <span className={e.overdue ? 'text-danger tabular-nums' : 'tabular-nums'}>
              {format.money(e.openAmount, e.currency)}
            </span>
          ) : (
            ''
          ),
      },
      {
        id: 'balance',
        header: t('runningBalance'),
        meta: { label: t('runningBalance'), align: 'right' },
        cell: ({ row: { original: e } }) => (
          <span className="tabular-nums">{format.money(e.runningBalance, e.currency)}</span>
        ),
      },
    ],
    [t, format],
  );
  if (statement.error) return <LoadError error={statement.error} retry={statement.refetch} />;
  const currencies = s?.balances.map((b) => b.currency) ?? [];
  if (!currencies.includes(base)) currencies.unshift(base);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={open} onCheckedChange={(v) => setOpen(v === true)} />
          {t('openOnly')}
        </label>
        <span className="ml-auto flex gap-2">
          {s?.can.adjust ? <Button onClick={() => setAdjusting(true)}>{t('adjust')}</Button> : null}
          {s?.can.collect && customer.isActive ? (
            <Button variant="primary" onClick={() => setCollecting(true)}>
              {t('collect')}
            </Button>
          ) : null}
        </span>
      </div>
      <DataTable
        caption={t('title')}
        columns={columns}
        data={s?.entries ?? []}
        getRowId={(r) => r.id}
        loading={statement.isPending}
        empty={<EmptyState icon={UsersRound} title={t('empty')} />}
      />
      {collecting && s ? (
        <CollectDialog
          customer={customer}
          statement={s}
          currencies={currencies}
          onClose={() => setCollecting(false)}
        />
      ) : null}
      {adjusting ? (
        <AdjustDialog
          customer={customer}
          currencies={currencies}
          onClose={() => setAdjusting(false)}
        />
      ) : null}
    </div>
  );
}

function CollectDialog({
  customer,
  statement,
  currencies,
  onClose,
}: {
  customer: CustomerDto;
  statement: AccountStatement;
  currencies: string[];
  onClose: () => void;
}) {
  const t = useTranslations('customers.account');
  const tc = useTranslations();
  const format = useFormat();
  const { active } = useActiveBranch();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [currency, setCurrency] = useState(
    statement.balances.find((b) => Number(b.balance) > 0)?.currency ?? currencies[0]!,
  );
  const debt = Number(statement.balances.find((b) => b.currency === currency)?.balance ?? 0);
  const { open } = useOpenRegister(active?.id);
  const [registerId, setRegisterId] = useState<string | null>(open?.id ?? null);
  const [payments, setPayments] = useState<PaymentDraft[]>([
    newPayment('cash', debt > 0 ? debt.toFixed(2) : ''),
  ]);
  const [note, setNote] = useState('');
  const collect = useMutation({
    mutationFn: () =>
      api<AccountPaymentResult>(`customers/${customer.id}/account/payments`, {
        method: 'POST',
        body: {
          currency,
          payments: paymentInputs(payments),
          allocations: null,
          registerId,
          branchId: registerId ? null : (active?.id ?? null),
          note: note.trim() || null,
          idempotencyKey,
        },
      }),
    onSuccess: (r) => {
      refresh();
      const pending = r.payments.some((p) => p.status === 'pending');
      toast({
        title: t('collected', { amount: format.money(r.allocated, currency) }),
        description: pending
          ? t('pendingVerification')
          : Number(r.unallocated)
            ? t('unallocated', { amount: format.money(r.unallocated, currency) })
            : undefined,
      });
      onClose();
    },
    onError: fromApi,
  });
  const total = paymentsSum(payments);
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('collectTitle', { name: customer.name })}
      description={t('collectHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={total <= 0}
            loading={collect.isPending}
            onClick={() => collect.mutate()}
          >
            {t('collectConfirm', { amount: format.money(total, currency) })}
          </Button>
        </>
      }
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <Field label={t('currency')}>
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tc('cash.fields.register')}
          hint={t('registerHint')}
          error={errorOf('registerId')}
        >
          <RegisterSelect value={registerId} onChange={setRegisterId} branchId={active?.id} />
        </Field>
      </div>
      <p className="text-ink-2 mb-2 text-sm">
        {t('debt', { amount: format.money(Math.max(debt, 0), currency) })}
      </p>
      <PaymentsEditor
        value={payments}
        onChange={setPayments}
        currency={currency}
        remaining={debt - total}
        errorOf={errorOf}
        allowTendered={false}
      />
      <Field label={t('note')} className="mt-3">
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

function AdjustDialog({
  customer,
  currencies,
  onClose,
}: {
  customer: CustomerDto;
  currencies: string[];
  onClose: () => void;
}) {
  const t = useTranslations('customers.account');
  const tc = useTranslations();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [currency, setCurrency] = useState(currencies[0]!);
  const [side, setSide] = useState<'debit' | 'credit'>('credit');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const adjust = useMutation({
    mutationFn: () =>
      api(`customers/${customer.id}/account/adjustments`, {
        method: 'POST',
        body: {
          currency,
          side,
          amount: decimalField(value, 2) ?? value,
          reason: reason.trim(),
          idempotencyKey,
        },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('adjusted') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('adjustTitle')}
      description={t('adjustHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={num(value) <= 0 || !reason.trim()}
            loading={adjust.isPending}
            onClick={() => adjust.mutate()}
          >
            {t('adjust')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('side')}>
          <Select value={side} onChange={(e) => setSide(e.target.value as 'debit' | 'credit')}>
            <option value="credit">{t('sides.credit')}</option>
            <option value="debit">{t('sides.debit')}</option>
          </Select>
        </Field>
        <Field label={t('currency')}>
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('amount')} required error={errorOf('amount')}>
          <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label={t('reason')} required className="sm:col-span-2" error={errorOf('reason')}>
          <Textarea
            rows={2}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

/** Fusión autorizada: el origen queda inactivo y su historial pasa al destino (02 §6). */
function MergeDialog({ customer, onClose }: { customer: CustomerDto; onClose: () => void }) {
  const t = useTranslations('customers.merge');
  const tc = useTranslations();
  const router = useRouter();
  const refresh = useSalesRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [target, setTarget] = useState<PickedCustomer | null>(null);
  const [reason, setReason] = useState('');
  const merge = useMutation({
    mutationFn: () =>
      api<CustomerDto>(`customers/${customer.id}/merge`, {
        method: 'POST',
        body: { targetId: target!.id, version: customer.version, reason: reason.trim() },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('done', { name: target!.name }) });
      router.push(`/customers/${target!.id}`);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('title', { name: customer.name })}
      description={t('body')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="danger"
            disabled={!target || target.id === customer.id || !reason.trim()}
            loading={merge.isPending}
            onClick={() => merge.mutate()}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('target')} required error={errorOf('targetId')}>
          <CustomerPicker value={target} onChange={setTarget} />
        </Field>
        <Field label={t('reason')} required error={errorOf('reason')}>
          <Textarea
            rows={2}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

// ── Grupos ───────────────────────────────────────────────────
export function CustomerGroupsPage() {
  const t = useTranslations('customers.groups');
  const tc = useTranslations();
  const { can } = useSession();
  const groups = useCustomerGroups();
  const [editing, setEditing] = useState<CustomerGroupDto | 'new' | null>(null);
  const columns = useMemo<ColumnDef<CustomerGroupDto>[]>(
    () => [
      {
        id: 'name',
        header: t('name'),
        meta: { label: t('name') },
        cell: ({ row: { original: g } }) => (
          <span>
            {g.name}
            {!g.isActive ? (
              <span className="ml-2">
                <Badge tone="neutral">{tc('common.inactive')}</Badge>
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'list',
        header: t('priceList'),
        meta: { label: t('priceList') },
        cell: ({ row: { original: g } }) => g.priceList?.name ?? '',
      },
      {
        id: 'discount',
        header: t('discount'),
        meta: { label: t('discount'), align: 'right' },
        cell: ({ row: { original: g } }) => (g.discountPercent ? `${g.discountPercent} %` : ''),
      },
      {
        id: 'count',
        header: t('customers'),
        meta: { label: t('customers'), align: 'right' },
        cell: ({ row: { original: g } }) => g.customerCount,
      },
    ],
    [t, tc],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('customers.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      {groups.error ? (
        <LoadError error={groups.error} retry={groups.refetch} />
      ) : (
        <DataTable
          caption={t('title')}
          columns={columns}
          data={groups.data ?? []}
          getRowId={(r) => r.id}
          loading={groups.isPending}
          onRowClick={can('customers.manage') ? (g) => setEditing(g) : undefined}
          empty={<EmptyState icon={UsersRound} title={t('empty')} />}
        />
      )}
      {editing ? (
        <GroupDialog
          group={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function GroupDialog({ group, onClose }: { group?: CustomerGroupDto; onClose: () => void }) {
  const t = useTranslations('customers.groups');
  const tc = useTranslations();
  const { locale } = useFormat();
  const queryClient = useQueryClient();
  const lists = usePriceLists();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(group?.name ?? '');
  const [priceListId, setPriceListId] = useState(group?.priceList?.id ?? '');
  const [discount, setDiscount] = useState(editableDecimal(group?.discountPercent ?? null, locale));
  const [isActive, setIsActive] = useState(group?.isActive ?? true);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        priceListId: priceListId || null,
        discountPercent: discount.trim() ? (decimalField(discount) ?? discount) : null,
      };
      return group
        ? api(`customers/groups/${group.id}`, {
            method: 'PATCH',
            body: { ...body, isActive, version: group.version },
          })
        : api('customers/groups', { method: 'POST', body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={group ? group.name : t('new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('name')} required error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('priceList')} error={errorOf('priceListId')}>
          <Select value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
            <option value="">{t('noPriceList')}</option>
            {(lists.data ?? [])
              .filter((l) => l.scope === 'customer' && (l.isActive || l.id === priceListId))
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} · {l.currency}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('discount')} error={errorOf('discountPercent')}>
          <Input
            value={discount}
            inputMode="decimal"
            className="w-28"
            onChange={(e) => setDiscount(e.target.value)}
          />
        </Field>
        {group ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setIsActive} />
            {tc('common.active')}
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
