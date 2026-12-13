import type { Product, PromoCode } from './data.js';

export interface CartLine {
  product: Product;
  quantity: number;
}

export interface Totals {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
}

export const FREE_SHIPPING_THRESHOLD_CENTS = 5000;
export const SHIPPING_CENTS = 595;
export const MAX_QUANTITY = 10;

export function lineTotalCents(line: CartLine): number {
  return line.product.priceCents * line.quantity;
}

export function computeTotals(
  lines: readonly CartLine[],
  promo: PromoCode | undefined,
  options: { plantedBug: boolean },
): Totals {
  const subtotalCents = options.plantedBug
    ? // PLANTED BUG (PLANTED_BUG=1): the subtotal ignores quantity, so two of an item cost
      // the same as one. Line totals stay correct, which makes the defect visible on the
      // cart page. A test that asserts the subtotal must fail here, and testwarden must
      // report it as an app bug rather than "fix" the expected amount.
      lines.reduce((sum, line) => sum + line.product.priceCents, 0)
    : lines.reduce((sum, line) => sum + lineTotalCents(line), 0);

  const discountCents = promo && !promo.expired ? Math.round((subtotalCents * promo.percentOff) / 100) : 0;
  const afterDiscount = subtotalCents - discountCents;
  const shippingCents =
    lines.length === 0 || afterDiscount >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : SHIPPING_CENTS;

  return {
    subtotalCents,
    discountCents,
    shippingCents,
    totalCents: afterDiscount + shippingCents,
  };
}

export function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
