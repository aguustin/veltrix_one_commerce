'use client';

import {
  InvoiceKind,
  InvoiceLetter,
  Reconciliation,
  type InvoiceDto,
  type InvoicePage,
  type InvoiceRow,
  type IvaRate,
  type PurchaseItem,
  type ReturnDto,
  type ReturnPage,
  type UninvoicedLine,
} from '@commerce/contracts';
import {
  Banner,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { Attachments } from '@/components/attachments';
import { useIvaLabel } from '../catalog/common';
import {
  CurrencyFields,
  dec,
  InvoiceStatusBadge,
  itemFromSellable,
  LiveTotals,
  MatchBadge,
  PurchasablePicker,
  PurchaseItemCell,
  ReconciliationBadge,
  SupplierPicker,
  TotalsBlock,
  today,
  useBaseCurrency,
  usePurchasingRefresh,
  usePurchasingWarehouses,
} from './common';
import { PriceLine } from './orders';

export function InvoicesPage() {
  const t = useTranslations('purchasing');
  const { can } = useSession();
  const format = useFormat();
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [kind, setKind] = useState('');
  const [recon, setRecon] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['purchasing', 'invoices', { supplier: supplier?.id, kind, recon }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (supplier) p.set('supplierId', supplier.id);
      if (kind) p.set('kind', kind);
      if (recon === 'voided') p.set('status', 'voided');
      else if (recon) p.set('reconciliation', recon);
      if (pageParam) p.set('cursor', pageParam);
      return api<InvoicePage>(`purchasing/invoices?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<InvoiceRow>[]>(
    () => [
      {
        id: 'document',
        header: t('fields.document'),
        meta: { label: t('fields.document') },
        cell: ({ row: { original: r } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">
              {t(`kind.${r.kind}`)} {r.letter ?? ''} {r.documentNumber}
            </span>
            <span className="text-ink-3 text-xs">
              {r.number} · {format.day(r.issuedOn)}
            </span>
          </span>
        ),
      },
      {
        id: 'supplier',
        header: t('fields.supplier'),
        meta: { label: t('fields.supplier') },
        cell: ({ row: { original: r } }) => r.supplier.name,
      },
      {
        id: 'due',
        header: t('fields.dueOn'),
        meta: { label: t('fields.dueOn') },
        cell: ({ row: { original: r } }) => (r.dueOn ? format.day(r.dueOn) : ''),
      },
      {
        id: 'total',
        header: t('totals.total'),
        meta: { label: t('totals.total'), align: 'right' },
        cell: ({ row: { original: r } }) => (
          <span className="tabular-nums">
            {r.kind === 'credit_note' ? '−' : ''}
            {format.money(r.total, r.currency)}
          </span>
        ),
      },
      {
        id: 'recon',
        header: t('fields.reconciliation'),
        meta: { label: t('fields.reconciliation') },
        cell: ({ row: { original: r } }) =>
          r.status === 'voided' ? (
            <InvoiceStatusBadge status={r.status} />
          ) : (
            <ReconciliationBadge value={r.reconciliation} />
          ),
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('invoices.title')}
        description={t('invoices.description')}
        actions={
          can('purchasing.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('invoices.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64">
          <SupplierPicker
            value={supplier?.id ?? null}
            selectedLabel={supplier?.name}
            onChange={setSupplier}
            placeholder={t('allSuppliers')}
          />
        </div>
        <Select
          className="w-48"
          aria-label={t('fields.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('invoices.allKinds')}</option>
          {InvoiceKind.options.map((k) => (
            <option key={k} value={k}>
              {t(`kind.${k}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-52"
          aria-label={t('fields.reconciliation')}
          value={recon}
          onChange={(e) => setRecon(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {Reconciliation.options.map((k) => (
            <option key={k} value={k}>
              {t(`reconciliation.${k}`)}
            </option>
          ))}
          <option value="voided">{t('invoiceStatus.voided')}</option>
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('invoices.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => setOpen(r.id)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={FileText}
              title={t('invoices.empty')}
              description={t('invoices.emptyBody')}
            />
          }
        />
      )}
      {creating ? (
        <InvoiceDialog
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <InvoiceDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

interface InvoiceLineDraft {
  key: string;
  receiptLineId: string | null;
  item: PurchaseItem | null;
  description: string;
  /** Referencia recibida, para mostrar contra qué se concilia. */
  reference: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  ivaRate: IvaRate | null;
}

const key = () => Math.random().toString(36).slice(2);

export interface InvoiceInitial {
  supplier: { id: string; name: string };
  currency: string;
  branchId?: string;
  receiptId?: string;
  kind?: InvoiceKind;
  returnId?: string;
}

/**
 * Registro de un comprobante del proveedor. Las líneas se toman de lo recibido sin facturar (para
 * conciliar) o se agregan libres (un artículo o un concepto como flete). La nota de crédito puede
 * referir una devolución.
 */
export function InvoiceDialog({
  initial,
  onClose,
  onDone,
}: {
  initial?: InvoiceInitial;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const { locale } = format;
  const base = useBaseCurrency();
  const refresh = usePurchasingRefresh();
  const warehouses = usePurchasingWarehouses();
  const { errorOf, fromApi } = useFormErrors();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState(initial?.supplier ?? null);
  const [branchId, setBranchId] = useState<string | null>(initial?.branchId ?? null);
  const [kind, setKind] = useState<InvoiceKind>(initial?.kind ?? 'invoice');
  const [letter, setLetter] = useState<InvoiceLetter | ''>('A');
  const [documentNumber, setDocumentNumber] = useState('');
  const [issuedOn, setIssuedOn] = useState(today());
  const [dueOn, setDueOn] = useState('');
  const [otherTaxes, setOtherTaxes] = useState('');
  const [currency, setCurrency] = useState(initial?.currency ?? base ?? '');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [returnId, setReturnId] = useState<string | null>(initial?.returnId ?? null);
  const [lines, setLines] = useState<InvoiceLineDraft[]>([]);
  const branches = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of warehouses.data ?? []) map.set(w.branch.id, w.branch.name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [warehouses.data]);
  const effectiveBranch = branchId ?? branches[0]?.id ?? null;
  const credit = kind === 'credit_note';
  const uninvoiced = useQuery({
    queryKey: ['purchasing', 'uninvoiced', supplier?.id],
    queryFn: () =>
      api<{ items: UninvoicedLine[] }>(`purchasing/receipts/uninvoiced?supplierId=${supplier!.id}`),
    enabled: !!supplier && !credit,
    select: (d) => d.items,
  });
  const returns = useQuery({
    queryKey: ['purchasing', 'returns', 'open-credit', supplier?.id],
    queryFn: () =>
      api<ReturnPage>(
        `purchasing/returns?supplierId=${supplier!.id}&status=open&resolution=credit&limit=50`,
      ),
    enabled: !!supplier && credit,
    select: (d) => d.items,
  });
  const fromReturn = useQuery({
    queryKey: ['purchasing', 'return', returnId],
    queryFn: () => api<ReturnDto>(`purchasing/returns/${returnId}`),
    enabled: !!returnId && credit,
  });
  // Una devolución elegida arma las líneas de la nota de crédito.
  useEffect(() => {
    const r = fromReturn.data;
    if (!r) return;
    setCurrency(r.currency);
    setLines(
      r.lines.map((l) => ({
        key: key(),
        receiptLineId: null,
        item: l.item,
        description: '',
        reference: null,
        quantity: editableDecimal(l.quantity, locale),
        unitPrice: editableDecimal(l.unitCost, locale),
        discountPercent: '0',
        ivaRate: null,
      })),
    );
  }, [fromReturn.data, locale]);
  // Desde una recepción, se preseleccionan sus líneas pendientes de facturar.
  const [preselected, setPreselected] = useState(false);
  useEffect(() => {
    if (preselected || !initial?.receiptId || !uninvoiced.data) return;
    setPreselected(true);
    setLines(uninvoiced.data.filter((u) => u.receipt.id === initial.receiptId).map(toDraft));
  }, [preselected, initial?.receiptId, uninvoiced.data]); // eslint-disable-line react-hooks/exhaustive-deps
  function toDraft(u: UninvoicedLine): InvoiceLineDraft {
    return {
      key: u.line.id,
      receiptLineId: u.line.id,
      item: u.line.item,
      description: '',
      reference: `${u.receipt.number} · ${format.day(u.receipt.receivedOn)}`,
      quantity: editableDecimal(u.pendingQuantity, locale),
      unitPrice: editableDecimal(u.line.unitPrice, locale),
      discountPercent: editableDecimal(u.line.discountPercent, locale),
      ivaRate: u.line.ivaRate,
    };
  }
  const update = (i: number, patch: Partial<InvoiceLineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const toggle = (u: UninvoicedLine, on: boolean) =>
    setLines((ls) => (on ? [...ls, toDraft(u)] : ls.filter((l) => l.receiptLineId !== u.line.id)));
  const save = useMutation({
    mutationFn: () =>
      api<InvoiceDto>('purchasing/invoices', {
        method: 'POST',
        body: {
          supplierId: supplier?.id,
          branchId: effectiveBranch,
          kind,
          letter: letter || null,
          documentNumber: documentNumber.trim(),
          issuedOn,
          dueOn: dueOn || null,
          otherTaxes: otherTaxes.trim() ? dec(otherTaxes, 2) : '0',
          currency,
          exchangeRate: currency !== base && rate.trim() ? dec(rate, 6) : null,
          orderId: null,
          returnId: credit ? returnId : null,
          note: note.trim() || null,
          idempotencyKey,
          lines: lines.map((l) => ({
            receiptLineId: l.receiptLineId,
            presentationId: l.receiptLineId ? null : (l.item?.presentationId ?? null),
            description: l.item ? null : l.description.trim() || null,
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice, 6),
            discountPercent: dec(l.discountPercent || '0'),
            ivaRate: l.ivaRate,
          })),
        },
      }),
    onSuccess: (d) => {
      refresh();
      toast({ title: t('invoices.created', { number: d.number }) });
      onDone(d.id);
    },
    onError: fromApi,
  });
  const pending = (uninvoiced.data ?? []).filter((u) => u.receipt.currency === currency);
  return (
    <Dialog
      open
      size="wizard"
      dirty={lines.length > 0 || !!documentNumber}
      onOpenChange={(o) => !o && onClose()}
      title={t('invoices.new')}
      description={t('invoices.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!supplier || !lines.length || !documentNumber.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('invoices.register')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-4">
        <Field
          label={t('fields.supplier')}
          required
          className="sm:col-span-2"
          error={errorOf('supplierId')}
        >
          <SupplierPicker
            value={supplier?.id ?? null}
            selectedLabel={supplier?.name}
            onChange={(s) => {
              setSupplier(s);
              setLines([]);
              setReturnId(null);
              if (s?.currency) setCurrency(s.currency);
            }}
          />
        </Field>
        <Field label={t('fields.kind')} required>
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as InvoiceKind);
              setLines([]);
              setReturnId(null);
            }}
          >
            {InvoiceKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.branch')} required error={errorOf('branchId')}>
          <Select
            value={effectiveBranch ?? ''}
            onChange={(e) => setBranchId(e.target.value || null)}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.letter')}>
          <Select value={letter} onChange={(e) => setLetter(e.target.value as InvoiceLetter)}>
            <option value="">—</option>
            {InvoiceLetter.options.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.documentNumber')} required error={errorOf('documentNumber')}>
          <Input
            value={documentNumber}
            placeholder="0001-00001234"
            maxLength={30}
            onChange={(e) => setDocumentNumber(e.target.value)}
          />
        </Field>
        <Field label={t('fields.issuedOn')} required error={errorOf('issuedOn')}>
          <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
        </Field>
        <Field label={t('fields.dueOn')} hint={t('dueOnHint')} error={errorOf('dueOn')}>
          <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </Field>
        <CurrencyFields
          currency={currency}
          rate={rate}
          on={issuedOn}
          onCurrency={(c) => {
            setCurrency(c);
            setLines((ls) => ls.filter((l) => !l.receiptLineId));
          }}
          onRate={setRate}
          errorOf={errorOf}
        />
        <Field
          label={t('fields.otherTaxes')}
          hint={t('otherTaxesHint')}
          error={errorOf('otherTaxes')}
        >
          <Input
            value={otherTaxes}
            inputMode="decimal"
            onChange={(e) => setOtherTaxes(e.target.value)}
          />
        </Field>
        <Field label={t('fields.note')}>
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {credit && supplier ? (
        <Field label={t('invoices.forReturn')} className="mt-4" error={errorOf('returnId')}>
          <Select value={returnId ?? ''} onChange={(e) => setReturnId(e.target.value || null)}>
            <option value="">{t('invoices.noReturn')}</option>
            {(returns.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.number} · {format.money(r.amount, r.currency)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {!credit && supplier ? (
        <section className="mt-4 flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t('invoices.uninvoiced')}</h3>
          {uninvoiced.isPending ? (
            <Skeleton className="h-12" />
          ) : pending.length ? (
            <ul className="border-line divide-line max-h-56 divide-y overflow-y-auto rounded-md border">
              {pending.map((u) => (
                <li key={u.line.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Checkbox
                    checked={lines.some((l) => l.receiptLineId === u.line.id)}
                    onCheckedChange={(v) => toggle(u, v === true)}
                    aria-label={u.line.item.productName}
                  />
                  <div className="min-w-0 flex-1">
                    <PurchaseItemCell item={u.line.item} />
                    <span className="text-ink-3 text-xs">
                      {u.receipt.number} · {format.day(u.receipt.receivedOn)}
                      {u.order ? ` · ${u.order.number}` : ''}
                    </span>
                  </div>
                  <span className="text-right text-xs tabular-nums">
                    {format.number(Number(u.pendingQuantity))} ×{' '}
                    {format.money(u.line.unitPrice, u.receipt.currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-3 text-xs">{t('invoices.nothingPending')}</p>
          )}
        </section>
      ) : null}
      <div className="mt-4 flex flex-col gap-3">
        {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
        {lines.map((l, i) => (
          <PriceLine
            key={l.key}
            index={i}
            item={l.item}
            line={l}
            currency={currency}
            errorOf={errorOf}
            onChange={(patch) => update(i, patch)}
            onRemove={() => setLines((ls) => ls.filter((_, j) => j !== i))}
            hint={
              l.reference ? (
                <span className="text-ink-3 text-xs">
                  {t('invoices.against', { ref: l.reference })}
                </span>
              ) : l.item ? null : (
                <Field label={t('fields.description')} error={errorOf(`lines.${i}.description`)}>
                  <Input
                    value={l.description}
                    maxLength={200}
                    onChange={(e) => update(i, { description: e.target.value })}
                  />
                </Field>
              )
            }
          />
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-64 flex-1">
            <PurchasablePicker
              placeholder={t('invoices.addItem')}
              onPick={(s) =>
                setLines((ls) => [
                  ...ls,
                  {
                    key: key(),
                    receiptLineId: null,
                    item: itemFromSellable(s),
                    description: '',
                    reference: null,
                    quantity: '1',
                    unitPrice: '',
                    discountPercent: '0',
                    ivaRate: null,
                  },
                ])
              }
            />
          </div>
          <Button
            icon={Plus}
            onClick={() =>
              setLines((ls) => [
                ...ls,
                {
                  key: key(),
                  receiptLineId: null,
                  item: null,
                  description: '',
                  reference: null,
                  quantity: '1',
                  unitPrice: '',
                  discountPercent: '0',
                  ivaRate: 'iva_21',
                },
              ])
            }
          >
            {t('invoices.addConcept')}
          </Button>
        </div>
        {lines.length ? (
          <LiveTotals
            currency={currency}
            otherTaxes={otherTaxes}
            lines={lines.map((l) => ({ ...l, productRate: l.item?.ivaRate ?? null }))}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

export function InvoiceDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('purchasing');
  const tc = useTranslations();
  const format = useFormat();
  const iva = useIvaLabel();
  const refresh = usePurchasingRefresh();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const invoice = useQuery({
    queryKey: ['purchasing', 'invoice', id],
    queryFn: () => api<InvoiceDto>(`purchasing/invoices/${id}`),
  });
  const x = invoice.data;
  const voidIt = useMutation({
    mutationFn: () =>
      api<InvoiceDto>(`purchasing/invoices/${id}/void`, {
        method: 'POST',
        body: { version: x!.version, reason: reason.trim() },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['purchasing', 'invoice', d.id], d);
      refresh();
      setVoiding(false);
      toast({ title: t('invoices.voided') });
    },
    onError: showError,
  });
  return (
    <Drawer
      open
      width={720}
      onOpenChange={(v) => !v && onClose()}
      title={
        x
          ? `${t(`kind.${x.kind}`)} ${x.letter ?? ''} ${x.documentNumber} · ${x.supplier.name}`
          : t('invoices.title')
      }
      footer={
        x?.can.void ? (
          <Button variant="danger" onClick={() => setVoiding(true)}>
            {t('invoices.void')}
          </Button>
        ) : undefined
      }
    >
      {invoice.error ? (
        <LoadError error={invoice.error} retry={invoice.refetch} />
      ) : !x ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <InvoiceStatusBadge status={x.status} />
            {x.status === 'posted' ? <ReconciliationBadge value={x.reconciliation} /> : null}
            <span className="text-ink-3 text-xs">
              {x.number} · {x.branch.name} · {x.createdBy?.name ?? ''} ·{' '}
              {format.dateTime(x.createdAt)}
            </span>
          </div>
          {x.status === 'voided' ? (
            <Banner tone="warn">
              <strong className="font-semibold">{t('invoices.voidedTitle')}</strong> {x.voidReason}
            </Banner>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <dt className="text-ink-3">{t('fields.issuedOn')}</dt>
            <dd>{format.day(x.issuedOn)}</dd>
            <dt className="text-ink-3">{t('fields.dueOn')}</dt>
            <dd>{x.dueOn ? format.day(x.dueOn) : '—'}</dd>
            <dt className="text-ink-3">{t('fields.currency')}</dt>
            <dd>
              {x.currency}
              {x.exchangeRate ? ` · ${t('rateValue', { rate: x.exchangeRate })}` : ''}
            </dd>
            {x.obligation ? (
              <>
                <dt className="text-ink-3">{t('invoices.obligation')}</dt>
                <dd>
                  {x.obligation.number} · {t(`obligationStatus.${x.obligation.status}`)}
                  {Number(x.obligation.outstanding) && x.obligation.status !== 'cancelled'
                    ? ` · ${format.money(x.obligation.outstanding, x.currency)}`
                    : ''}
                </dd>
              </>
            ) : null}
            {x.order ? (
              <>
                <dt className="text-ink-3">{t('fields.order')}</dt>
                <dd>{x.order.number}</dd>
              </>
            ) : null}
            {x.return ? (
              <>
                <dt className="text-ink-3">{t('fields.return')}</dt>
                <dd>{x.return.number}</dd>
              </>
            ) : null}
          </dl>
          {x.note ? <p className="text-ink-2">{x.note}</p> : null}
          <ul className="flex flex-col gap-2">
            {x.lines.map((l) => (
              <li key={l.id} className="border-line rounded-md border p-2.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    {l.item ? (
                      <PurchaseItemCell item={l.item} />
                    ) : (
                      <span className="font-medium">{l.description}</span>
                    )}
                    <p className="text-ink-3 text-xs">
                      {format.number(Number(l.quantity))} × {format.money(l.unitPrice, x.currency)}
                      {Number(l.discountPercent) ? ` − ${l.discountPercent} %` : ''} ·{' '}
                      {iva(l.ivaRate)}
                    </p>
                    {l.receiptLine ? (
                      <p className="text-ink-3 text-xs">
                        {t('invoices.receivedRef', {
                          receipt: l.receiptLine.receipt.number,
                          quantity: format.number(Number(l.receiptLine.quantity)),
                          price: format.money(l.receiptLine.unitPrice, x.currency),
                        })}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-1 text-xs">
                    <span className="tabular-nums">{format.money(l.net, x.currency)}</span>
                    <MatchBadge value={l.match} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {x.totals.byRate.length > 1 ? (
            <ul className="text-ink-3 ml-auto text-xs">
              {x.totals.byRate.map((b) => (
                <li key={b.ivaRate}>
                  {iva(b.ivaRate)}: {format.money(b.net, x.currency)} →{' '}
                  {format.money(b.tax, x.currency)}
                </li>
              ))}
            </ul>
          ) : null}
          <TotalsBlock {...x.totals} currency={x.currency} />
          <Attachments
            ownerType="purchase_invoice"
            ownerId={x.id}
            canUpload={x.status !== 'voided'}
          />
        </div>
      )}
      {voiding && x ? (
        <Dialog
          open
          onOpenChange={(v) => !v && setVoiding(false)}
          title={t('invoices.voidTitle', { number: x.documentNumber })}
          description={t('invoices.voidBody')}
          footer={
            <>
              <Button onClick={() => setVoiding(false)}>{tc('ui.cancel')}</Button>
              <Button
                variant="danger"
                disabled={!reason.trim()}
                loading={voidIt.isPending}
                onClick={() => voidIt.mutate()}
              >
                {t('invoices.void')}
              </Button>
            </>
          }
        >
          <Field label={t('fields.reason')} required>
            <Textarea
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </Dialog>
      ) : null}
    </Drawer>
  );
}
