import type { AppVersion } from './config.js';

/**
 * Every control label that differs between v1 and v2, in one place.
 *
 * Headings, status messages, prices and error text are deliberately the same in both
 * versions: v2 changes how the user gets things done, not what the store does. That is
 * the line testwarden's healer must respect: it may follow a renamed button, but it may
 * never change what a test expects to see.
 */
export interface UiCopy {
  cartNav: string;
  addToCart: string;
  quantityLabel: string;
  emailLabel: string;
  signInButton: string;
  signOutButton: string;
  searchLabel: string;
  sortLabel: string;
  applyFilters: string;
  updateQuantity: string;
  promoButton: string;
  checkoutLink: string;
  postcodeLabel: string;
  placeOrder: string;
}

const V1: UiCopy = {
  cartNav: 'Cart',
  addToCart: 'Add to cart',
  quantityLabel: 'Quantity',
  emailLabel: 'Email',
  signInButton: 'Sign in',
  signOutButton: 'Sign out',
  searchLabel: 'Search',
  sortLabel: 'Sort by',
  applyFilters: 'Apply',
  updateQuantity: 'Update',
  promoButton: 'Apply code',
  checkoutLink: 'Proceed to checkout',
  postcodeLabel: 'Postcode',
  placeOrder: 'Place order',
};

const V2: UiCopy = {
  cartNav: 'Basket',
  addToCart: 'Add to basket',
  quantityLabel: 'Qty',
  emailLabel: 'Email address',
  signInButton: 'Log in',
  signOutButton: 'Log out',
  searchLabel: 'Search products',
  sortLabel: 'Sort',
  applyFilters: 'Update',
  updateQuantity: 'Save',
  promoButton: 'Redeem',
  checkoutLink: 'Checkout',
  postcodeLabel: 'Postal code',
  placeOrder: 'Confirm order',
};

export function copyFor(version: AppVersion): UiCopy {
  return version === 2 ? V2 : V1;
}
