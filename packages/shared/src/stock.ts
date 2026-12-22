import Decimal from 'decimal.js';

/**
 * Dominio puro de inventario (02 §3). Lo usan la API (al confirmar operaciones) y la interfaz.
 * Cantidades como texto decimal en unidades base, con hasta 4 decimales.
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;

/** Decimales de las cantidades de stock. */
export const STOCK_SCALE = 4;

/** Convierte una cantidad en presentación a unidades base, redondeada a la escala de stock. */
export function toBaseQuantity(quantity: string, factor: string): string {
  return new D(quantity).times(factor).toDecimalPlaces(STOCK_SCALE).toFixed();
}

export function addQuantities(...values: (string | null | undefined)[]): string {
  return values.reduce<Dec>((sum, v) => sum.plus(v ?? 0), new D(0)).toFixed();
}

export function subtractQuantity(a: string, b: string): string {
  return new D(a).minus(b).toFixed();
}

export function compareQuantity(a: string, b: string): number {
  return new D(a).comparedTo(b);
}

export function isZeroQuantity(a: string): boolean {
  return new D(a).isZero();
}

export function negateQuantity(a: string): string {
  return new D(a).negated().toFixed();
}

/**
 * Niveles de stock de un artículo en un depósito (02 §3):
 * físico = vendible + no disponible; disponible = vendible − reservado (nunca menor que cero
 * para la venta, pero se informa negativo si el saldo lo es).
 */
export function stockLevels(input: {
  sellable: string;
  quarantine: string;
  damaged: string;
  reserved: string;
}) {
  const sellable = new D(input.sellable);
  const unavailable = new D(input.quarantine).plus(input.damaged);
  return {
    physical: sellable.plus(unavailable).toFixed(),
    sellable: sellable.toFixed(),
    unavailable: unavailable.toFixed(),
    reserved: new D(input.reserved).toFixed(),
    available: sellable.minus(input.reserved).toFixed(),
  };
}

/** Un saldo concreto del que se puede tomar stock. */
export interface StockBucket {
  locationId: string | null;
  lotId: string | null;
  /** Vencimiento del lote (AAAA-MM-DD) o null. */
  expiresOn: string | null;
  quantity: string;
}

export interface Allocation {
  locationId: string | null;
  lotId: string | null;
  quantity: string;
}

/**
 * Reparte una salida entre saldos (FEFO): primero lo que vence antes, después los lotes sin
 * vencimiento, después lo que no tiene lote; a igualdad, lo que está sin ubicación y luego por
 * ubicación y lote, para que el resultado sea siempre el mismo. Sólo toma saldos positivos.
 *
 * Devuelve las asignaciones y lo que no se pudo cubrir (`missing`, cero si alcanzó).
 */
export function allocateFefo(
  buckets: StockBucket[],
  quantity: string,
): { allocations: Allocation[]; missing: string } {
  let remaining = new D(quantity);
  const allocations: Allocation[] = [];
  const ordered = buckets.filter((b) => new D(b.quantity).greaterThan(0)).sort(compareBuckets);
  for (const bucket of ordered) {
    if (remaining.lessThanOrEqualTo(0)) break;
    const take = D.min(remaining, bucket.quantity);
    allocations.push({
      locationId: bucket.locationId,
      lotId: bucket.lotId,
      quantity: take.toFixed(),
    });
    remaining = remaining.minus(take);
  }
  return { allocations, missing: D.max(remaining, 0).toFixed() };
}

function compareBuckets(a: StockBucket, b: StockBucket): number {
  const rank = (x: StockBucket) => (x.lotId === null ? 2 : x.expiresOn === null ? 1 : 0);
  return (
    rank(a) - rank(b) ||
    (a.expiresOn ?? '').localeCompare(b.expiresOn ?? '') ||
    (a.locationId === null ? 0 : 1) - (b.locationId === null ? 0 : 1) ||
    (a.locationId ?? '').localeCompare(b.locationId ?? '') ||
    (a.lotId ?? '').localeCompare(b.lotId ?? '')
  );
}

/**
 * Sugerencia de reposición (02 §3): si disponible + en camino queda por debajo del mínimo, lo que
 * falta para llegar al objetivo; si no, cero.
 */
export function replenishmentSuggestion(input: {
  available: string;
  inbound: string;
  minQuantity: string;
  targetQuantity: string;
}): string {
  const projected = new D(input.available).plus(input.inbound);
  if (projected.greaterThanOrEqualTo(input.minQuantity)) return '0';
  return D.max(new D(input.targetQuantity).minus(projected), 0).toFixed();
}
