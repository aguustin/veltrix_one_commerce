'use client';

import type { DeliveryMode, Quote, QuoteSale, SaleDto, SaleReturnPage } from '@commerce/contracts';
import { Banner, Button, Dialog, Field, Input, Segmented, Select, Switch } from '@commerce/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  newPayment,
  num,
  paymentInputs,
  paymentsSum,
  PaymentsEditor,
  type PaymentDraft,
} from './common';

const INVOICE_PREF = 'commerce.pos.invoice';

/**
 * Cobro y confirmación de una venta (POS o pedido). Pago mixto, a cuenta corriente, crédito de un
 * cambio, modo de entrega y comprobante electrónico. Si los precios cambiaron, la API responde
 * `price_changed` y se vuelve a cotizar antes de cobrar.
 */
export function CheckoutDialog({
  pricing,
  quote,
  sale,
  registerId,
  defaultMode = 'immediate',
  initialDelivery,
  onClose,
  onDone,
  onPriceChanged,
}: {
  pricing: QuoteSale;
  quote: Quote;
  /** Borrador que se confirma (pedido o carrito suspendido). */
  sale?: { id: string; version: number } | null;
  /** Caja con turno abierto (requerida para efectivo). */
  registerId: string | null;
  defaultMode?: DeliveryMode;
  initialDelivery?: { address: string | null; on: string | null };
  onClose: () => void;
  onDone: (sale: SaleDto, change: number) => void;
  onPriceChanged: () => void;
}) {
  const t = useTranslations('sales.checkout');
  const tc = useTranslations();
  const tp = useTranslations('payments');
  const format = useFormat();
  const { errorOf, fromApi } = useFormErrors();
  const currency = quote.currency;
  const total = Number(quote.totals.total);
  const customer = quote.customer;
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [payments, setPayments] = useState<PaymentDraft[]>(() =>
    registerId
      ? [newPayment('cash', total.toFixed(2))]
      : [newPayment('debit_card', total.toFixed(2))],
  );
  const [toAccount, setToAccount] = useState('');
  const [mode, setMode] = useState<DeliveryMode>(defaultMode);
  const [address, setAddress] = useState(initialDelivery?.address ?? '');
  const [deliveryOn, setDeliveryOn] = useState(initialDelivery?.on ?? '');
  const [invoice, setInvoice] = useState(false);
  const [exchangeId, setExchangeId] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setInvoice(window.localStorage.getItem(INVOICE_PREF) === '1');
  }, []);
  const exchanges = useQuery({
    queryKey: ['sales', 'returns', 'open-exchange', customer?.id],
    queryFn: () =>
      api<SaleReturnPage>(`sales/returns?openExchange=true&customerId=${customer!.id}&limit=20`),
    enabled: !!customer,
    select: (d) => d.items,
  });
  const exchange = exchanges.data?.find((r) => r.id === exchangeId) ?? null;
  const paid = paymentsSum(payments);
  const account = num(toAccount);
  const credit = exchange ? Number(exchange.amount) : 0;
  const covered = paid + account + credit;
  const remaining = Math.round((total - covered) * 100) / 100;
  const cashTendered = payments
    .filter((p) => p.method === 'cash')
    .reduce((a, p) => a + Math.max(num(p.tendered) - num(p.amount), 0), 0);
  const blocked = customer?.credit.blocked ?? null;
  const checkout = useMutation({
    mutationFn: () =>
      api<SaleDto>('sales/checkout', {
        method: 'POST',
        body: {
          ...pricing,
          deliveryMode: mode,
          deliveryAddress: mode === 'delivery' ? address.trim() || null : null,
          deliveryOn: mode === 'immediate' ? null : deliveryOn || null,
          saleId: sale?.id ?? null,
          version: sale?.version ?? null,
          payments: paymentInputs(payments),
          toAccount: account > 0 ? (decimalField(toAccount, 2) ?? toAccount) : '0',
          registerId,
          expectedTotal: quote.totals.total,
          invoice,
          exchangeReturnId: exchange?.id ?? null,
          note: note.trim() || null,
          idempotencyKey: key,
        },
      }),
    onSuccess: (s) => {
      window.localStorage.setItem(INVOICE_PREF, invoice ? '1' : '0');
      onDone(s, cashTendered);
    },
    onError: (e) => {
      setKey(crypto.randomUUID());
      if (
        e instanceof ApiError &&
        e.code === 'conflict' &&
        e.problem?.fieldErrors?.some((f) => f.code === 'price_changed')
      ) {
        onPriceChanged();
      }
      fromApi(e);
    },
  });
  const money = (v: number | string) => format.money(v, currency);
  return (
    <Dialog
      open
      size="lg"
      dirty
      onOpenChange={(o) => !o && onClose()}
      title={t('title', { total: money(total) })}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={mode === 'immediate' && remaining > 0}
            loading={checkout.isPending}
            onClick={() => checkout.mutate()}
          >
            {remaining > 0 ? t('confirmPending', { amount: money(remaining) }) : t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented
          label={t('deliveryMode')}
          value={mode}
          onChange={setMode}
          options={(['immediate', 'pickup', 'delivery'] as const).map((m) => ({
            value: m,
            label: t(`modes.${m}`),
          }))}
        />
        {mode !== 'immediate' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {mode === 'delivery' ? (
              <Field label={t('address')} error={errorOf('deliveryAddress')}>
                <Input
                  value={address}
                  maxLength={300}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </Field>
            ) : null}
            <Field label={t('deliveryOn')} error={errorOf('deliveryOn')}>
              <Input
                type="date"
                value={deliveryOn}
                onChange={(e) => setDeliveryOn(e.target.value)}
              />
            </Field>
            <p className="text-ink-3 text-xs sm:col-span-2">{t('pendingHint')}</p>
          </div>
        ) : null}
        {!registerId ? <Banner tone="warn">{t('noShift')}</Banner> : null}
        <PaymentsEditor
          value={payments}
          onChange={setPayments}
          currency={currency}
          remaining={remaining}
          errorOf={errorOf}
          methods={
            registerId
              ? undefined
              : (['debit_card', 'credit_card', 'transfer', 'qr', 'wallet', 'other'] as const)
          }
        />
        {customer ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('toAccount')}
              hint={
                customer.credit.enabled
                  ? customer.credit.available !== null
                    ? t('creditAvailable', { amount: money(customer.credit.available) })
                    : t('creditNoLimit')
                  : t('creditDisabled')
              }
              error={errorOf('toAccount')}
            >
              <Input
                value={toAccount}
                inputMode="decimal"
                onChange={(e) => setToAccount(e.target.value)}
              />
            </Field>
            {exchanges.data?.length ? (
              <Field
                label={t('exchange')}
                hint={t('exchangeHint')}
                error={errorOf('exchangeReturnId')}
              >
                <Select value={exchangeId} onChange={(e) => setExchangeId(e.target.value)}>
                  <option value="">{t('noExchange')}</option>
                  {exchanges.data.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.number} · {format.money(r.amount, r.currency)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {account > 0 && blocked ? (
              <div className="sm:col-span-2">
                <Banner tone="warn">{t(`blocked.${blocked}`)}</Banner>
              </div>
            ) : null}
          </div>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={invoice} onCheckedChange={setInvoice} />
          {t('invoice')}
        </label>
        <Field label={t('note')}>
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <dl className="bg-sunken grid grid-cols-2 gap-1 rounded-md p-3 text-sm">
          <dt className="text-ink-2">{t('total')}</dt>
          <dd className="text-right font-semibold tabular-nums">{money(total)}</dd>
          <dt className="text-ink-2">{t('paid')}</dt>
          <dd className="text-right tabular-nums">{money(paid)}</dd>
          {account ? (
            <>
              <dt className="text-ink-2">{t('toAccount')}</dt>
              <dd className="text-right tabular-nums">{money(account)}</dd>
            </>
          ) : null}
          {credit ? (
            <>
              <dt className="text-ink-2">{t('exchange')}</dt>
              <dd className="text-right tabular-nums">{money(credit)}</dd>
            </>
          ) : null}
          {remaining > 0 ? (
            <>
              <dt className="text-warn">{t('remaining')}</dt>
              <dd className="text-warn text-right tabular-nums">{money(remaining)}</dd>
            </>
          ) : remaining < 0 ? (
            <>
              <dt className="text-danger">{t('overpaid')}</dt>
              <dd className="text-danger text-right tabular-nums">{money(-remaining)}</dd>
            </>
          ) : null}
          {cashTendered > 0 ? (
            <>
              <dt className="font-semibold">{tp('changeLabel')}</dt>
              <dd className="text-right font-semibold tabular-nums">{money(cashTendered)}</dd>
            </>
          ) : null}
        </dl>
      </div>
    </Dialog>
  );
}
