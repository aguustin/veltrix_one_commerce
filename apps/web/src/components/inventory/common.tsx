'use client';

import type {
  InventoryWarehouse,
  Sellable,
  StockDetail,
  StockItem,
  StockOperationKind,
  StockOperationStatus,
  StockStatus,
} from '@commerce/contracts';
import { Badge, Combobox, IconButton, Input, Select, Textarea, type Tone } from '@commerce/ui';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';
import { SellablePicker, sellableLabel } from '../catalog/common';

export const useWarehouses = () =>
  useQuery({
    queryKey: ['inventory', 'warehouses'],
    queryFn: () => api<{ items: InventoryWarehouse[] }>('inventory/warehouses'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

/** Depósito elegido: el primero por defecto (o "todos", si se permite). */
export function WarehouseSelect({
  value,
  onChange,
  allowAll,
  onlyActive,
  exclude,
  label,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  allowAll?: boolean;
  onlyActive?: boolean;
  exclude?: string | null;
  label?: string;
}) {
  const t = useTranslations('inventory');
  const warehouses = useWarehouses();
  const items = (warehouses.data ?? []).filter(
    (w) => (!onlyActive || w.isActive) && w.id !== exclude,
  );
  return (
    <Select
      aria-label={label ?? t('fields.warehouse')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      {allowAll ? <option value="">{t('allWarehouses')}</option> : <option value="" disabled />}
      {items.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name} · {w.branch.name}
        </option>
      ))}
    </Select>
  );
}

export const itemLabel = (i: StockItem) =>
  [i.productName, i.variantLabel].filter(Boolean).join(' · ');

export function ItemCell({ item }: { item: StockItem }) {
  const t = useTranslations('inventory');
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-medium">{itemLabel(item)}</span>
      <span className="text-ink-3 truncate text-xs">
        {[
          item.sku,
          item.tracksLots ? t('tracking.lots') : null,
          item.tracksSerials ? t('tracking.serials') : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </span>
  );
}

/** Cantidad en la unidad base del artículo ("12 u", "3,5 kg"). */
export function useQty() {
  const format = useFormat();
  const tu = useTranslations('inventory.unitShort');
  return (value: string | number, unit?: string) =>
    `${format.number(Number(value))}${unit && tu.has(unit as never) ? ` ${tu(unit as never)}` : ''}`;
}

const OP_STATUS_TONE: Record<StockOperationStatus, Tone> = {
  pending_approval: 'warn',
  posted: 'ok',
  rejected: 'danger',
  reversed: 'neutral',
};

export function OperationStatusBadge({ status }: { status: StockOperationStatus }) {
  const t = useTranslations('inventory.operationStatus');
  return <Badge tone={OP_STATUS_TONE[status]}>{t(status)}</Badge>;
}

export function StockStatusBadge({ status }: { status: StockStatus }) {
  const t = useTranslations('inventory.stockStatus');
  const tone: Tone = status === 'sellable' ? 'ok' : status === 'damaged' ? 'danger' : 'warn';
  return <Badge tone={tone}>{t(status)}</Badge>;
}

export function useKindLabel() {
  const t = useTranslations('inventory.kinds');
  return (kind: StockOperationKind) => t(kind);
}

/** Ficha de stock de un artículo (seguimiento, lotes, presentaciones). */
export const useStockDetail = (variantId: string | null) =>
  useQuery({
    queryKey: ['inventory', 'stock', variantId],
    queryFn: () => api<StockDetail>(`inventory/stock/${variantId}`),
    enabled: !!variantId,
    staleTime: 10_000,
  });

export const signed = (v: string) => (v.startsWith('-') ? v : `+${v}`);

/** Línea en edición de una operación o transferencia. */
export interface LineDraft {
  key: string;
  presentationId: string;
  variantId: string;
  label: string;
  quantity: string;
  /** Ajustes: suma o resta. */
  sign: '+' | '-';
  lotId: string | null;
  lotCode: string;
  expiresOn: string;
  status: StockStatus;
  toStatus: StockStatus;
  locationId: string | null;
  toLocationId: string | null;
  serials: string;
}

export const newLine = (s: Sellable): LineDraft => ({
  key: `${s.presentationId}:${Math.random().toString(36).slice(2)}`,
  presentationId: s.presentationId,
  variantId: s.variantId,
  label: sellableLabel(s),
  quantity: '1',
  sign: '+',
  lotId: null,
  lotCode: '',
  expiresOn: '',
  status: 'sellable',
  toStatus: 'quarantine',
  locationId: null,
  toLocationId: null,
  serials: '',
});

export const serialList = (raw: string) =>
  raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

export type LineMode = 'in' | 'out' | 'adjust' | 'reclassify' | 'transfer';

/**
 * Editor de líneas: artículo, cantidad y, según el artículo y la operación, lote, vencimiento,
 * estado, ubicación y series.
 */
export function LineEditor({
  lines,
  onChange,
  mode,
  warehouseId,
  errorOf,
}: {
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  mode: LineMode;
  warehouseId: string | null;
  errorOf: (path: string) => string | undefined;
}) {
  const t = useTranslations('inventory');
  const update = (i: number, patch: Partial<LineDraft>) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-col gap-3">
      {errorOf('lines') ? <p className="text-danger text-xs">{errorOf('lines')}</p> : null}
      {lines.map((l, i) => (
        <LineRow
          key={l.key}
          line={l}
          index={i}
          mode={mode}
          warehouseId={warehouseId}
          errorOf={errorOf}
          onChange={(patch) => update(i, patch)}
          onRemove={() => onChange(lines.filter((_, j) => j !== i))}
        />
      ))}
      <SellablePicker
        value={null}
        placeholder={t('addItem')}
        onChange={(s) => s && onChange([...lines, newLine(s)])}
      />
    </div>
  );
}

function LineRow({
  line: l,
  index: i,
  mode,
  warehouseId,
  errorOf,
  onChange,
  onRemove,
}: {
  line: LineDraft;
  index: number;
  mode: LineMode;
  warehouseId: string | null;
  errorOf: (path: string) => string | undefined;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('inventory');
  const tc = useTranslations();
  const detail = useStockDetail(l.variantId);
  const warehouses = useWarehouses();
  const item = detail.data?.item;
  const locations = warehouses.data?.find((w) => w.id === warehouseId)?.locations ?? [];
  const inbound = mode === 'in' || (mode === 'adjust' && l.sign === '+');
  const lots = useQuery({
    queryKey: ['inventory', 'lots', l.variantId, warehouseId],
    queryFn: () =>
      api<{ items: { id: string; code: string; expiresOn: string | null; quantity: string }[] }>(
        `inventory/lots?variantId=${l.variantId}${warehouseId ? `&warehouseId=${warehouseId}` : ''}`,
      ),
    enabled: !!item?.tracksLots && !inbound,
    select: (d) => d.items,
  });
  const err = (f: string) => errorOf(`lines.${i}.${f}`);
  const format = useFormat();
  return (
    <div className="border-line rounded-md border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{l.label}</p>
          {item ? (
            <p className="text-ink-3 text-xs">
              {[
                item.tracksLots ? t('tracking.lots') : null,
                item.tracksExpiry ? t('tracking.expiry') : null,
                item.tracksSerials ? t('tracking.serials') : null,
              ]
                .filter(Boolean)
                .join(' · ') || t('tracking.none')}
            </p>
          ) : null}
        </div>
        <IconButton icon={X} size="sm" label={tc('ui.remove')} onClick={onRemove} />
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-ink-2">{t('fields.quantity')}</span>
          <span className="flex gap-1">
            {mode === 'adjust' ? (
              <Select
                aria-label={t('fields.direction')}
                className="w-16"
                value={l.sign}
                onChange={(e) => onChange({ sign: e.target.value as '+' | '-', lotCode: '' })}
              >
                <option value="+">+</option>
                <option value="-">−</option>
              </Select>
            ) : null}
            <Input
              value={l.quantity}
              inputMode="decimal"
              aria-invalid={!!err('quantity')}
              onChange={(e) => onChange({ quantity: e.target.value })}
            />
          </span>
          {err('quantity') ? <span className="text-danger">{err('quantity')}</span> : null}
        </label>
        {mode === 'reclassify' ? (
          <>
            <StatusSelect
              label={t('fields.fromStatus')}
              value={l.status}
              onChange={(status) => onChange({ status })}
            />
            <StatusSelect
              label={t('fields.toStatus')}
              value={l.toStatus}
              onChange={(toStatus) => onChange({ toStatus })}
              error={err('toStatus')}
            />
          </>
        ) : mode !== 'transfer' ? (
          <StatusSelect
            label={t('fields.status')}
            value={l.status}
            onChange={(status) => onChange({ status })}
          />
        ) : null}
        {locations.length && mode !== 'transfer' ? (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-2">{t('fields.location')}</span>
            <Select
              value={l.locationId ?? ''}
              onChange={(e) => onChange({ locationId: e.target.value || null })}
            >
              <option value="">{inbound ? t('noLocation') : t('anyLocation')}</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.code}
                  {loc.name ? ` · ${loc.name}` : ''}
                </option>
              ))}
            </Select>
            {err('locationId') ? <span className="text-danger">{err('locationId')}</span> : null}
          </label>
        ) : null}
        {mode === 'reclassify' && locations.length ? (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-2">{t('fields.toLocation')}</span>
            <Select
              value={l.toLocationId ?? ''}
              onChange={(e) => onChange({ toLocationId: e.target.value || null })}
            >
              <option value="">{t('sameLocation')}</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.code}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {item?.tracksLots && inbound ? (
          <>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-ink-2">{t('fields.lot')}</span>
              <Input
                value={l.lotCode}
                maxLength={60}
                aria-invalid={!!err('lot')}
                onChange={(e) => onChange({ lotCode: e.target.value })}
              />
              {err('lot') ? <span className="text-danger">{err('lot')}</span> : null}
            </label>
            {item.tracksExpiry ? (
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-ink-2">{t('fields.expiresOn')}</span>
                <Input
                  type="date"
                  value={l.expiresOn}
                  aria-invalid={!!err('lot.expiresOn')}
                  onChange={(e) => onChange({ expiresOn: e.target.value })}
                />
                {err('lot.expiresOn') ? (
                  <span className="text-danger">{err('lot.expiresOn')}</span>
                ) : null}
              </label>
            ) : null}
          </>
        ) : null}
        {item?.tracksLots && !inbound ? (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-2">{t('fields.lot')}</span>
            <Combobox
              options={(lots.data ?? []).map((lot) => ({
                value: lot.id,
                label: lot.code,
                hint: [
                  lot.expiresOn ? format.day(lot.expiresOn) : null,
                  t('lotAvailable', { quantity: format.number(Number(lot.quantity)) }),
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
              value={l.lotId}
              onChange={(lotId) => onChange({ lotId })}
              clearable
              loading={lots.isPending}
              placeholder={t('fefo')}
            />
          </label>
        ) : null}
      </div>
      {item?.tracksSerials ? (
        <label className="mt-2 flex flex-col gap-1 text-xs">
          <span className="text-ink-2">{t('fields.serials')}</span>
          <Textarea
            rows={2}
            value={l.serials}
            placeholder={t('serialsPlaceholder')}
            aria-invalid={!!err('serials')}
            onChange={(e) => onChange({ serials: e.target.value })}
          />
          <span className="text-ink-3">
            {t('serialsCount', { count: serialList(l.serials).length })}
          </span>
          {err('serials') ? <span className="text-danger">{err('serials')}</span> : null}
        </label>
      ) : null}
    </div>
  );
}

function StatusSelect({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: StockStatus;
  onChange: (s: StockStatus) => void;
  error?: string;
}) {
  const t = useTranslations('inventory.stockStatus');
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-ink-2">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value as StockStatus)}>
        {(['sellable', 'quarantine', 'damaged'] as const).map((s) => (
          <option key={s} value={s}>
            {t(s)}
          </option>
        ))}
      </Select>
      {error ? <span className="text-danger">{error}</span> : null}
    </label>
  );
}
