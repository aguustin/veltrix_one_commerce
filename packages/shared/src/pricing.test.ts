import { describe, expect, it } from 'vitest';
import {
  adjustPrice,
  applicableLists,
  applyPromotions,
  isValidGtin,
  resolvePrice,
  type CartLine,
  type ListPrices,
  type PriceListCandidate,
  type PricingContext,
  type PromotionInput,
} from './pricing';

const ctx: PricingContext = {
  at: '2027-01-15T15:00:00Z',
  currency: 'ARS',
  branchId: 'b-sur',
  channel: 'store',
};
const list = (over: Partial<PriceListCandidate> & { id: string }): PriceListCandidate => ({
  scope: 'general',
  branchId: null,
  channel: null,
  priority: 0,
  currency: 'ARS',
  taxIncluded: true,
  isActive: true,
  validFrom: null,
  validTo: null,
  createdAt: '2027-01-01T00:00:00Z',
  ...over,
});
const prices = (p: Partial<Record<keyof ListPrices, [string, string][]>>): ListPrices => ({
  byPresentation: new Map(p.byPresentation ?? []),
  byVariant: new Map(p.byVariant ?? []),
  byProduct: new Map(p.byProduct ?? []),
});
const box = { productId: 'p1', variantId: 'v1', presentationId: 'box12', factor: '12' };

describe('applicableLists (P03)', () => {
  it('ordena por especificidad, después prioridad, después la más reciente', () => {
    const lists = [
      list({ id: 'general-alta', priority: 9 }),
      list({ id: 'sucursal', scope: 'branch', branchId: 'b-sur' }),
      list({ id: 'canal', scope: 'channel', channel: 'store' }),
      list({ id: 'general-nueva', priority: 9, createdAt: '2027-01-10T00:00:00Z' }),
      list({ id: 'general-baja', priority: 1 }),
    ];
    expect(applicableLists(lists, ctx).map((l) => l.id)).toEqual([
      'canal',
      'sucursal',
      'general-nueva',
      'general-alta',
      'general-baja',
    ]);
  });

  it('descarta inactivas, fuera de vigencia, de otra moneda o de otro alcance', () => {
    const lists = [
      list({ id: 'ok' }),
      list({ id: 'inactiva', isActive: false }),
      list({ id: 'usd', currency: 'USD' }),
      list({ id: 'futura', validFrom: '2027-02-01T00:00:00Z' }),
      list({ id: 'vencida', validTo: '2027-01-15T15:00:00Z' }),
      list({ id: 'otra-sucursal', scope: 'branch', branchId: 'b-norte' }),
      list({ id: 'otro-canal', scope: 'channel', channel: 'whatsapp' }),
    ];
    expect(applicableLists(lists, ctx).map((l) => l.id)).toEqual(['ok']);
  });
});

describe('resolvePrice', () => {
  it('hereda dentro de la lista: variante × equivalencia antes que producto', () => {
    const ordered = [list({ id: 'l1' })];
    const r = resolvePrice(box, ordered, () =>
      prices({ byVariant: [['v1', '100.555']], byProduct: [['p1', '90']] }),
    );
    expect(r).toMatchObject({ price: '1206.66', source: 'variant', priceListId: 'l1' });
  });

  it('el precio propio de la presentación gana a la herencia', () => {
    const r = resolvePrice(box, [list({ id: 'l1' })], () =>
      prices({ byPresentation: [['box12', '1100']], byVariant: [['v1', '100']] }),
    );
    expect(r).toMatchObject({ price: '1100.00', source: 'presentation' });
  });

  it('si la lista ganadora no tiene el producto, usa la siguiente que aplica', () => {
    const ordered = [
      list({ id: 'mayorista', scope: 'channel', channel: 'store' }),
      list({ id: 'general' }),
    ];
    const map: Record<string, ListPrices> = {
      mayorista: prices({ byProduct: [['otro', '1']] }),
      general: prices({ byProduct: [['p1', '50']] }),
    };
    const r = resolvePrice(box, ordered, (id) => map[id]);
    expect(r).toMatchObject({
      price: '600.00',
      priceListId: 'general',
      skippedListIds: ['mayorista'],
    });
  });

  it('sin precio en ninguna lista devuelve null', () => {
    expect(resolvePrice(box, [list({ id: 'l1' })], () => prices({}))).toBeNull();
  });
});

describe('adjustPrice', () => {
  it('aplica el porcentaje y redondea al múltiplo pedido', () => {
    expect(adjustPrice('1000', '12.5', null)).toBe('1125');
    expect(adjustPrice('1234', '10', '10')).toBe('1360');
    expect(adjustPrice('99.99', '-10', '0.05')).toBe('90');
  });
});

const promo = (
  over: Partial<PromotionInput> & { id: string; type: PromotionInput['type'] },
): PromotionInput => ({
  name: over.id,
  isActive: true,
  stackable: false,
  priority: 0,
  validFrom: null,
  validTo: null,
  createdAt: '2027-01-01T00:00:00Z',
  currency: 'ARS',
  percent: null,
  amount: null,
  price: null,
  minQuantity: null,
  payQuantity: null,
  targets: [{ productId: 'p1' }],
  comboItems: [],
  branchIds: [],
  channels: [],
  ...over,
});
const line = (over: Partial<CartLine> & { key: string }): CartLine => ({
  productId: 'p1',
  variantId: 'v1',
  presentationId: 'u1',
  categoryIds: ['cat-hijo', 'cat-padre'],
  brandId: 'marca',
  quantity: '1',
  unitPrice: '100',
  ...over,
});

describe('applyPromotions', () => {
  it('no acumula: aplica la mejor exclusiva', () => {
    const r = applyPromotions(
      [line({ key: 'a', quantity: '3' })],
      [
        promo({ id: '10%', type: 'percent', percent: '10' }),
        promo({ id: '15 por unidad', type: 'amount', amount: '15' }),
        promo({ id: 'precio 95', type: 'promo_price', price: '95' }),
      ],
      ctx,
    );
    expect(r.lines[0]).toMatchObject({
      gross: '300.00',
      discount: '45.00',
      promotions: [{ promotionId: '15 por unidad', discount: '45.00' }],
    });
  });

  it('las acumulables se suman entre sí si superan a la mejor exclusiva', () => {
    const r = applyPromotions(
      [line({ key: 'a' })],
      [
        promo({ id: 'excl 15%', type: 'percent', percent: '15' }),
        promo({ id: 'acum 10%', type: 'percent', percent: '10', stackable: true }),
        promo({
          id: 'acum 10% marca',
          type: 'percent',
          percent: '10',
          stackable: true,
          targets: [{ brandId: 'marca' }],
        }),
      ],
      ctx,
    );
    // 10 + 10% de 90 = 19 > 15.
    expect(r.lines[0]?.discount).toBe('19.00');
    expect(r.lines[0]?.promotions.map((p) => p.promotionId)).toEqual([
      'acum 10%',
      'acum 10% marca',
    ]);
  });

  it('llevá 3 pagá 2 por cada conjunto completo; categoría ancestro coincide', () => {
    const r = applyPromotions(
      [line({ key: 'a', quantity: '7' })],
      [
        promo({
          id: '3x2',
          type: 'quantity',
          minQuantity: '3',
          payQuantity: '2',
          targets: [{ categoryId: 'cat-padre' }],
        }),
      ],
      ctx,
    );
    expect(r.lines[0]?.discount).toBe('200.00');
  });

  it('descuento por cantidad con porcentaje solo desde la mínima', () => {
    const p = promo({ id: '6+ 20%', type: 'quantity', minQuantity: '6', percent: '20' });
    expect(applyPromotions([line({ key: 'a', quantity: '5' })], [p], ctx).discount).toBe('0.00');
    expect(applyPromotions([line({ key: 'a', quantity: '6' })], [p], ctx).discount).toBe('120.00');
  });

  it('combo: arma conjuntos completos, reparte el descuento y excluye esas unidades', () => {
    const r = applyPromotions(
      [
        line({ key: 'mate', presentationId: 'mate', quantity: '2', unitPrice: '300' }),
        line({
          key: 'yerba',
          presentationId: 'yerba',
          productId: 'p2',
          quantity: '3',
          unitPrice: '200',
        }),
      ],
      [
        promo({
          id: 'combo',
          type: 'combo',
          price: '400',
          targets: [],
          comboItems: [
            { presentationId: 'mate', quantity: '1' },
            { presentationId: 'yerba', quantity: '1' },
          ],
        }),
        promo({ id: '50% yerba', type: 'percent', percent: '50', targets: [{ productId: 'p2' }] }),
      ],
      ctx,
    );
    // 2 combos: valen 1000 a lista, cuestan 800 → 200 de descuento repartido 120/80.
    // La tercera yerba (libre) recibe el 50%: 100.
    expect(r.lines.map((l) => l.discount)).toEqual(['120.00', '180.00']);
    expect(r.net).toBe('900.00');
  });

  it('respeta sucursal, canal, vigencia y moneda', () => {
    const lines = [line({ key: 'a' })];
    const only = (over: Partial<PromotionInput>) =>
      applyPromotions(lines, [promo({ id: 'x', type: 'amount', amount: '10', ...over })], ctx)
        .discount;
    expect(only({})).toBe('10.00');
    expect(only({ branchIds: ['b-norte'] })).toBe('0.00');
    expect(only({ channels: ['whatsapp'] })).toBe('0.00');
    expect(only({ validTo: '2027-01-01T00:00:00Z' })).toBe('0.00');
    expect(only({ currency: 'USD' })).toBe('0.00');
  });

  it('nunca descuenta más que el importe de la línea', () => {
    const r = applyPromotions(
      [line({ key: 'a' })],
      [promo({ id: 'x', type: 'amount', amount: '500' })],
      ctx,
    );
    expect(r.lines[0]).toMatchObject({ discount: '100.00', net: '0.00' });
  });
});

describe('isValidGtin', () => {
  it('valida el dígito verificador', () => {
    expect(isValidGtin('7790895000997')).toBe(true);
    expect(isValidGtin('7790895000990')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('ABC')).toBe(false);
  });
});
