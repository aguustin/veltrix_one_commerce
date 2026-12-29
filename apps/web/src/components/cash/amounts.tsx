'use client';

import { Button, Field, Input } from '@commerce/ui';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { decimalField } from '@/lib/decimal';
export interface AmountRow {
  currency: string;
  amount: string;
}

export function CurrencyAmounts({
  rows,
  onChange,
  errorOf,
  path,
  label,
  fixed,
}: {
  rows: AmountRow[];
  onChange: (rows: AmountRow[]) => void;
  errorOf: (path: string) => string | undefined;
  path: string;
  label: (currency: string) => string;
  /** Monedas obligatorias (no se pueden quitar ni cambiar). */
  fixed?: string[];
}) {
  const t = useTranslations('cash');
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r, i) => (
        <div key={i} className="flex items-end gap-2">
          <Field label={t('fields.currency')}>
            <Input
              value={r.currency}
              maxLength={3}
              className="w-20 uppercase"
              disabled={fixed?.includes(r.currency) && i < (fixed?.length ?? 0)}
              onChange={(e) =>
                onChange(
                  rows.map((x, j) =>
                    j === i ? { ...x, currency: e.target.value.toUpperCase() } : x,
                  ),
                )
              }
            />
          </Field>
          <Field label={label(r.currency)} error={errorOf(`${path}.${i}.amount`)}>
            <Input
              value={r.amount}
              inputMode="decimal"
              className="w-40"
              autoFocus={i === 0}
              onChange={(e) =>
                onChange(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))
              }
            />
          </Field>
        </div>
      ))}
      {errorOf(path) ? <p className="text-danger text-xs">{errorOf(path)}</p> : null}
      {!fixed ? (
        <div>
          <Button
            variant="tertiary"
            icon={Plus}
            onClick={() => onChange([...rows, { currency: '', amount: '0' }])}
          >
            {t('addCurrency')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export const amounts = (rows: AmountRow[]) =>
  rows
    .filter((r) => r.currency.trim())
    .map((r) => ({
      currency: r.currency.trim(),
      amount: decimalField(r.amount, 2) ?? (r.amount || '0'),
    }));
