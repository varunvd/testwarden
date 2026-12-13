import { describe, expect, it } from 'vitest';
import { findProduct, findPromo, type Product } from './data.js';
import { computeTotals, formatMoney, type CartLine } from './pricing.js';

function product(slug: string): Product {
  const p = findProduct(slug);
  if (!p) throw new Error(`missing fixture product ${slug}`);
  return p;
}

const twoMonsteras: CartLine[] = [{ product: product('monstera-deliciosa'), quantity: 2 }];
const oneSnakePlant: CartLine[] = [{ product: product('snake-plant'), quantity: 1 }];

describe('computeTotals', () => {
  it('multiplies price by quantity and ships free from $50', () => {
    expect(computeTotals(twoMonsteras, undefined, { plantedBug: false })).toEqual({
      subtotalCents: 6800,
      discountCents: 0,
      shippingCents: 0,
      totalCents: 6800,
    });
  });

  it('charges shipping below $50', () => {
    expect(computeTotals(oneSnakePlant, undefined, { plantedBug: false }).totalCents).toBe(2795);
  });

  it('applies a percentage promo before the shipping threshold', () => {
    const totals = computeTotals(twoMonsteras, findPromo('fern10'), { plantedBug: false });
    expect(totals.discountCents).toBe(680);
    expect(totals.totalCents).toBe(6120);
  });

  it('ignores an expired promo', () => {
    expect(computeTotals(twoMonsteras, findPromo('SPRING5'), { plantedBug: false }).discountCents).toBe(0);
  });

  it('charges nothing for an empty cart', () => {
    expect(computeTotals([], undefined, { plantedBug: false }).totalCents).toBe(0);
  });

  it('with the planted bug, ignores quantity in the subtotal', () => {
    const totals = computeTotals(twoMonsteras, undefined, { plantedBug: true });
    expect(totals.subtotalCents).toBe(3400);
    expect(totals.totalCents).toBe(3400 + 595);
  });

  it('with the planted bug, still prices single items correctly', () => {
    expect(computeTotals(oneSnakePlant, undefined, { plantedBug: true })).toEqual(
      computeTotals(oneSnakePlant, undefined, { plantedBug: false }),
    );
  });
});

describe('formatMoney', () => {
  it('formats cents as dollars', () => {
    expect(formatMoney(6120)).toBe('$61.20');
    expect(formatMoney(0)).toBe('$0.00');
  });
});
