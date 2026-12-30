'use client';

import {
  IvaRate,
  type ExchangeRateLookup,
  type InventoryWarehouse,
  type InvoiceMatch,
  type PurchaseInvoiceStatus,
  type PurchaseItem,
  type PurchaseOrderStatus,
  type PurchaseReceiptStatus,
  type PurchaseReturnStatus,
  type Reconciliation,
  type Sellable,
  type SupplierDto,
} from '@commerce/contracts';
import { documentTotals, type AmountLine } from '@commerce/shared';
import { Badge, Combobox, Field, Input, Select, type Tone } from '@commerce/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useIvaLabel } from '../catalog/common';

/** Depósitos donde quien compra puede recibir o devolver (sin pedir permisos de inventario). */
export const usePurchasingWarehouses = () =>
  useQuery({
    queryKey: ['purchasing', 'warehouses'],
    queryFn: () => api<{ items: InventoryWarehouse[] }>('purchasing/warehouses'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

export function PurchaseWarehouseSelect({
  value,
  onChange,
  allowAll,
  label,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  allowAll?: boolean;
  label?: string;
}) {
  const t = useTranslations('purchasing');
  const warehouses = usePurchasingWarehouses();
  return (
    <Select
      aria-label={label ?? t('fields.warehouse')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      {allowAll ? <option value="">{t('allWarehouses')}</option> : <option value="" disabled />}
      {(warehouses.data ?? [])
        .filter((w) => allowAll || w.isActive || w.id === value)
        .map((w) => (
          <option key={w.id} value={w.id}>
            {w.name} · {w.branch.name}
          </option>
        ))}
    </Select>
  );
}

/** Búsqueda de proveedores activos por nombre, código o CUIT. */
export function SupplierPicker({
  value,
  onChange,
  selectedLabel,
  placeholder,
}: {
  value: string | null;
  onChange: (s: { id: string; name: string; currency: string | null } | null) => void;
  selectedLabel?: string;
  placeholder?: string;
}) {
  const t = useTranslations('purchasing');
  const [q, setQ] = useState('');
  const query = useDebounced(q, 250);
  const found = useQuery({
    queryKey: ['purchasing', 'supplier-search', query],
    queryFn: () =>
      api<{ items: SupplierDto[] }>(`purchasing/suppliers/search?q=${encodeURIComponent(query)}`),
    select: (d) => d.items,
    placeholderData: (p) => p,
  });
  return (
    <Combobox
      options={(found.data ?? []).map((s) => ({
        value: s.id,
        label: s.tradeName ?? s.name,
        hint:
          [s.tradeName ? s.name : null, s.code, s.taxId].filter(Boolean).join(' · ') || undefined,
      }))}
      value={value}
      onChange={(id) => {
        const s = found.data?.find((x) => x.id === id);
        onChange(s ? { id: s.id, name: s.tradeName ?? s.name, currency: s.currency } : null);
      }}
      onSearch={setQ}
      loading={found.isFetching}
      placeholder={placeholder ?? t('pickSupplier')}
      selectedLabel={selectedLabel}
      clearable
    />
  );
}

/** Búsqueda de presentaciones que se compran (con stock y habilitadas para compra). */
export function PurchasablePicker({
  onPick,
  placeholder,
}: {
  onPick: (s: Sellable) => void;
  placeholder?: string;
}) {
  const t = useTranslations('purchasing');
  const [q, setQ] = useState('');
  const query = useDebounced(q, 250);
  const found = useQuery({
    queryKey: ['catalog', 'sellables', 'purchase', query],
    queryFn: () =>
      api<{ items: Sellable[] }>(
        `catalog/sellables?purpose=purchase&q=${encodeURIComponent(query)}`,
      ),
    select: (d) => d.items,
    placeholderData: (p) => p,
  });
  return (
    <Combobox
      options={(found.data ?? []).map((s) => ({
        value: s.presentationId,
        label: [s.productName, s.variantLabel, s.presentationName].filter(Boolean).join(' · '),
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

/** Presentación de compra elegida en la búsqueda, con lo que la UI necesita de ella. */
export const itemFromSellable = (s: Sellable): PurchaseItem => ({
  variantId: s.variantId,
  productId: s.productId,
  presentationId: s.presentationId,
  productName: s.productName,
  variantLabel: s.variantLabel,
  presentationName: s.presentationName,
  factor: s.factor,
  baseUnit: s.baseUnit,
  sku: s.sku,
  ivaRate: s.ivaRate,
  tracksLots: s.tracksLots,
  tracksExpiry: s.tracksExpiry,
  tracksSerials: s.tracksSerials,
});

export const purchaseItemLabel = (i: PurchaseItem) =>
  [i.productName, i.variantLabel, i.presentationName].filter(Boolean).join(' · ');

export function PurchaseItemCell({ item, extra }: { item: PurchaseItem; extra?: string | null }) {
  const t = useTranslations('purchasing');
  const factor = Number(item.factor);
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-medium">{purchaseItemLabel(item)}</span>
      <span className="text-ink-3 truncate text-xs">
        {[
          item.sku,
          factor !== 1 ? t('factor', { factor }) : null,
          item.tracksLots ? t('tracking.lots') : null,
          item.tracksSerials ? t('tracking.serials') : null,
          extra,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </span>
  );
}

const ORDER_TONE: Record<PurchaseOrderStatus, Tone> = {
  draft: 'neutral',
  pending_approval: 'warn',
  approved: 'accent',
  partially_received: 'warn',
  received: 'ok',
  closed: 'ok',
  cancelled: 'neutral',
};
export function OrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const t = useTranslations('purchasing.orderStatus');
  return <Badge tone={ORDER_TONE[status]}>{t(status)}</Badge>;
}

export function ReceiptStatusBadge({ status }: { status: PurchaseReceiptStatus }) {
  const t = useTranslations('purchasing.receiptStatus');
  return <Badge tone={status === 'posted' ? 'ok' : 'neutral'}>{t(status)}</Badge>;
}

export function InvoiceStatusBadge({ status }: { status: PurchaseInvoiceStatus }) {
  const t = useTranslations('purchasing.invoiceStatus');
  return <Badge tone={status === 'posted' ? 'ok' : 'neutral'}>{t(status)}</Badge>;
}

export function ReturnStatusBadge({ status }: { status: PurchaseReturnStatus }) {
  const t = useTranslations('purchasing.returnStatus');
  return <Badge tone={status === 'open' ? 'warn' : 'ok'}>{t(status)}</Badge>;
}

const RECON_TONE: Record<Reconciliation, Tone> = {
  matched: 'ok',
  differences: 'warn',
  unmatched: 'neutral',
};
export function ReconciliationBadge({ value }: { value: Reconciliation }) {
  const t = useTranslations('purchasing.reconciliation');
  return <Badge tone={RECON_TONE[value]}>{t(value)}</Badge>;
}

const MATCH_TONE: Record<InvoiceMatch, Tone> = {
  ok: 'ok',
  price_difference: 'warn',
  quantity_difference: 'warn',
  unmatched: 'neutral',
};
export function MatchBadge({ value }: { value: InvoiceMatch }) {
  const t = useTranslations('purchasing.match');
  return <Badge tone={MATCH_TONE[value]}>{t(value)}</Badge>;
}

/** Alícuota de IVA de una línea: vacío = la del producto. */
export function IvaSelect({
  value,
  onChange,
  productRate,
  label,
}: {
  value: IvaRate | null;
  onChange: (v: IvaRate | null) => void;
  productRate?: IvaRate | null;
  label?: string;
}) {
  const t = useTranslations('purchasing');
  const iva = useIvaLabel();
  return (
    <Select
      aria-label={label ?? t('fields.iva')}
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || null) as IvaRate | null)}
    >
      {productRate !== undefined ? (
        <option value="">{t('productIva', { rate: iva(productRate) })}</option>
      ) : (
        <option value="" disabled />
      )}
      {IvaRate.options.map((r) => (
        <option key={r} value={r}>
          {iva(r)}
        </option>
      ))}
    </Select>
  );
}

/** Moneda de la organización (null si todavía no se configuró). */
export function useBaseCurrency() {
  return useSession().me.organization.baseCurrency ?? null;
}

/**
 * Cotización cargada en Finanzas para una moneda en una fecha: la del día o, si no hay, la anterior
 * más reciente (P07, D108). Null para la moneda base o sin datos suficientes.
 */
export function useRateLookup(currency: string | null | undefined, on: string | null | undefined) {
  const base = useBaseCurrency();
  const enabled = !!base && !!currency && /^[A-Z]{3}$/.test(currency) && currency !== base && !!on;
  return useQuery({
    queryKey: ['exchange-rates', 'lookup', currency, on],
    queryFn: () =>
      api<ExchangeRateLookup>(
        `finance/exchange-rates/lookup?${new URLSearchParams({ currency: currency!, on: on! })}`,
      ),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Moneda y, si no es la base, tasa de cambio del documento (P07). La tasa la elige quien carga el
 * documento: la cotización del día de `on` sólo se propone.
 */
export function CurrencyFields({
  currency,
  rate,
  on,
  onCurrency,
  onRate,
  errorOf,
  lockCurrency,
}: {
  currency: string;
  rate: string;
  /** Fecha del documento, para proponer la cotización. */
  on?: string | null;
  onCurrency: (c: string) => void;
  onRate: (r: string) => void;
  errorOf: (path: string) => string | undefined;
  lockCurrency?: boolean;
}) {
  const t = useTranslations('purchasing');
  const locale = useLocale();
  const format = useFormat();
  const base = useBaseCurrency();
  const lookup = useRateLookup(currency, on);
  const suggested = lookup.data?.rate && lookup.data.rateDate ? lookup.data : null;
  const typed = decimalField(rate, 6);
  return (
    <>
      <Field label={t('fields.currency')} required error={errorOf('currency')}>
        <Input
          value={currency}
          maxLength={3}
          disabled={lockCurrency}
          className="w-24 uppercase"
          onChange={(e) => onCurrency(e.target.value.toUpperCase())}
        />
      </Field>
      {base && currency && currency !== base ? (
        <Field
          label={t('fields.exchangeRate')}
          hint={
            <>
              {t('exchangeRateHint', { currency, base })}
              {suggested && (!typed || Number(typed) !== Number(suggested.rate)) ? (
                <span className="block">
                  {t('suggestedRate', {
                    date: format.day(suggested.rateDate!),
                    rate: format.number(Number(suggested.rate)),
                  })}{' '}
                  <button
                    type="button"
                    className="text-accent-ink font-medium underline"
                    onClick={() => onRate(editableDecimal(suggested.rate, locale))}
                  >
                    {t('useSuggestedRate')}
                  </button>
                </span>
              ) : null}
            </>
          }
          error={errorOf('exchangeRate')}
        >
          <Input
            value={rate}
            inputMode="decimal"
            className="w-32"
            onChange={(e) => onRate(e.target.value)}
          />
        </Field>
      ) : null}
    </>
  );
}

/** Línea de un documento con importes en edición, para los totales en vivo. */
export interface DraftAmount {
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  ivaRate: IvaRate | null;
  /** Alícuota del producto, cuando la línea no la fija. */
  productRate?: IvaRate | null;
}

/** Convierte las líneas en edición en importes válidos (las inválidas cuentan como cero). */
export const amountLines = (lines: DraftAmount[]): AmountLine[] =>
  lines.map((l) => ({
    quantity: decimalField(l.quantity) ?? '0',
    unitPrice: decimalField(l.unitPrice, 6) ?? '0',
    discountPercent: decimalField(l.discountPercent) ?? '0',
    ivaRate: (l.ivaRate ?? l.productRate ?? null) as AmountLine['ivaRate'],
  }));

/** Neto, IVA, otros tributos y total de un documento. */
export function TotalsBlock({
  net,
  tax,
  otherTaxes,
  charges,
  total,
  currency,
}: {
  net: string;
  tax?: string | null;
  otherTaxes?: string | null;
  charges?: string | null;
  total: string;
  currency: string;
}) {
  const t = useTranslations('purchasing');
  const format = useFormat();
  const money = (v: string) => (/^[A-Z]{3}$/.test(currency) ? format.money(v, currency) : v);
  const row = (label: string, v: string, strong = false) => (
    <div className={strong ? 'flex justify-between font-semibold' : 'flex justify-between'}>
      <dt className={strong ? '' : 'text-ink-2'}>{label}</dt>
      <dd className="tabular-nums">{money(v)}</dd>
    </div>
  );
  return (
    <dl className="ml-auto flex w-full max-w-72 flex-col gap-1 text-sm">
      {row(t('totals.net'), net)}
      {charges && Number(charges) ? row(t('totals.charges'), charges) : null}
      {tax !== undefined && tax !== null ? row(t('totals.tax'), tax) : null}
      {otherTaxes && Number(otherTaxes) ? row(t('totals.otherTaxes'), otherTaxes) : null}
      {row(t('totals.total'), total, true)}
    </dl>
  );
}

/** Totales en vivo de las líneas en edición (misma cuenta que la API, `@commerce/shared`). */
export function LiveTotals({
  lines,
  currency,
  otherTaxes,
}: {
  lines: DraftAmount[];
  currency: string;
  otherTaxes?: string;
}) {
  const valid = /^[A-Z]{3}$/.test(currency) ? currency : 'ARS';
  const totals = documentTotals(
    amountLines(lines),
    valid,
    otherTaxes ? (decimalField(otherTaxes) ?? '0') : null,
  );
  return (
    <TotalsBlock
      net={totals.net}
      tax={totals.tax}
      otherTaxes={totals.otherTaxes}
      total={totals.total}
      currency={currency}
    />
  );
}

/** Invalida todo lo de compras, finanzas y stock tras un cambio. */
export function usePurchasingRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['purchasing'] });
    void queryClient.invalidateQueries({ queryKey: ['finance'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  };
}

/** "AAAA-MM-DD" de hoy en la zona local. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Cantidades: "3 cajas" no aplica; muestra el número con la unidad de la presentación. */
export function useQtyText() {
  const format = useFormat();
  return (v: string) => format.number(Number(v));
}

/** Texto decimal o el original (la validación del esquema marca el campo). */
export const dec = (raw: string, max = 4) => decimalField(raw, max) ?? raw;
export const decOrNull = (raw: string, max = 4) => {
  const v = decimalField(raw, max);
  return v === undefined ? raw : v;
};
