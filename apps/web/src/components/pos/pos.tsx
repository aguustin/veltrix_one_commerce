'use client';

import type { QuoteSale, SaleDto, SalePage, Sellable } from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Kbd,
  Skeleton,
  toast,
} from '@commerce/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Minus,
  PauseCircle,
  Percent,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  ShoppingCart,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { useSession } from '@/components/session';
import { ApiError, api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { OpenShiftDialog } from '../cash/cash';
import { CustomerDialog } from '../customers/customers';
import { CheckoutDialog } from '../sales/checkout';
import {
  CustomerPicker,
  defaultWarehouse,
  draftKey,
  num,
  SaleTotalsBlock,
  SalesWarehouseSelect,
  SellablePicker,
  sellableLabel,
  useFiscalName,
  useOpenRegister,
  useQuote,
  useSalesRefresh,
  useSalesWarehouses,
  type PickedCustomer,
} from '../sales/common';

interface CartLine {
  key: string;
  presentationId: string;
  label: string;
  sku: string | null;
  quantity: string;
  discountPercent: string;
  /** Precio distinto del de lista; vacío = el de lista. */
  unitPrice: string;
}

const KEY_CHARGE = 'F8';
const KEY_SUSPEND = 'F4';

const lineOf = (s: Sellable): CartLine => ({
  key: draftKey(),
  presentationId: s.presentationId,
  label: sellableLabel(s),
  sku: s.sku,
  quantity: '1',
  discountPercent: '0',
  unitPrice: '',
});

/**
 * Punto de venta (04 §8): búsqueda y lector de códigos, carrito con precios y promociones en vivo,
 * cliente, descuentos autorizados, suspensión y recuperación, cobro mixto y ticket.
 * Atajos: F2 buscar, F4 suspender, F8 cobrar.
 */
export function PointOfSale() {
  const t = useTranslations('pos');
  const tc = useTranslations();
  const { can } = useSession();
  const { active: branch } = useActiveBranch();
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const warehouses = useSalesWarehouses();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const warehouse =
    (warehouses.data ?? []).find((w) => w.id === warehouseId && w.branch.id === branch?.id) ??
    defaultWarehouse(warehouses.data, branch?.id);
  const register = useOpenRegister(branch?.id);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [globalDiscount, setGlobalDiscount] = useState('0');
  const [held, setHeld] = useState<{ id: string; version: number; label: string | null } | null>(
    null,
  );
  const [code, setCode] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [discounting, setDiscounting] = useState(false);
  const [newCustomer, setNewCustomer] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [receipt, setReceipt] = useState<{ sale: SaleDto; change: number } | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const pricing: QuoteSale | null = warehouse
    ? {
        warehouseId: warehouse.id,
        channel: 'store',
        customerId: customer?.id ?? null,
        currency: null,
        globalDiscountPercent: decimalField(globalDiscount) ?? '0',
        lines: lines.map((l) => ({
          presentationId: l.presentationId,
          quantity: decimalField(l.quantity) ?? '0',
          unitPrice: l.unitPrice.trim() ? (decimalField(l.unitPrice, 2) ?? null) : null,
          discountPercent: decimalField(l.discountPercent) ?? '0',
          lotId: null,
          serials: [],
        })),
      }
    : null;
  const quote = useQuote(pricing);
  const q = quote.data && quote.data.lines.length === lines.length ? quote.data : null;
  const ready =
    !!q && !quote.isFetching && lines.length > 0 && lines.every((l) => num(l.quantity, 4) > 0);
  const hasProblems = !!q?.lines.some((l) => l.warnings.some((w) => w !== 'no_stock'));

  const reset = useCallback(() => {
    setLines([]);
    setCustomer(null);
    setGlobalDiscount('0');
    setHeld(null);
    setTimeout(() => scanRef.current?.focus(), 0);
  }, []);

  const add = useCallback((s: Sellable) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.presentationId === s.presentationId && !l.unitPrice.trim());
      if (i < 0) return [...ls, lineOf(s)];
      return ls.map((l, j) => (j === i ? { ...l, quantity: String(num(l.quantity, 4) + 1) } : l));
    });
  }, []);

  const lookup = useMutation({
    mutationFn: (c: string) => api<Sellable>(`catalog/lookup?code=${encodeURIComponent(c)}`),
    onSuccess: (s) => {
      add(s);
      setCode('');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 404)
        toast({ title: t('notFound', { code }), tone: 'error' });
      else showError(e);
    },
  });

  const suspend = useMutation({
    mutationFn: () => {
      const body = {
        ...pricing!,
        deliveryMode: 'immediate',
        deliveryAddress: null,
        deliveryOn: null,
      };
      return held
        ? api<SaleDto>(`sales/${held.id}`, {
            method: 'PATCH',
            body: { ...body, heldLabel: customer?.name ?? held.label, version: held.version },
          })
        : api<SaleDto>('sales', {
            method: 'POST',
            body: {
              ...body,
              kind: 'cart',
              heldLabel: customer?.name ?? null,
              note: null,
              idempotencyKey: crypto.randomUUID(),
            },
          });
    },
    onSuccess: () => {
      refresh();
      toast({ title: t('suspended') });
      reset();
    },
    onError: showError,
  });

  const canCheckout = ready && !hasProblems;
  const hasPricing = pricing !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        scanRef.current?.focus();
      } else if (e.key === 'F4' && lines.length && hasPricing && !suspend.isPending) {
        e.preventDefault();
        suspend.mutate();
      } else if (e.key === 'F8' && canCheckout) {
        e.preventDefault();
        setCheckingOut(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lines.length, hasPricing, suspend, canCheckout]);

  const setLine = (i: number, patch: Partial<CartLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const currency = q?.currency ?? 'ARS';

  if (!branch) return <Skeleton className="h-64" />;
  return (
    <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="bg-surface border-line flex min-h-0 flex-col rounded-lg border">
        <div className="border-line flex flex-wrap items-end gap-2 border-b p-3">
          <form
            className="flex min-w-64 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) lookup.mutate(code.trim());
            }}
          >
            <ScanBarcode size={18} aria-hidden className="text-ink-3" />
            <Input
              ref={scanRef}
              autoFocus
              value={code}
              aria-label={t('scan')}
              placeholder={t('scan')}
              onChange={(e) => setCode(e.target.value)}
            />
          </form>
          <div className="w-80">
            <SellablePicker onPick={add} placeholder={t('search')} />
          </div>
          <div className="w-56">
            <SalesWarehouseSelect
              value={warehouse?.id ?? null}
              onChange={setWarehouseId}
              branchId={branch.id}
            />
          </div>
        </div>
        {!warehouses.isPending && !warehouse ? (
          <div className="p-3">
            <Banner tone="warn">{t('noWarehouse')}</Banner>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto">
          {lines.length === 0 ? (
            <EmptyState
              icon={ShoppingCart}
              title={t('emptyCart')}
              description={t('emptyCartBody')}
            />
          ) : (
            <ul className="divide-line divide-y">
              {lines.map((l, i) => {
                const ql = q?.lines[i];
                return (
                  <li key={l.key} className="flex items-center gap-3 px-3 py-2">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setEditing(i)}
                    >
                      <span className="block truncate font-medium">{l.label}</span>
                      <span className="text-ink-3 block text-xs">
                        {[
                          l.sku,
                          ql?.unitPrice ? format.money(ql.unitPrice, currency) : null,
                          Number(l.discountPercent)
                            ? t('lineDiscount', { percent: l.discountPercent })
                            : null,
                          ...(ql?.promotions.map((p) => p.name) ?? []),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {ql?.warnings.length ? (
                        <span className="mt-1 flex gap-1">
                          {ql.warnings.map((w) => (
                            <Badge key={w} tone={w === 'no_stock' ? 'warn' : 'danger'}>
                              {t(`warnings.${w}`)}
                            </Badge>
                          ))}
                        </span>
                      ) : null}
                    </button>
                    <div className="flex items-center gap-1">
                      <IconButton
                        icon={Minus}
                        size="sm"
                        label={t('less')}
                        onClick={() =>
                          num(l.quantity, 4) <= 1
                            ? setLines((ls) => ls.filter((_, j) => j !== i))
                            : setLine(i, { quantity: String(num(l.quantity, 4) - 1) })
                        }
                      />
                      <Input
                        aria-label={t('quantity')}
                        className="w-16 text-center"
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) => setLine(i, { quantity: e.target.value })}
                      />
                      <IconButton
                        icon={Plus}
                        size="sm"
                        label={t('more')}
                        onClick={() => setLine(i, { quantity: String(num(l.quantity, 4) + 1) })}
                      />
                    </div>
                    <span className="w-28 text-right font-medium tabular-nums">
                      {ql ? format.money(ql.total, currency) : '…'}
                    </span>
                    <IconButton
                      icon={X}
                      size="sm"
                      label={tc('ui.remove')}
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-3">
        <div className="bg-surface border-line flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex items-end gap-2">
            <Field label={t('customer')} className="flex-1">
              <CustomerPicker
                value={customer}
                onChange={setCustomer}
                placeholder={t('finalConsumer')}
                onCreate={can('customers.manage') ? (s) => setNewCustomer(s) : undefined}
              />
            </Field>
            {can('customers.manage') ? (
              <IconButton
                icon={UserPlus}
                label={t('newCustomer')}
                onClick={() => setNewCustomer('')}
              />
            ) : null}
          </div>
          {q?.customer ? (
            <p className="text-ink-3 text-xs">
              {[
                q.customer.priceList?.name,
                q.customer.discountPercent
                  ? t('customerDiscount', { percent: q.customer.discountPercent })
                  : null,
                q.customer.credit.enabled
                  ? q.customer.credit.available !== null
                    ? t('creditAvailable', {
                        amount: format.money(q.customer.credit.available, currency),
                      })
                    : t('creditNoLimit')
                  : null,
                Number(q.customer.credit.overdue)
                  ? t('overdue', { amount: format.money(q.customer.credit.overdue, currency) })
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
        </div>

        <div className="bg-surface border-line flex flex-col gap-3 rounded-lg border p-3">
          {held ? (
            <Banner tone="info">{t('recovered', { label: held.label ?? t('cart') })}</Banner>
          ) : null}
          {q?.needs.discountException ? (
            <Banner tone="warn">{t('discountException', { max: q.maxDiscountPercent })}</Banner>
          ) : null}
          {q?.needs.priceException ? <Banner tone="warn">{t('priceException')}</Banner> : null}
          {quote.error ? <Banner tone="danger">{t('quoteError')}</Banner> : null}
          {q ? (
            <SaleTotalsBlock totals={q.totals} currency={currency} />
          ) : (
            <p className="text-ink-3 text-sm">{t('noTotals')}</p>
          )}
          <Button
            variant="primary"
            className="h-12 text-base"
            disabled={!canCheckout}
            onClick={() => setCheckingOut(true)}
          >
            {t('charge')} <Kbd>{KEY_CHARGE}</Kbd>
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button
              icon={PauseCircle}
              disabled={!lines.length || !pricing}
              loading={suspend.isPending}
              onClick={() => suspend.mutate()}
            >
              {t('suspend')} <Kbd>{KEY_SUSPEND}</Kbd>
            </Button>
            <Button icon={RotateCcw} onClick={() => setRecovering(true)}>
              {t('recover')}
            </Button>
            {can('sales.discount') ? (
              <Button icon={Percent} disabled={!lines.length} onClick={() => setDiscounting(true)}>
                {t('discount')}
              </Button>
            ) : null}
            <Button icon={Trash2} disabled={!lines.length && !customer} onClick={reset}>
              {t('clear')}
            </Button>
          </div>
        </div>

        <div className="bg-surface border-line rounded-lg border p-3 text-sm">
          {register.open ? (
            <span className="flex items-center gap-2">
              <Badge tone="ok">{t('shiftOpen')}</Badge>
              {register.open.name} · {register.open.openShift?.number}
            </span>
          ) : (
            <div className="flex flex-col gap-2">
              <span className="text-ink-2">{t('noShift')}</span>
              {can('cash.operate') && register.registers.length ? (
                <div>
                  <Button onClick={() => setOpening(true)}>{t('openShift')}</Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </aside>

      {checkingOut && q && pricing ? (
        <CheckoutDialog
          pricing={pricing}
          quote={q}
          sale={held}
          registerId={register.open?.id ?? null}
          onClose={() => setCheckingOut(false)}
          onPriceChanged={() => {
            setCheckingOut(false);
            void quote.refetch();
            toast({ title: t('priceChanged'), tone: 'error' });
          }}
          onDone={(sale, change) => {
            setCheckingOut(false);
            refresh();
            reset();
            setReceipt({ sale, change });
          }}
        />
      ) : null}
      {editing !== null && lines[editing] ? (
        <LineDialog
          line={lines[editing]}
          canDiscount={can('sales.discount')}
          canPrice={can('sales.price.override')}
          onClose={() => setEditing(null)}
          onSave={(patch) => {
            setLine(editing, patch);
            setEditing(null);
          }}
        />
      ) : null}
      {discounting ? (
        <DiscountDialog
          value={globalDiscount}
          max={q?.maxDiscountPercent ?? null}
          onClose={() => setDiscounting(false)}
          onSave={(v) => {
            setGlobalDiscount(v);
            setDiscounting(false);
          }}
        />
      ) : null}
      {recovering ? (
        <HeldDialog
          branchId={branch.id}
          onClose={() => setRecovering(false)}
          onRecover={(s) => {
            setRecovering(false);
            setLines(
              s.lines.map((l) => ({
                key: l.id,
                presentationId: l.item.presentationId,
                label: sellableLabel(l.item),
                sku: l.item.sku,
                quantity: editableDecimal(l.quantity, format.locale),
                discountPercent: editableDecimal(l.discountPercent, format.locale),
                unitPrice: l.priceOverridden ? editableDecimal(l.unitPrice, format.locale) : '',
              })),
            );
            setCustomer(s.customer ? { id: s.customer.id, name: s.customer.name } : null);
            setGlobalDiscount(editableDecimal(s.globalDiscountPercent, format.locale));
            setWarehouseId(s.warehouse.id);
            setHeld({ id: s.id, version: s.version, label: s.heldLabel });
          }}
        />
      ) : null}
      {newCustomer !== null ? (
        <CustomerDialog
          initialName={newCustomer}
          onClose={() => setNewCustomer(null)}
          onSaved={(c) => {
            setNewCustomer(null);
            setCustomer({ id: c.id, name: c.tradeName ?? c.name });
          }}
        />
      ) : null}
      {opening && register.registers[0] ? (
        <OpenShiftDialog
          register={register.registers[0]}
          onClose={() => setOpening(false)}
          onOpened={() => setOpening(false)}
        />
      ) : null}
      {receipt ? <ReceiptDialog {...receipt} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}

function LineDialog({
  line,
  canDiscount,
  canPrice,
  onClose,
  onSave,
}: {
  line: CartLine;
  canDiscount: boolean;
  canPrice: boolean;
  onClose: () => void;
  onSave: (patch: Partial<CartLine>) => void;
}) {
  const t = useTranslations('pos');
  const tc = useTranslations();
  const [quantity, setQuantity] = useState(line.quantity);
  const [discount, setDiscount] = useState(line.discountPercent);
  const [price, setPrice] = useState(line.unitPrice);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={line.label}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            onClick={() => onSave({ quantity, discountPercent: discount || '0', unitPrice: price })}
          >
            {tc('ui.apply')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('quantity')}>
          <Input
            value={quantity}
            inputMode="decimal"
            autoFocus
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        {canDiscount ? (
          <Field label={t('discountPercent')}>
            <Input
              value={discount}
              inputMode="decimal"
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Field>
        ) : null}
        {canPrice ? (
          <Field label={t('priceOverride')} hint={t('priceOverrideHint')}>
            <Input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function DiscountDialog({
  value,
  max,
  onClose,
  onSave,
}: {
  value: string;
  max: string | null;
  onClose: () => void;
  onSave: (v: string) => void;
}) {
  const t = useTranslations('pos');
  const tc = useTranslations();
  const [v, setV] = useState(value === '0' ? '' : value);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('globalDiscount')}
      description={max ? t('maxDiscount', { max }) : undefined}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button variant="primary" onClick={() => onSave(v.trim() || '0')}>
            {tc('ui.apply')}
          </Button>
        </>
      }
    >
      <Field label={t('discountPercent')}>
        <Input
          value={v}
          inputMode="decimal"
          autoFocus
          className="w-28"
          onChange={(e) => setV(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}

function HeldDialog({
  branchId,
  onClose,
  onRecover,
}: {
  branchId: string;
  onClose: () => void;
  onRecover: (s: SaleDto) => void;
}) {
  const t = useTranslations('pos');
  const tc = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const refresh = useSalesRefresh();
  const held = useQuery({
    queryKey: ['sales', 'list', { view: 'held', branchId }],
    queryFn: () => api<SalePage>(`sales?view=held&branchId=${branchId}&limit=50`),
    select: (d) => d.items,
  });
  const open = useMutation({
    mutationFn: (id: string) => api<SaleDto>(`sales/${id}`),
    onSuccess: onRecover,
    onError: showError,
  });
  const discard = useMutation({
    mutationFn: async (id: string) => {
      const s = await api<SaleDto>(`sales/${id}`);
      return api(`sales/${id}/cancel`, {
        method: 'POST',
        body: { version: s.version, reason: t('discardReason') },
      });
    },
    onSuccess: () => {
      refresh();
      void held.refetch();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('heldTitle')}
      footer={<Button onClick={onClose}>{tc('ui.close')}</Button>}
    >
      {held.isPending ? (
        <Skeleton className="h-24" />
      ) : !held.data?.length ? (
        <EmptyState icon={PauseCircle} title={t('heldEmpty')} />
      ) : (
        <ul className="divide-line divide-y">
          {held.data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{s.heldLabel ?? s.customer?.name ?? t('cart')}</span>
                <span className="text-ink-3 text-xs">
                  {format.dateTime(s.createdAt)} · {s.createdBy?.name ?? ''}
                </span>
              </span>
              <span className="tabular-nums">{format.money(s.total, s.currency)}</span>
              <Button
                variant="tertiary"
                loading={discard.isPending && discard.variables === s.id}
                onClick={() => discard.mutate(s.id)}
              >
                {t('discard')}
              </Button>
              <Button
                variant="primary"
                loading={open.isPending && open.variables === s.id}
                onClick={() => open.mutate(s.id)}
              >
                {t('recover')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** Venta confirmada: vuelto, comprobante y ticket para imprimir. */
export function ReceiptDialog({
  sale,
  change,
  onClose,
}: {
  sale: SaleDto;
  change: number;
  onClose: () => void;
}) {
  const t = useTranslations('pos');
  const tp = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const { me } = useSession();
  const fiscalName = useFiscalName();
  const money = (v: string | number) => format.money(v, sale.currency);
  const print = () => {
    const rows = sale.lines
      .map(
        (l) =>
          `<tr><td>${esc(sellableLabel(l.item))}<br><small>${esc(format.number(Number(l.quantity)))} × ${esc(money(l.unitPrice))}</small></td><td class="r">${esc(money(l.total))}</td></tr>`,
      )
      .join('');
    const pays = sale.payments
      .filter((p) => p.direction === 'inbound')
      .map(
        (p) =>
          `<tr><td>${esc(tp(`methods.${p.method}`))}</td><td class="r">${esc(money(p.amount))}</td></tr>`,
      )
      .join('');
    const fiscal = sale.fiscal
      ? `<p>${esc(fiscalName(sale.fiscal))}<br>${
          sale.fiscal.cae
            ? `CAE ${esc(sale.fiscal.cae)} · ${esc(t('caeDue', { date: sale.fiscal.caeDueOn ? format.day(sale.fiscal.caeDueOn) : '' }))}`
            : esc(t('fiscalPending'))
        }${sale.fiscal.environment !== 'production' ? `<br><b>${esc(t('notValid'))}</b>` : ''}</p>`
      : `<p>${esc(t('notFiscal'))}</p>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.number ?? '')}</title><style>
body{font:12px/1.35 ui-monospace,monospace;width:72mm;margin:0 auto;padding:4mm}h1{font-size:14px;margin:0 0 4px}
table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}
.t td{border-top:1px dashed #000;font-weight:bold}p{margin:6px 0}</style></head><body>
<h1>${esc(me.organization.name)}</h1><p>${esc(sale.branch.name)}<br>${esc(sale.number ?? '')} · ${esc(format.dateTime(sale.confirmedAt ?? sale.createdAt))}${
      sale.customer ? `<br>${esc(sale.customer.name)}` : ''
    }</p><table>${rows}<tr class="t"><td>${esc(t('total'))}</td><td class="r">${esc(money(sale.total))}</td></tr></table>
<table>${pays}${change > 0 ? `<tr><td>${esc(tp('changeLabel'))}</td><td class="r">${esc(money(change))}</td></tr>` : ''}</table>${fiscal}
<p>${esc(t('thanks'))}</p></body></html>`;
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.append(frame);
    const doc = frame.contentWindow!.document;
    doc.open();
    doc.write(html);
    doc.close();
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 1000);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('done', { number: sale.number ?? '' })}
      footer={
        <>
          <Button icon={Printer} onClick={print}>
            {t('print')}
          </Button>
          <Button variant="primary" autoFocus onClick={onClose}>
            {t('nextSale')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {change > 0 ? (
          <p className="text-center text-2xl font-semibold tabular-nums">
            {tp('changeLabel')}: {money(change)}
          </p>
        ) : null}
        <dl className="grid grid-cols-2 gap-1">
          <dt className="text-ink-2">{t('total')}</dt>
          <dd className="text-right tabular-nums">{money(sale.total)}</dd>
          {Number(sale.balanceDue) ? (
            <>
              <dt className="text-warn">{t('balanceDue')}</dt>
              <dd className="text-warn text-right tabular-nums">{money(sale.balanceDue)}</dd>
            </>
          ) : null}
          {Number(sale.creditAmount) ? (
            <>
              <dt className="text-ink-2">{t('toAccount')}</dt>
              <dd className="text-right tabular-nums">{money(sale.creditAmount)}</dd>
            </>
          ) : null}
        </dl>
        {sale.payments.some((p) => p.status === 'pending') ? (
          <Banner tone="info">{t('pendingTransfer')}</Banner>
        ) : null}
        {sale.fiscal ? (
          <Banner
            tone={
              sale.fiscal.status === 'authorized'
                ? 'ok'
                : sale.fiscal.status === 'pending'
                  ? 'warn'
                  : 'danger'
            }
          >
            {fiscalName(sale.fiscal)} ·{' '}
            {sale.fiscal.cae
              ? `CAE ${sale.fiscal.cae}`
              : sale.fiscal.status === 'pending'
                ? t('fiscalPending')
                : (sale.fiscal.lastError ?? tc('fiscal.status.rejected'))}
          </Banner>
        ) : null}
        {sale.deliveryMode !== 'immediate' ? (
          <p className="text-ink-2">{t(`deliveryPending.${sale.deliveryMode}`)}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
