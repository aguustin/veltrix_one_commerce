import Decimal from 'decimal.js';
import { currencyDecimals } from './pricing';

/**
 * Dominio puro de compras (02 §4). Lo usan la API, que guarda los importes, y la interfaz, que los
 * muestra mientras se cargan: todos calculan y redondean igual.
 *
 * - Importes como texto decimal, redondeados (mitad hacia arriba) a los decimales de la moneda.
 * - Los precios de compra se cargan sin IVA: el IVA se calcula por línea según su alícuota.
 * - El costo de adquisición de una línea es su importe neto más los gastos que se le asignan; por
 *   unidad base se guarda con 6 decimales. El IVA no forma parte del costo (crédito fiscal).
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;

/** Decimales del costo unitario y de las tasas de cambio. */
export const COST_SCALE = 6;

export type PurchaseIvaRate =
  | 'iva_0'
  | 'iva_2_5'
  | 'iva_5'
  | 'iva_10_5'
  | 'iva_21'
  | 'iva_27'
  | 'exempt'
  | 'not_taxed';

export const IVA_PERCENT: Record<PurchaseIvaRate, string> = {
  iva_0: '0',
  iva_2_5: '2.5',
  iva_5: '5',
  iva_10_5: '10.5',
  iva_21: '21',
  iva_27: '27',
  exempt: '0',
  not_taxed: '0',
};

export interface AmountLine {
  quantity: string;
  unitPrice: string;
  discountPercent?: string | null;
  ivaRate?: PurchaseIvaRate | null;
}

export interface LineAmounts {
  net: string;
  tax: string;
  total: string;
}

const round = (v: Dec, decimals: number) => v.toDecimalPlaces(decimals);
const fixed = (v: Dec, decimals: number) => round(v, decimals).toFixed(decimals);

/** Neto (cantidad × precio − descuento) e IVA de una línea, redondeados a la moneda. */
export function lineAmounts(line: AmountLine, currency: string): LineAmounts {
  const decimals = currencyDecimals(currency);
  const discount = new D(line.discountPercent ?? 0);
  const net = round(
    new D(line.quantity)
      .times(line.unitPrice)
      .times(new D(100).minus(discount))
      .div(100),
    decimals,
  );
  const tax = round(net.times(IVA_PERCENT[line.ivaRate ?? 'iva_0']).div(100), decimals);
  return {
    net: net.toFixed(decimals),
    tax: tax.toFixed(decimals),
    total: net.plus(tax).toFixed(decimals),
  };
}

export interface DocumentTotals {
  net: string;
  tax: string;
  otherTaxes: string;
  total: string;
  /** IVA por alícuota, sólo las que tienen importe neto. */
  byRate: { ivaRate: PurchaseIvaRate; net: string; tax: string }[];
}

/** Totales de un documento: suma de las líneas (ya redondeadas) más otros tributos. */
export function documentTotals(
  lines: AmountLine[],
  currency: string,
  otherTaxes: string | null = null,
): DocumentTotals {
  const decimals = currencyDecimals(currency);
  let net = new D(0);
  let tax = new D(0);
  const byRate = new Map<PurchaseIvaRate, { net: Dec; tax: Dec }>();
  for (const line of lines) {
    const a = lineAmounts(line, currency);
    net = net.plus(a.net);
    tax = tax.plus(a.tax);
    const rate = line.ivaRate ?? 'iva_0';
    const acc = byRate.get(rate) ?? { net: new D(0), tax: new D(0) };
    byRate.set(rate, { net: acc.net.plus(a.net), tax: acc.tax.plus(a.tax) });
  }
  const other = round(new D(otherTaxes ?? 0), decimals);
  return {
    net: fixed(net, decimals),
    tax: fixed(tax, decimals),
    otherTaxes: fixed(other, decimals),
    total: fixed(net.plus(tax).plus(other), decimals),
    byRate: [...byRate.entries()]
      .filter(([, v]) => !v.net.isZero())
      .map(([ivaRate, v]) => ({
        ivaRate,
        net: fixed(v.net, decimals),
        tax: fixed(v.tax, decimals),
      })),
  };
}

/**
 * Reparte un gasto (flete, seguro) entre las líneas en proporción a su importe neto. La diferencia
 * de redondeo va a la línea de mayor importe, así que la suma es siempre exacta. Si todas las
 * líneas valen cero, se reparte en partes iguales.
 */
export function allocateCharges(lineNets: string[], total: string, currency: string): string[] {
  const decimals = currencyDecimals(currency);
  if (!lineNets.length) return [];
  const amount = round(new D(total), decimals);
  const nets = lineNets.map((n) => new D(n));
  const sum = nets.reduce((a, b) => a.plus(b), new D(0));
  const weights = sum.isZero() ? nets.map(() => new D(1)) : nets;
  const weightSum = sum.isZero() ? new D(nets.length) : sum;
  const parts = weights.map((w) => round(amount.times(w).div(weightSum), decimals));
  const diff = amount.minus(parts.reduce((a, b) => a.plus(b), new D(0)));
  if (!diff.isZero()) {
    let largest = 0;
    weights.forEach((w, i) => {
      if (w.gt(weights[largest]!)) largest = i;
    });
    parts[largest] = parts[largest]!.plus(diff);
  }
  return parts.map((p) => p.toFixed(decimals));
}

/** Costo de adquisición por unidad base: (neto + gastos asignados) / cantidad base. */
export function unitCost(net: string, charges: string, baseQuantity: string): string {
  const qty = new D(baseQuantity);
  if (qty.lte(0)) return new D(0).toFixed(COST_SCALE);
  return new D(net).plus(charges).div(qty).toDecimalPlaces(COST_SCALE).toFixed(COST_SCALE);
}

/** Convierte un costo unitario a la moneda base con la tasa del documento. */
export function toBaseCost(cost: string, rate: string | null): string | null {
  if (rate === null) return null;
  return new D(cost).times(rate).toDecimalPlaces(COST_SCALE).toFixed(COST_SCALE);
}

/** Suma de importes en texto. */
export function sumAmounts(values: (string | null | undefined)[], currency: string): string {
  const decimals = currencyDecimals(currency);
  return fixed(
    values.reduce<Dec>((a, v) => a.plus(v ?? 0), new D(0)),
    decimals,
  );
}

/**
 * Cantidad pendiente de recibir de una línea de orden. Nunca negativa: lo que llegó de más no
 * compensa otras líneas.
 */
export function pendingQuantity(ordered: string, received: string): string {
  const pending = new D(ordered).minus(received);
  return (pending.isNegative() ? new D(0) : pending).toFixed();
}
