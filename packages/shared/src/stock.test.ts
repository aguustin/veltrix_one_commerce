import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  addQuantities,
  allocateFefo,
  replenishmentSuggestion,
  stockLevels,
  toBaseQuantity,
} from './stock';

const b = (
  lotId: string | null,
  expiresOn: string | null,
  quantity: string,
  locationId: string | null = null,
) => ({
  lotId,
  expiresOn,
  quantity,
  locationId,
});

describe('allocateFefo', () => {
  it('toma primero lo que vence antes, luego lotes sin vencimiento y por último sin lote', () => {
    const r = allocateFefo(
      [
        b(null, null, '5'),
        b('L3', null, '2'),
        b('L2', '2027-03-01', '3'),
        b('L1', '2027-01-01', '1'),
      ],
      '7',
    );
    expect(r.allocations.map((a) => [a.lotId, a.quantity])).toEqual([
      ['L1', '1'],
      ['L2', '3'],
      ['L3', '2'],
      [null, '1'],
    ]);
    expect(r.missing).toBe('0');
  });

  it('informa lo que falta e ignora saldos no positivos', () => {
    const r = allocateFefo(
      [b('L1', '2027-01-01', '-2'), b(null, null, '0'), b(null, null, '1.5', 'loc')],
      '4',
    );
    expect(r.allocations).toEqual([{ locationId: 'loc', lotId: null, quantity: '1.5' }]);
    expect(r.missing).toBe('2.5');
  });

  it('prefiere el saldo sin ubicación a igualdad de lote', () => {
    const r = allocateFefo([b(null, null, '1', 'a'), b(null, null, '1')], '1');
    expect(r.allocations[0]?.locationId).toBeNull();
  });

  it('nunca asigna más de lo pedido ni más de lo que hay en cada saldo', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -5, max: 50 }), { maxLength: 8 }),
        fc.integer({ min: 1, max: 200 }),
        (qs, want) => {
          const buckets = qs.map((q, i) =>
            b(i % 2 ? `L${i}` : null, i % 3 ? `2027-0${(i % 9) + 1}-01` : null, String(q), `l${i}`),
          );
          const r = allocateFefo(buckets, String(want));
          const total = addQuantities(...r.allocations.map((a) => a.quantity));
          const available = qs.filter((q) => q > 0).reduce((s, q) => s + q, 0);
          expect(Number(total)).toBe(Math.min(want, available));
          expect(Number(r.missing)).toBe(want - Math.min(want, available));
        },
      ),
    );
  });
});

describe('niveles y reposición', () => {
  it('calcula físico, no disponible y disponible', () => {
    expect(stockLevels({ sellable: '10', quarantine: '2', damaged: '1', reserved: '4' })).toEqual({
      physical: '13',
      sellable: '10',
      unavailable: '3',
      reserved: '4',
      available: '6',
    });
  });

  it('sugiere hasta el objetivo sólo debajo del mínimo', () => {
    expect(
      replenishmentSuggestion({
        available: '2',
        inbound: '1',
        minQuantity: '5',
        targetQuantity: '12',
      }),
    ).toBe('9');
    expect(
      replenishmentSuggestion({
        available: '4',
        inbound: '1',
        minQuantity: '5',
        targetQuantity: '12',
      }),
    ).toBe('0');
  });

  it('convierte presentaciones a unidades base con 4 decimales', () => {
    expect(toBaseQuantity('3', '12')).toBe('36');
    expect(toBaseQuantity('1', '0.33333')).toBe('0.3333');
  });
});
