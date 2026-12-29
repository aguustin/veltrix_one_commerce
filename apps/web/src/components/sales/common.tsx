'use client';

import {
  PaymentMethod,
  type CashRegisterDto,
  type CustomerRow,
  type DeliveryStatus,
  type FiscalRef,
  type InventoryWarehouse,
  type PaymentInput,
  type PaymentProviderOption,
  type PaymentStatus,
  type Quote,
  type QuoteSale,
  type SaleItem,
  type SalePaymentStatus,
  type SaleStatus,
  type SaleTotals,
  type Sellable,
} from '@commerce/contracts';
import { cashChange } from '@commerce/shared';
import { Badge, Button, Combobox, Field, IconButton, Input, Select, type Tone } from '@commerce/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';

/** Depósitos donde quien vende puede vender (habilitados para ventas). */
export const useSalesWarehouses = () =>
  useQuery({
    queryKey: ['sales', 'warehouses'],
    queryFn: () => api<{ items: InventoryWarehouse[] }>('sales/warehouses'),
    select: (d) => d.items.filter((w) => w.allowsSales),
    staleTime: 60_000,
  });

/** Depósito de venta predeterminado de una sucursal. */
export const defaultWarehouse = (items: InventoryWarehouse[] | undefined, branchId?: string) => {
  const active = (items ?? []).filter((w) => w.isActive && (!branchId || w.branch.id === branchId));
  return active.find((w) => w.isDefault) ?? active[0] ?? null;
};

export function SalesWarehouseSelect({
  value,
  onChange,
  branchId,
  allowAll,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  branchId?: string;
  allowAll?: boolean;
}) {
  const t = useTranslations('sales');
  const warehouses = useSalesWarehouses();
  return (
    <Select
      aria-label={t('fields.warehouse')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      {allowAll ? <option value="">{t('allWarehouses')}</option> : <option value="" disabled />}
      {(warehouses.data ?? [])
        .filter((w) => (w.isActive || w.id === value) && (!branchId || w.branch.id === branchId))
        .map((w) => (
          <option key={w.id} value={w.id}>
            {w.name} · {w.branch.name}
          </option>
        ))}
    </Select>
  );
}

/** Cliente elegido en un buscador. */
export interface PickedCustomer {
  id: string;
  name: string;
}

export const customerHint = (c: Pick<CustomerRow, 'code' | 'docNumber' | 'email' | 'phone'>) =>
  [c.code, c.docNumber, c.email, c.phone].filter(Boolean).join(' · ') || undefined;

/** Búsqueda de clientes activos por nombre, documento, código, email o teléfono. */
export function CustomerPicker({
  value,
  onChange,
  placeholder,
  onCreate,
}: {
  value: PickedCustomer | null;
  onChange: (c: PickedCustomer | null) => void;
  placeholder?: string;
  onCreate?: (query: string) => void;
}) {
  const t = useTranslations('sales');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 250);
  const found = useQuery({
    queryKey: ['customers', 'search', query],
    queryFn: () => api<{ items: CustomerRow[] }>(`customers/search?q=${encodeURIComponent(query)}`),
    enabled: query.length > 0,
    select: (d) => d.items,
    placeholderData: (p) => p,
  });
  return (
    <Combobox
      options={(query ? (found.data ?? []) : []).map((c) => ({
        value: c.id,
        label: c.tradeName ?? c.name,
        hint: customerHint(c),
      }))}
      value={value?.id ?? null}
      selectedLabel={value?.name}
      onChange={(id) => {
        const c = found.data?.find((x) => x.id === id);
        onChange(c ? { id: c.id, name: c.tradeName ?? c.name } : null);
      }}
      onSearch={setQ}
      loading={found.isFetching}
      placeholder={placeholder ?? t('pickCustomer')}
      onCreate={onCreate}
      createLabel={onCreate ? (s) => t('createCustomer', { name: s }) : undefined}
      clearable
    />
  );
}

/** Búsqueda de presentaciones que se venden. */
export function SellablePicker({
  onPick,
  placeholder,
}: {
  onPick: (s: Sellable) => void;
  placeholder?: string;
}) {
  const t = useTranslations('sales');
  const [q, setQ] = useState('');
  const query = useDebounced(q, 200);
  const found = useQuery({
    queryKey: ['catalog', 'sellables', 'sale', query],
    queryFn: () =>
      api<{ items: Sellable[] }>(`catalog/sellables?purpose=sale&q=${encodeURIComponent(query)}`),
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
      value={null}
      onChange={(id) => {
        const s = found.data?.find((x) => x.presentationId === id);
        if (s) onPick(s);
      }}
      onSearch={setQ}
      loading={found.isFetching}
      placeholder={placeholder ?? t('addItem')}
    />
  );
}

export const sellableLabel = (s: {
  productName: string;
  variantLabel: string;
  presentationName: string;
}) => [s.productName, s.variantLabel, s.presentationName].filter(Boolean).join(' · ');

export function SaleItemCell({ item, extra }: { item: SaleItem; extra?: string | null }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-medium">{sellableLabel(item)}</span>
      {item.sku || extra ? (
        <span className="text-ink-3 truncate text-xs">
          {[item.sku, extra].filter(Boolean).join(' · ')}
        </span>
      ) : null}
    </span>
  );
}

// ── Estados ──────────────────────────────────────────────────
const SALE_TONE: Record<SaleStatus, Tone> = {
  draft: 'neutral',
  confirmed: 'ok',
  cancelled: 'danger',
};
export function SaleStatusBadge({ status, order }: { status: SaleStatus; order?: boolean }) {
  const t = useTranslations('sales');
  return (
    <Badge tone={SALE_TONE[status]}>
      {status === 'draft' && order ? t('status.order') : t(`status.${status}`)}
    </Badge>
  );
}

const PAY_TONE: Record<SalePaymentStatus, Tone> = { unpaid: 'warn', partial: 'warn', paid: 'ok' };
export function SalePaymentBadge({ status }: { status: SalePaymentStatus }) {
  const t = useTranslations('sales.paymentStatus');
  return <Badge tone={PAY_TONE[status]}>{t(status)}</Badge>;
}

const DELIVERY_TONE: Record<DeliveryStatus, Tone> = {
  pending: 'warn',
  partial: 'warn',
  delivered: 'ok',
};
export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  const t = useTranslations('sales.deliveryStatus');
  return <Badge tone={DELIVERY_TONE[status]}>{t(status)}</Badge>;
}

const PAYMENT_TONE: Record<PaymentStatus, Tone> = {
  pending: 'warn',
  confirmed: 'ok',
  rejected: 'danger',
};
export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const t = useTranslations('payments.status');
  return <Badge tone={PAYMENT_TONE[status]}>{t(status)}</Badge>;
}

const FISCAL_TONE: Record<FiscalRef['status'], Tone> = {
  pending: 'warn',
  authorized: 'ok',
  rejected: 'danger',
};
export function FiscalBadge({ status }: { status: FiscalRef['status'] }) {
  const t = useTranslations('fiscal.status');
  return <Badge tone={FISCAL_TONE[status]}>{t(status)}</Badge>;
}

/** "Factura B 00003-00000012" (sin número: pendiente). */
export function useFiscalName() {
  const t = useTranslations('fiscal');
  return (f: { kind: string; letter: string; pointOfSale: number; number: number | null }) =>
    `${t(`kinds.${f.kind}`)} ${f.letter} ${String(f.pointOfSale).padStart(5, '0')}-${
      f.number === null ? '········' : String(f.number).padStart(8, '0')
    }`;
}

// ── Importes ─────────────────────────────────────────────────
export function SaleTotalsBlock({ totals, currency }: { totals: SaleTotals; currency: string }) {
  const t = useTranslations('sales.totals');
  const format = useFormat();
  const row = (label: string, v: string, strong = false) => (
    <div
      className={strong ? 'flex justify-between text-base font-semibold' : 'flex justify-between'}
    >
      <dt className={strong ? '' : 'text-ink-2'}>{label}</dt>
      <dd className="tabular-nums">{format.money(v, currency)}</dd>
    </div>
  );
  return (
    <dl className="flex w-full flex-col gap-1 text-sm">
      {row(t('gross'), totals.gross)}
      {Number(totals.discount) ? row(t('discount'), `-${totals.discount}`) : null}
      {row(t('net'), totals.net)}
      {row(t('tax'), totals.tax)}
      {row(t('total'), totals.total, true)}
    </dl>
  );
}

/** Cotización en vivo del carrito (misma cuenta que la confirmación). */
export function useQuote(body: QuoteSale | null) {
  const key = useDebounced(body ? JSON.stringify(body) : '', 250);
  return useQuery({
    queryKey: ['sales', 'quote', key],
    queryFn: () =>
      api<Quote>('sales/quote', { method: 'POST', body: JSON.parse(key) as QuoteSale }),
    enabled: !!key && !!body?.lines.length,
    placeholderData: (p) => p,
    staleTime: 15_000,
    retry: false,
  });
}

// ── Pagos ────────────────────────────────────────────────────
export interface PaymentDraft {
  key: string;
  method: PaymentMethod;
  amount: string;
  tendered: string;
  reference: string;
  /** Vacío: el proveedor predeterminado del medio, si hay. */
  providerId: string;
  cardBrand: string;
  installments: string;
}

export const draftKey = () => Math.random().toString(36).slice(2);

export const newPayment = (method: PaymentMethod, amount: string): PaymentDraft => ({
  key: draftKey(),
  method,
  amount,
  tendered: '',
  reference: '',
  providerId: '',
  cardBrand: '',
  installments: '',
});

/** Proveedores activos y los medios que procesan (para elegir al cobrar). */
export const useProviderOptions = () =>
  useQuery({
    queryKey: ['payments', 'provider-options'],
    queryFn: () => api<{ items: PaymentProviderOption[] }>('payments/providers/options'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

export const num = (raw: string, max = 2) => Number(decimalField(raw, max) ?? 0) || 0;

/** Pagos válidos para la API (los vacíos o en cero no se envían). */
export const paymentInputs = (drafts: PaymentDraft[]): PaymentInput[] =>
  drafts
    .filter((p) => num(p.amount) > 0)
    .map((p) => ({
      method: p.method,
      amount: decimalField(p.amount, 2) ?? p.amount,
      tendered:
        p.method === 'cash' && p.tendered.trim()
          ? (decimalField(p.tendered, 2) ?? p.tendered)
          : null,
      reference: p.reference.trim() || null,
      cardBrand:
        p.method === 'credit_card' || p.method === 'debit_card' ? p.cardBrand.trim() || null : null,
      installments:
        p.method === 'credit_card' && Number(p.installments) >= 1
          ? Math.min(60, Math.trunc(Number(p.installments)))
          : null,
      providerId: p.method !== 'cash' && p.providerId ? p.providerId : null,
    }));

export const paymentsSum = (drafts: PaymentDraft[]) =>
  drafts.reduce((a, p) => a + num(p.amount), 0);

/** Pago mixto: uno o varios medios con importe; el efectivo acepta lo entregado y calcula el vuelto. */
export function PaymentsEditor({
  value,
  onChange,
  currency,
  remaining,
  errorOf,
  path = 'payments',
  methods = PaymentMethod.options,
  allowTendered = true,
}: {
  value: PaymentDraft[];
  onChange: (v: PaymentDraft[]) => void;
  currency: string;
  /** Lo que falta cubrir: se propone al agregar un medio. */
  remaining: number;
  errorOf: (path: string) => string | undefined;
  path?: string;
  methods?: readonly PaymentMethod[];
  allowTendered?: boolean;
}) {
  const t = useTranslations('payments');
  const tc = useTranslations();
  const format = useFormat();
  const providers = useProviderOptions();
  const set = (i: number, patch: Partial<PaymentDraft>) =>
    onChange(value.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="flex flex-col gap-2">
      {value.map((p, i) => {
        const amount = decimalField(p.amount, 2);
        const tendered = decimalField(p.tendered, 2);
        const change =
          p.method === 'cash' && amount && tendered && Number(tendered) > Number(amount)
            ? cashChange(amount, tendered, currency)
            : null;
        const forMethod = (providers.data ?? []).filter((x) => x.methods.includes(p.method));
        const fallback = forMethod.find((x) => x.defaultFor.includes(p.method));
        const card = p.method === 'credit_card' || p.method === 'debit_card';
        return (
          <div
            key={p.key}
            className="border-line grid gap-2 rounded-md border p-2 sm:grid-cols-[10rem_1fr_1fr_auto]"
          >
            <Field label={t('fields.method')}>
              <Select
                value={p.method}
                onChange={(e) => set(i, { method: e.target.value as PaymentMethod })}
              >
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {t(`methods.${m}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fields.amount')} error={errorOf(`${path}.${i}.amount`)}>
              <Input
                value={p.amount}
                inputMode="decimal"
                onChange={(e) => set(i, { amount: e.target.value })}
              />
            </Field>
            {p.method === 'cash' && allowTendered ? (
              <Field
                label={t('fields.tendered')}
                hint={change ? t('change', { amount: format.money(change, currency) }) : undefined}
                error={errorOf(`${path}.${i}.tendered`)}
              >
                <Input
                  value={p.tendered}
                  inputMode="decimal"
                  onChange={(e) => set(i, { tendered: e.target.value })}
                />
              </Field>
            ) : (
              <Field label={t('fields.reference')} error={errorOf(`${path}.${i}.reference`)}>
                <Input
                  value={p.reference}
                  maxLength={100}
                  onChange={(e) => set(i, { reference: e.target.value })}
                />
              </Field>
            )}
            <div className="flex items-end pb-1">
              <IconButton
                icon={X}
                size="sm"
                label={tc('ui.remove')}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              />
            </div>
            {p.method !== 'cash' && (forMethod.length || card) ? (
              <div className="grid gap-2 sm:col-span-4 sm:grid-cols-3">
                {forMethod.length ? (
                  <Field label={t('fields.provider')} error={errorOf(`${path}.${i}.providerId`)}>
                    <Select
                      value={p.providerId}
                      onChange={(e) => set(i, { providerId: e.target.value })}
                    >
                      <option value="">
                        {fallback ? t('defaultProvider', { name: fallback.name }) : t('noProvider')}
                      </option>
                      {forMethod.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                {card ? (
                  <Field label={t('fields.cardBrand')}>
                    <Input
                      value={p.cardBrand}
                      maxLength={40}
                      onChange={(e) => set(i, { cardBrand: e.target.value })}
                    />
                  </Field>
                ) : null}
                {p.method === 'credit_card' ? (
                  <Field
                    label={t('fields.installments')}
                    error={errorOf(`${path}.${i}.installments`)}
                  >
                    <Input
                      value={p.installments}
                      inputMode="numeric"
                      maxLength={2}
                      onChange={(e) => set(i, { installments: e.target.value.replace(/\D/g, '') })}
                    />
                  </Field>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {errorOf(path) ? <p className="text-danger text-xs">{errorOf(path)}</p> : null}
      <div>
        <Button
          variant="tertiary"
          icon={Plus}
          onClick={() =>
            onChange([
              ...value,
              newPayment(
                value.some((p) => p.method === 'cash') ? 'debit_card' : 'cash',
                remaining > 0 ? remaining.toFixed(2) : '',
              ),
            ])
          }
        >
          {t('addMethod')}
        </Button>
      </div>
    </div>
  );
}

// ── Cajas ────────────────────────────────────────────────────
export const useRegisters = (enabled = true) =>
  useQuery({
    queryKey: ['cash', 'registers'],
    queryFn: () => api<{ items: CashRegisterDto[] }>('cash/registers'),
    select: (d) => d.items,
    enabled,
  });

/** Caja con turno abierto en la sucursal (la del usuario primero). */
export function useOpenRegister(branchId: string | null | undefined) {
  const { can, me } = useSession();
  const registers = useRegisters(can('cash.view'));
  const items = (registers.data ?? []).filter((r) => r.isActive && r.branch.id === branchId);
  const open = items.filter((r) => r.openShift);
  return {
    registers: items,
    loading: registers.isPending,
    open: open.find((r) => r.openShift?.openedBy?.id === me.member.id) ?? open[0] ?? null,
  };
}

export function RegisterSelect({
  value,
  onChange,
  branchId,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  branchId?: string | null;
}) {
  const t = useTranslations('cash');
  const { can } = useSession();
  const registers = useRegisters(can('cash.view'));
  return (
    <Select
      aria-label={t('fields.register')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{t('noRegister')}</option>
      {(registers.data ?? [])
        .filter((r) => r.isActive && r.openShift && (!branchId || r.branch.id === branchId))
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {r.branch.name} · {r.openShift!.number}
          </option>
        ))}
    </Select>
  );
}

/** Invalida ventas, clientes, caja, pagos, stock y comprobantes tras una operación. */
export function useSalesRefresh() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['sales', 'customers', 'cash', 'payments', 'inventory', 'fiscal', 'finance'])
      void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

/** Moneda base de la organización. */
export const useBaseCurrency = () => useSession().me.organization.baseCurrency ?? 'ARS';

/** Borrador preparado desde otro producto Veltrix (P06): lo confirma una persona. */
export function OriginBadge({ origin }: { origin: string }) {
  const t = useTranslations('sales');
  return (
    <Badge tone="accent">
      {t.has(`origins.${origin}`) ? t(`origins.${origin}`) : t('origins.other')}
    </Badge>
  );
}
