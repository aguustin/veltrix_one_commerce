import Decimal from 'decimal.js';
import { currencyDecimals } from './pricing';
import { IVA_PERCENT, type PurchaseIvaRate } from './purchasing';

/**
 * Dominio puro de ventas (02 §5). Lo usan la API, que guarda los importes, y el POS, que los
 * muestra mientras se arma la venta: todos calculan y redondean igual.
 *
 * Una línea parte del precio resuelto (con o sin IVA según su lista). Sobre el bruto se restan la
 * promoción y después el descuento manual de la línea y el global de la venta, encadenados. Si el
 * precio incluye IVA, el total es el importe con descuentos y el IVA se desglosa; si no, se suma.
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const HUNDRED = new D(100);

export interface SaleLineInput {
  quantity: string;
  unitPrice: string;
  taxIncluded: boolean;
  ivaRate: PurchaseIvaRate | null;
  /** Descuento de promociones de la línea, en importe (lo calcula `applyPromotions`). */
  promotionDiscount?: string | null;
  discountPercent?: string | null;
  globalDiscountPercent?: string | null;
}

export interface SaleLineAmounts {
  gross: string;
  promotionDiscount: string;
  /** Descuento manual (línea y global) en importe. */
  discountAmount: string;
  net: string;
  tax: string;
  total: string;
}

const fixed = (v: Dec, decimals: number) => v.toDecimalPlaces(decimals).toFixed(decimals);
const rateOf = (r: PurchaseIvaRate | null) => new D(IVA_PERCENT[r ?? 'iva_0']);

/** Porcentaje equivalente de dos descuentos encadenados. */
export function chainedPercent(a: string | null | undefined, b: string | null | undefined): string {
  const keep = HUNDRED.minus(a ?? 0)
    .times(HUNDRED.minus(b ?? 0))
    .div(HUNDRED);
  return HUNDRED.minus(keep).toDecimalPlaces(4).toFixed();
}

export function saleLineAmounts(line: SaleLineInput, currency: string): SaleLineAmounts {
  const decimals = currencyDecimals(currency);
  const gross = new D(line.quantity).times(line.unitPrice).toDecimalPlaces(decimals);
  const promo = Decimal.min(new D(line.promotionDiscount ?? 0), gross).toDecimalPlaces(decimals);
  const afterPromo = gross.minus(promo);
  const percent = new D(chainedPercent(line.discountPercent, line.globalDiscountPercent));
  const discount = afterPromo.times(percent).div(HUNDRED).toDecimalPlaces(decimals);
  const amount = afterPromo.minus(discount);
  const rate = rateOf(line.ivaRate);
  let net: Dec;
  let tax: Dec;
  if (line.taxIncluded) {
    net = amount.times(HUNDRED).div(HUNDRED.plus(rate)).toDecimalPlaces(decimals);
    tax = amount.minus(net);
  } else {
    net = amount;
    tax = net.times(rate).div(HUNDRED).toDecimalPlaces(decimals);
  }
  return {
    gross: fixed(gross, decimals),
    promotionDiscount: fixed(promo, decimals),
    discountAmount: fixed(discount, decimals),
    net: fixed(net, decimals),
    tax: fixed(tax, decimals),
    total: fixed(net.plus(tax), decimals),
  };
}

export interface SaleTotals {
  gross: string;
  discount: string;
  net: string;
  tax: string;
  total: string;
}

/** Totales de la venta: suma de las líneas ya redondeadas. `discount` = promociones + manuales. */
export function saleTotals(lines: SaleLineAmounts[], currency: string): SaleTotals {
  const decimals = currencyDecimals(currency);
  const sum = (k: keyof SaleLineAmounts) => lines.reduce((a, l) => a.plus(l[k]), new D(0));
  return {
    gross: fixed(sum('gross'), decimals),
    discount: fixed(sum('promotionDiscount').plus(sum('discountAmount')), decimals),
    net: fixed(sum('net'), decimals),
    tax: fixed(sum('tax'), decimals),
    total: fixed(sum('total'), decimals),
  };
}

/**
 * Proporción de una línea que se devuelve: importe con IVA de `quantity` sobre la cantidad
 * vendida, redondeado a la moneda (la última devolución toma el resto exacto).
 */
export function proportionalAmount(
  total: string,
  sold: string,
  quantity: string,
  alreadyReturnedAmount: string,
  alreadyReturnedQuantity: string,
  currency: string,
): string {
  const decimals = currencyDecimals(currency);
  const remainingQty = new D(sold).minus(alreadyReturnedQuantity);
  if (new D(quantity).gte(remainingQty)) {
    return fixed(new D(total).minus(alreadyReturnedAmount), decimals);
  }
  return fixed(new D(total).times(quantity).div(sold), decimals);
}

export type SalePaymentStatus = 'unpaid' | 'partial' | 'paid';

/**
 * Estado de cobro (02 §5: independiente del comercial). Lo enviado a cuenta corriente cuenta como
 * cubierto para la venta; su cobro lo sigue la cuenta corriente. Lo informado sin verificar no.
 */
export function salePaymentStatus(
  total: string,
  paid: string,
  credit: string,
  returned = '0',
): SalePaymentStatus {
  const due = new D(total).minus(returned);
  const covered = new D(paid).plus(credit);
  if (due.lte(0) || covered.gte(due)) return 'paid';
  return covered.gt(0) ? 'partial' : 'unpaid';
}

/** Vuelto de un pago en efectivo. */
export function cashChange(amount: string, tendered: string | null, currency: string): string {
  const decimals = currencyDecimals(currency);
  if (tendered === null) return (0).toFixed(decimals);
  return fixed(Decimal.max(new D(tendered).minus(amount), 0), decimals);
}

// ── Facturación (ARCA, P02) ───────────────────────────────────

export type FiscalTaxCondition =
  'registered' | 'monotax' | 'exempt' | 'final_consumer' | 'not_responsible' | 'uncategorized';

/**
 * Letra del comprobante (RG 1415): un responsable inscripto emite A a otro inscripto y B al resto
 * (consumidor final, monotributo, exento). Un monotributista o un exento emite siempre C.
 */
export function fiscalLetter(
  emitter: FiscalTaxCondition,
  receiver: FiscalTaxCondition | null,
): 'A' | 'B' | 'C' {
  if (emitter !== 'registered') return 'C';
  return receiver === 'registered' ? 'A' : 'B';
}

/** Código de comprobante de ARCA: factura A 1, B 6, C 11; nota de crédito A 3, B 8, C 13. */
export function fiscalTypeCode(letter: 'A' | 'B' | 'C', kind: 'invoice' | 'credit_note'): number {
  const codes = { A: [1, 3], B: [6, 8], C: [11, 13] } as const;
  return codes[letter][kind === 'invoice' ? 0 : 1];
}

/** Id de alícuota de IVA de ARCA (tabla de alícuotas de WSFEv1). */
export const ARCA_IVA_ID: Partial<Record<PurchaseIvaRate, number>> = {
  iva_0: 3,
  iva_10_5: 4,
  iva_21: 5,
  iva_27: 6,
  iva_5: 8,
  iva_2_5: 9,
};

/** Condición frente al IVA del receptor (campo CondicionIVAReceptorId, RG 5616). */
export const ARCA_RECEIVER_CONDITION: Record<FiscalTaxCondition, number> = {
  registered: 1,
  exempt: 4,
  final_consumer: 5,
  monotax: 6,
  uncategorized: 7,
  not_responsible: 15,
};

export interface FiscalBreakdown {
  /** Neto gravado (alícuotas con IVA, incluida la de 0 %). */
  netTaxed: string;
  /** No gravado. */
  netUntaxed: string;
  exempt: string;
  taxTotal: string;
  total: string;
  taxes: { ivaRate: PurchaseIvaRate; arcaId: number; base: string; amount: string }[];
}

/**
 * Desglose fiscal de líneas ya calculadas (neto e IVA por línea). En un comprobante C no se
 * discrimina IVA: todo va como neto gravado sin alícuotas.
 */
export function fiscalBreakdown(
  lines: { ivaRate: PurchaseIvaRate | null; net: string; tax: string }[],
  letter: 'A' | 'B' | 'C',
): FiscalBreakdown {
  let taxed = new D(0);
  let untaxed = new D(0);
  let exempt = new D(0);
  let taxTotal = new D(0);
  const byRate = new Map<PurchaseIvaRate, { base: Dec; amount: Dec }>();
  for (const l of lines) {
    const rate = l.ivaRate ?? 'iva_0';
    if (letter === 'C') {
      taxed = taxed.plus(l.net).plus(l.tax);
      continue;
    }
    if (rate === 'exempt') exempt = exempt.plus(l.net);
    else if (rate === 'not_taxed') untaxed = untaxed.plus(l.net);
    else {
      taxed = taxed.plus(l.net);
      taxTotal = taxTotal.plus(l.tax);
      const acc = byRate.get(rate) ?? { base: new D(0), amount: new D(0) };
      byRate.set(rate, { base: acc.base.plus(l.net), amount: acc.amount.plus(l.tax) });
    }
  }
  const f = (v: Dec) => v.toDecimalPlaces(2).toFixed(2);
  return {
    netTaxed: f(taxed),
    netUntaxed: f(untaxed),
    exempt: f(exempt),
    taxTotal: f(taxTotal),
    total: f(taxed.plus(untaxed).plus(exempt).plus(taxTotal)),
    taxes: [...byRate.entries()].map(([ivaRate, v]) => ({
      ivaRate,
      arcaId: ARCA_IVA_ID[ivaRate] ?? 3,
      base: f(v.base),
      amount: f(v.amount),
    })),
  };
}
