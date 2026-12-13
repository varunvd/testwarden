import { expect, test, type Page } from '@playwright/test';

// The same journeys as v1.spec.ts, written against the v2 UI. Comparing the two files shows
// exactly what a healer has to change (locators and steps) and what it must leave alone
// (every expected value).
const ADA = { email: 'ada@fernleaf.test', password: 'greenhouse-42', name: 'Ada Moss' };

async function addToBasket(page: Page, productName: string, quantity: number): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name: productName }).click();
  await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
  await page.getByLabel('Qty').selectOption(String(quantity));
  await page.getByRole('button', { name: 'Add to basket' }).click();
  await expect(page.getByRole('status')).toHaveText(`${productName} was added.`);
}

async function signInFromDialog(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Email address').fill(ADA.email);
  await dialog.getByLabel('Password').fill(ADA.password);
  await dialog.getByRole('button', { name: 'Log in' }).click();
}

test.describe('shop', () => {
  test('lists every product and filters by category', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shop all plants & supplies');
    await expect(page.getByText('12 products')).toBeVisible();

    await page.getByRole('navigation', { name: 'Categories' }).getByRole('link', { name: 'Pots' }).click();
    await expect(page.getByText('3 products')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Glazed Pot, Ocean Blue' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Snake Plant' })).toHaveCount(0);
  });

  test('sorts by price, lowest first', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Sort').selectOption({ label: 'Price: low to high' });
    await page.getByRole('button', { name: 'Update' }).click();
    await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText('Terracotta Pot, Small');
  });

  test('search from the header finds matching products', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Search products' }).fill('terracotta');
    await page.getByRole('button', { name: 'Submit search' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Search results');
    await expect(page.getByRole('status')).toHaveText('2 results for "terracotta"');
  });

  test('an out-of-stock product cannot be added to the basket', async ({ page }) => {
    await page.goto('/products/fiddle-leaf-fig');
    await expect(page.getByText('Out of stock')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add to basket' })).toBeDisabled();
  });
});

test.describe('basket', () => {
  test('adding two of an item updates the count, line total and subtotal', async ({ page }) => {
    await addToBasket(page, 'Monstera Deliciosa', 2);
    await expect(page.getByRole('link', { name: 'Basket (2)' })).toBeVisible();
    await expect(page.getByRole('row', { name: /Monstera Deliciosa/ })).toContainText('$68.00');

    const summary = page.getByRole('region', { name: 'Order summary' });
    await expect(summary).toContainText('Subtotal $68.00');
    await expect(summary).toContainText('Order total $68.00');
  });

  test('changing the quantity and removing an item', async ({ page }) => {
    await addToBasket(page, 'Golden Pothos', 1);
    await page.getByLabel('Quantity for Golden Pothos').fill('3');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('link', { name: 'Basket (3)' })).toBeVisible();

    // The remove control became an icon button, but its accessible name did not change,
    // so a role-based locator survives the redesign untouched.
    await page.getByRole('button', { name: 'Remove Golden Pothos' }).click();
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
  });

  test('a valid promo code takes 10% off', async ({ page }) => {
    await addToBasket(page, 'Monstera Deliciosa', 2);
    await page.getByLabel('Promo code').fill('FERN10');
    await page.getByRole('button', { name: 'Redeem' }).click();
    await expect(page.getByRole('status')).toHaveText('Promo code FERN10 applied: 10% off.');
    await expect(page.getByRole('region', { name: 'Order summary' })).toContainText('Order total $61.20');
  });
});

test.describe('account', () => {
  test('sign-in is a dialog opened from the header', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Account' }).click();
    await signInFromDialog(page);
    await expect(page.getByRole('status')).toHaveText(`Welcome back, ${ADA.name}.`);
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByRole('status')).toHaveText('You have signed out.');
  });

  test('the old /login address opens the dialog', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  });

  test('wrong password shows an error inside the dialog', async ({ page }) => {
    await page.goto('/login');
    const dialog = page.getByRole('dialog', { name: 'Sign in' });
    await dialog.getByLabel('Email address').fill(ADA.email);
    await dialog.getByLabel('Password').fill('wrong-password');
    await dialog.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.');
  });
});

test.describe('checkout', () => {
  test('requires signing in first, then returns to checkout', async ({ page }) => {
    await addToBasket(page, 'Snake Plant', 1);
    await page.getByRole('link', { name: 'Checkout' }).click();
    await expect(page.getByRole('status')).toHaveText('Please sign in to check out.');
    await signInFromDialog(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checkout');
  });

  test('placing an order shows a confirmation', async ({ page }) => {
    await addToBasket(page, 'Monstera Deliciosa', 2);
    await page.goto('/login?next=/checkout');
    await signInFromDialog(page);
    const address = page.getByRole('group', { name: 'Shipping address' });
    await address.getByLabel('Street address').fill('12 Fern Lane');
    await address.getByLabel('City').fill('Mossbury');
    await address.getByLabel('Postal code').fill('40210');
    await page.getByRole('radio', { name: 'Pay on delivery' }).check();
    await page.getByRole('button', { name: 'Confirm order' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Order confirmed');
    await expect(page.getByRole('region', { name: 'Order summary' })).toContainText('Order total $68.00');
    await expect(page.getByRole('link', { name: 'Basket (0)' })).toBeVisible();
  });
});
