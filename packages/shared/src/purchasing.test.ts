import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Decimal from 'decimal.js';
import { allocateCharges, documentTotals, lineAmounts, unitCost } from './purchasing';

describe('allocateCharges', () => {
  it('reparte en proporción al neto y la suma es exacta', () => {
    expect(allocateCharges(['100', '200', '700'], '100', 'ARS')).toEqual([
      '10.00',
      '20.00',
      '70.00',
    ]);
    expect(allocateCharges(['1', '1', '1'], '100', 'ARS')).toEqual(['33.34', '33.33', '33.33']);
    expect(allocateCharges(['0', '0'], '10', 'ARS')).toEqual(['5.00', '5.00']);
  });

  it('nunca pierde ni agrega centavos', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 10_000_000 }), { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 0, max: 100_000_000 }),
        (cents, totalCents) => {
          const nets = cents.map((c) => (c / 100).toFixed(2));
          const total = (totalCents / 100).toFixed(2);
          const parts = allocateCharges(nets, total, 'ARS');
          const sum = parts.reduce((a, p) => a.plus(p), new Decimal(0));
          return sum.eq(total) && parts.every((p) => new Decimal(p).gte(0));
        },
      ),
    );
  });
});

describe('importes', () => {
  it('calcula neto, IVA y totales por alícuota', () => {
    expect(
      lineAmounts(
        { quantity: '3', unitPrice: '10.555', discountPercent: '10', ivaRate: 'iva_21' },
        'ARS',
      ),
    ).toEqual({ net: '28.50', tax: '5.99', total: '34.49' });
    const t = documentTotals(
      [
        { quantity: '1', unitPrice: '100', ivaRate: 'iva_21' },
        { quantity: '2', unitPrice: '50', ivaRate: 'iva_10_5' },
        { quantity: '1', unitPrice: '30', ivaRate: 'exempt' },
      ],
      'ARS',
      '4.5',
    );
    expect(t).toMatchObject({ net: '230.00', tax: '31.50', otherTaxes: '4.50', total: '266.00' });
    expect(t.byRate).toHaveLength(3);
  });

  it('costo unitario incluye los gastos asignados', () => {
    expect(unitCost('100.00', '20.00', '12')).toBe('10.000000');
    expect(unitCost('100.00', '0', '3')).toBe('33.333333');
  });
});
