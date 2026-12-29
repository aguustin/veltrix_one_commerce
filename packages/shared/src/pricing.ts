import Decimal from 'decimal.js';

/**
 * Dominio puro de precios y promociones de Commerce (02 §2). Lo usan la API (simulador, y más
 * adelante ventas y POS) y la interfaz, así que todos calculan y redondean igual.
 *
 * - Importes como texto decimal: nunca pasan por `number`.
 * - Redondeo comercial (mitad hacia arriba) a los decimales de la moneda (máximo 2).
 * - Un precio puede incluir IVA o no según su lista (`taxIncluded`); las promociones se calculan
 *   sobre esa misma base. El desglose fiscal lo hace la facturación (P02, ARCA).
 *
 * Resolución de precio (P03, aprobada):
 *  1. Aplican las listas activas, vigentes en el instante, de la moneda pedida y cuyo alcance
 *     coincide con el contexto.
 *  2. Gana la más específica: cliente > grupo de clientes > canal > sucursal > general (cliente y
 *     grupo llegan con la Etapa 5). Dentro del mismo nivel, mayor prioridad; después la creada más
 *     recientemente; por último el id. El orden es total: el resultado es siempre el mismo.
 *  3. Dentro de una lista el precio se hereda: presentación → variante × equivalencia →
 *     producto × equivalencia. Si la lista no tiene precio para el ítem, se usa la siguiente.
 *
 * Promociones (02 §2): se calculan sobre el precio resuelto. No se acumulan por defecto: cada
 * línea recibe la mejor promoción exclusiva o la suma de las acumulables, lo que más descuente.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);
const HUNDRED = new D(100);

/** Decimales de la moneda según ISO 4217 (vía Intl), con un máximo de 2. */
export function currencyDecimals(currency: string): number {
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits;
    return Math.min(digits ?? 2, 2);
  } catch {
    return 2;
  }
}

const money = (value: Dec, decimals: number): string =>
  value.toDecimalPlaces(decimals).toFixed(decimals);

// ── Listas de precios ─────────────────────────────────────────

export type PriceListScope = 'general' | 'branch' | 'channel' | 'customer';

/**
 * Especificidad de cada alcance (P03). Las listas de clientes sólo aplican asignadas a un cliente
 * o a su grupo, y entre ellas gana la del cliente (`PricingContext.customerListIds`).
 */
export const SCOPE_SPECIFICITY: Record<PriceListScope, number> = {
  customer: 4,
  channel: 3,
  branch: 2,
  general: 1,
};

export interface PriceListCandidate {
  id: string;
  scope: PriceListScope;
  branchId: string | null;
  channel: string | null;
  priority: number;
  currency: string;
  taxIncluded: boolean;
  isActive: boolean;
  /** ISO-8601. */
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
}

export interface PricingContext {
  /** Instante de la operación (ISO-8601). */
  at: string;
  currency: string;
  branchId: string | null;
  channel: string | null;
  /** Listas asignadas: primero la del cliente, después la de su grupo. */
  customerListIds?: readonly string[];
}

const within = (at: number, from: string | null, to: string | null): boolean =>
  (from === null || Date.parse(from) <= at) && (to === null || at < Date.parse(to));

/** Listas que aplican al contexto, ya ordenadas de la que gana a la última (P03). */
export function applicableLists(
  lists: readonly PriceListCandidate[],
  ctx: PricingContext,
): PriceListCandidate[] {
  const at = Date.parse(ctx.at);
  const assigned = new Map((ctx.customerListIds ?? []).map((id, i) => [id, i]));
  return lists
    .filter(
      (l) =>
        l.isActive &&
        l.currency === ctx.currency &&
        within(at, l.validFrom, l.validTo) &&
        (l.scope === 'general' ||
          (l.scope === 'branch' && l.branchId !== null && l.branchId === ctx.branchId) ||
          (l.scope === 'channel' && l.channel !== null && l.channel === ctx.channel) ||
          (l.scope === 'customer' && assigned.has(l.id))),
    )
    .sort(
      (a, b) =>
        SCOPE_SPECIFICITY[b.scope] - SCOPE_SPECIFICITY[a.scope] ||
        (assigned.get(a.id) ?? 0) - (assigned.get(b.id) ?? 0) ||
        b.priority - a.priority ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/** Precios cargados en una lista, por nivel. */
export interface ListPrices {
  byPresentation: ReadonlyMap<string, string>;
  byVariant: ReadonlyMap<string, string>;
  byProduct: ReadonlyMap<string, string>;
}

export interface PriceTarget {
  productId: string;
  variantId: string;
  presentationId: string;
  /** Unidades base que contiene la presentación. */
  factor: string;
}

export type PriceSource = 'presentation' | 'variant' | 'product';

export interface ResolvedPrice {
  price: string;
  priceListId: string;
  source: PriceSource;
  taxIncluded: boolean;
  currency: string;
  /** Listas que aplicaban y no tenían precio para el ítem, en orden. */
  skippedListIds: string[];
}

/** Precio dentro de una sola lista, con herencia (presentación → variante → producto). */
export function priceInList(
  target: PriceTarget,
  prices: ListPrices,
  decimals: number,
): { price: string; source: PriceSource } | null {
  const own = prices.byPresentation.get(target.presentationId);
  if (own !== undefined) return { price: money(new D(own), decimals), source: 'presentation' };
  const factor = new D(target.factor);
  const variant = prices.byVariant.get(target.variantId);
  if (variant !== undefined) {
    return { price: money(new D(variant).mul(factor), decimals), source: 'variant' };
  }
  const product = prices.byProduct.get(target.productId);
  if (product !== undefined) {
    return { price: money(new D(product).mul(factor), decimals), source: 'product' };
  }
  return null;
}

/** Resuelve el precio de un ítem recorriendo las listas en orden (ver `applicableLists`). */
export function resolvePrice(
  target: PriceTarget,
  ordered: readonly PriceListCandidate[],
  pricesOf: (listId: string) => ListPrices | undefined,
): ResolvedPrice | null {
  const skipped: string[] = [];
  for (const list of ordered) {
    const prices = pricesOf(list.id);
    const found = prices ? priceInList(target, prices, currencyDecimals(list.currency)) : null;
    if (found) {
      return {
        ...found,
        priceListId: list.id,
        taxIncluded: list.taxIncluded,
        currency: list.currency,
        skippedListIds: skipped,
      };
    }
    skipped.push(list.id);
  }
  return null;
}

/** Ajuste masivo: aplica un porcentaje y redondea al múltiplo indicado (p. ej. 10 o 0,05). */
export function adjustPrice(price: string, percent: string, roundTo: string | null): string {
  const raw = new D(price).mul(HUNDRED.add(new D(percent))).div(HUNDRED);
  if (raw.lte(0)) return '0';
  if (!roundTo || new D(roundTo).lte(0)) return raw.toDecimalPlaces(4).toFixed();
  const step = new D(roundTo);
  return raw.div(step).toDecimalPlaces(0).mul(step).toDecimalPlaces(4).toFixed();
}

// ── Promociones ───────────────────────────────────────────────

export type PromotionType = 'percent' | 'amount' | 'promo_price' | 'quantity' | 'combo';

export interface PromotionTarget {
  productId?: string | null;
  variantId?: string | null;
  presentationId?: string | null;
  categoryId?: string | null;
  brandId?: string | null;
}

export interface PromotionInput {
  id: string;
  name: string;
  type: PromotionType;
  isActive: boolean;
  /** Se combina con otras acumulables. Por defecto no (02 §2). */
  stackable: boolean;
  priority: number;
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
  /** Obligatoria para importes (amount, promo_price, combo). */
  currency: string | null;
  /** percent, o quantity con porcentaje. 0–100. */
  percent: string | null;
  /** amount: descuento por unidad. */
  amount: string | null;
  /** promo_price: precio unitario promocional. combo: precio del conjunto. */
  price: string | null;
  /** quantity: cantidad mínima (o "llevá N"). */
  minQuantity: string | null;
  /** quantity: "pagá M" de cada `minQuantity`. Sin él, aplica `percent` desde la mínima. */
  payQuantity: string | null;
  targets: PromotionTarget[];
  comboItems: { presentationId: string; quantity: string }[];
  /** Vacío: todas. */
  branchIds: string[];
  channels: string[];
}

export interface CartLine {
  key: string;
  productId: string;
  variantId: string;
  presentationId: string;
  /** La categoría del producto y sus ancestros. */
  categoryIds: string[];
  brandId: string | null;
  quantity: string;
  unitPrice: string;
}

export interface LinePromotion {
  promotionId: string;
  discount: string;
}

export interface LineResult {
  key: string;
  gross: string;
  discount: string;
  net: string;
  promotions: LinePromotion[];
}

export interface PromotionResult {
  lines: LineResult[];
  gross: string;
  discount: string;
  net: string;
}

const byPriority = (a: PromotionInput, b: PromotionInput) =>
  b.priority - a.priority ||
  Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const MONEY_TYPES: PromotionType[] = ['amount', 'promo_price', 'combo'];

/** Promociones vigentes para el contexto, en orden determinista. */
export function eligiblePromotions(
  promotions: readonly PromotionInput[],
  ctx: PricingContext,
): PromotionInput[] {
  const at = Date.parse(ctx.at);
  return promotions
    .filter(
      (p) =>
        p.isActive &&
        within(at, p.validFrom, p.validTo) &&
        (p.branchIds.length === 0 ||
          (ctx.branchId !== null && p.branchIds.includes(ctx.branchId))) &&
        (p.channels.length === 0 || (ctx.channel !== null && p.channels.includes(ctx.channel))) &&
        (!MONEY_TYPES.includes(p.type) || p.currency === ctx.currency),
    )
    .sort(byPriority);
}

export const matchesLine = (target: PromotionTarget, line: CartLine): boolean =>
  (!!target.presentationId && target.presentationId === line.presentationId) ||
  (!!target.variantId && target.variantId === line.variantId) ||
  (!!target.productId && target.productId === line.productId) ||
  (!!target.categoryId && line.categoryIds.includes(target.categoryId)) ||
  (!!target.brandId && target.brandId === line.brandId);

/** Descuento de una promoción de línea sobre `quantity` unidades a `unitPrice`, sin redondear. */
function lineDiscount(p: PromotionInput, quantity: Dec, unitPrice: Dec, base: Dec): Dec {
  if (quantity.lte(0) || base.lte(0)) return ZERO;
  let raw = ZERO;
  switch (p.type) {
    case 'percent':
      raw = base.mul(D.min(new D(p.percent ?? 0), HUNDRED)).div(HUNDRED);
      break;
    case 'amount':
      raw = new D(p.amount ?? 0).mul(quantity);
      break;
    case 'promo_price': {
      const promo = new D(p.price ?? unitPrice);
      raw = promo.lt(unitPrice) ? unitPrice.sub(promo).mul(quantity) : ZERO;
      break;
    }
    case 'quantity': {
      const min = new D(p.minQuantity ?? 0);
      if (min.lte(0) || quantity.lt(min)) return ZERO;
      if (p.payQuantity !== null) {
        const pay = new D(p.payQuantity);
        const sets = quantity.div(min).floor();
        raw = sets.mul(D.max(min.sub(pay), ZERO)).mul(unitPrice);
      } else {
        raw = base.mul(D.min(new D(p.percent ?? 0), HUNDRED)).div(HUNDRED);
      }
      break;
    }
    case 'combo':
      return ZERO;
  }
  return D.max(D.min(raw, base), ZERO);
}

/**
 * Aplica las promociones a un carrito.
 *
 * 1. Combos primero, en orden de prioridad: cada uno arma tantos conjuntos completos como permitan
 *    las unidades libres. Las unidades usadas por un combo no reciben otras promociones.
 * 2. Por línea, sobre las unidades libres: la mejor promoción exclusiva, o la suma de todas las
 *    acumulables (en orden, cada una sobre lo que queda), la que descuente más. Empate: la exclusiva.
 */
export function applyPromotions(
  lines: readonly CartLine[],
  promotions: readonly PromotionInput[],
  ctx: PricingContext,
): PromotionResult {
  const decimals = currencyDecimals(ctx.currency);
  const eligible = eligiblePromotions(promotions, ctx);
  const state = lines.map((l) => ({
    line: l,
    unit: new D(l.unitPrice),
    free: new D(l.quantity),
    discount: ZERO,
    promotions: [] as LinePromotion[],
  }));
  const add = (i: number, promotionId: string, amount: Dec) => {
    const rounded = amount.toDecimalPlaces(decimals);
    if (rounded.lte(0)) return;
    const s = state[i]!;
    s.discount = s.discount.add(rounded);
    s.promotions.push({ promotionId, discount: rounded.toFixed(decimals) });
  };

  for (const combo of eligible.filter((p) => p.type === 'combo')) {
    if (combo.comboItems.length === 0 || combo.price === null) continue;
    const needs = combo.comboItems.map((item) => ({
      quantity: new D(item.quantity),
      lines: state
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => s.line.presentationId === item.presentationId),
    }));
    if (needs.some((n) => n.quantity.lte(0) || n.lines.length === 0)) continue;
    const sets = D.min(
      ...needs.map((n) =>
        n.lines
          .reduce((sum, { s }) => sum.add(s.free), ZERO)
          .div(n.quantity)
          .floor(),
      ),
    );
    if (sets.lte(0)) continue;
    // Consume unidades libres y suma lo que valen a precio de lista.
    const used: { i: number; value: Dec }[] = [];
    for (const n of needs) {
      let pending = n.quantity.mul(sets);
      for (const { s, i } of n.lines) {
        if (pending.lte(0)) break;
        const take = D.min(pending, s.free);
        s.free = s.free.sub(take);
        pending = pending.sub(take);
        used.push({ i, value: take.mul(s.unit) });
      }
    }
    const listValue = used.reduce((sum, u) => sum.add(u.value), ZERO);
    const total = D.max(listValue.sub(new D(combo.price).mul(sets)), ZERO).toDecimalPlaces(
      decimals,
    );
    if (total.lte(0) || listValue.lte(0)) continue;
    // Reparte el descuento en proporción al valor; el redondeo sobrante va a la última línea.
    let assigned = ZERO;
    used.forEach((u, k) => {
      const part =
        k === used.length - 1
          ? total.sub(assigned)
          : total.mul(u.value).div(listValue).toDecimalPlaces(decimals);
      assigned = assigned.add(part);
      add(u.i, combo.id, part);
    });
  }

  const lineable = eligible.filter((p) => p.type !== 'combo');
  state.forEach((s, i) => {
    const matching = lineable.filter((p) => p.targets.some((t) => matchesLine(t, s.line)));
    if (matching.length === 0 || s.free.lte(0)) return;
    const base = s.free.mul(s.unit);

    let best: { p: PromotionInput; amount: Dec } | null = null;
    for (const p of matching.filter((x) => !x.stackable)) {
      const amount = lineDiscount(p, s.free, s.unit, base).toDecimalPlaces(decimals);
      if (amount.gt(0) && (!best || amount.gt(best.amount))) best = { p, amount };
    }
    const stacked: { p: PromotionInput; amount: Dec }[] = [];
    let remaining = base;
    for (const p of matching.filter((x) => x.stackable)) {
      const amount = lineDiscount(p, s.free, s.unit, remaining).toDecimalPlaces(decimals);
      if (amount.lte(0)) continue;
      stacked.push({ p, amount });
      remaining = remaining.sub(amount);
    }
    const stackedTotal = stacked.reduce((sum, x) => sum.add(x.amount), ZERO);
    if (best && best.amount.gte(stackedTotal)) add(i, best.p.id, best.amount);
    else for (const x of stacked) add(i, x.p.id, x.amount);
  });

  let gross = ZERO;
  let discount = ZERO;
  const out = state.map((s) => {
    const lineGross = new D(s.line.quantity).mul(s.unit).toDecimalPlaces(decimals);
    const lineDiscountTotal = D.min(s.discount, lineGross);
    gross = gross.add(lineGross);
    discount = discount.add(lineDiscountTotal);
    return {
      key: s.line.key,
      gross: lineGross.toFixed(decimals),
      discount: lineDiscountTotal.toFixed(decimals),
      net: lineGross.sub(lineDiscountTotal).toFixed(decimals),
      promotions: s.promotions,
    };
  });
  return {
    lines: out,
    gross: gross.toFixed(decimals),
    discount: discount.toFixed(decimals),
    net: gross.sub(discount).toFixed(decimals),
  };
}

// ── Códigos ───────────────────────────────────────────────────

/** Dígito verificador GS1 (EAN-8, UPC-A, EAN-13, GTIN-14). */
export function isValidGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
