import { expect, test, type Page } from '@playwright/test';

// Synthetic demo account from demo-app/src/data.ts.
const ADA = { email: 'ada@fernleaf.test', password: 'greenhouse-42', name: 'Ada Moss' };

async function addToCart(page: Page, productName: string, quantity: number): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name: productName }).click();
  await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
  await page.getByLabel('Quantity').fill(String(quantity));
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('status')).toHaveText(`${productName} was added.`);
}

async function signIn(page: Page): Promise<void> {
  await page.getByLabel('Email').fill(ADA.email);
  await page.getByLabel('Password').fill(ADA.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('shop', () => {
  test('lists every product and filters by category', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shop all plants & supplies');
    await expect(page.getByText('12 products')).toBeVisible();

    await page.getByLabel('Category').selectOption({ label: 'Pots' });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('3 products')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Glazed Pot, Ocean Blue' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Snake Plant' })).toHaveCount(0);
  });

  test('sorts by price, lowest first', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Sort by').selectOption({ label: 'Price: low to high' });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Terracotta Pot, Small');
  });

  test('search finds matching products', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Search' }).fill('terracotta');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Search results');
    await expect(page.getByRole('status')).toHaveText('2 results for "terracotta"');
  });

  test('search with no matches says so', async ({ page }) => {
    await page.goto('/search?q=cactus');
    await expect(page.getByRole('status')).toHaveText('No products match "cactus".');
  });

  test('an out-of-stock product cannot be added to the cart', async ({ page }) => {
    await page.goto('/products/fiddle-leaf-fig');
    await expect(page.getByText('Out of stock')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
  });
});

test.describe('cart', () => {
  test('starts empty', async ({ page }) => {
    await page.goto('/cart');
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Cart (0)' })).toBeVisible();
  });

  test('adding two of an item updates the count, line total and subtotal', async ({ page }) => {
    await addToCart(page, 'Monstera Deliciosa', 2);
    await expect(page.getByRole('link', { name: 'Cart (2)' })).toBeVisible();
    await expect(page.getByRole('row', { name: /Monstera Deliciosa/ })).toContainText('$68.00');

    const summary = page.getByRole('region', { name: 'Order summary' });
    await expect(summary).toContainText('Subtotal $68.00');
    await expect(summary).toContainText('Shipping Free');
    await expect(summary).toContainText('Order total $68.00');
  });

  test('orders under $50 pay shipping', async ({ page }) => {
    await addToCart(page, 'Snake Plant', 1);
    const summary = page.getByRole('region', { name: 'Order summary' });
    await expect(summary).toContainText('Shipping $5.95');
    await expect(summary).toContainText('Order total $27.95');
  });

  test('changing the quantity and removing an item', async ({ page }) => {
    await addToCart(page, 'Golden Pothos', 1);
    await page.getByLabel('Quantity for Golden Pothos').fill('3');
    await page.getByRole('button', { name: 'Update' }).click();
    await expect(page.getByRole('status')).toHaveText('Cart updated.');
    await expect(page.getByRole('link', { name: 'Cart (3)' })).toBeVisible();

    await page.getByRole('button', { name: 'Remove Golden Pothos' }).click();
    await expect(page.getByRole('status')).toHaveText('Golden Pothos was removed.');
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
  });

  test('a valid promo code takes 10% off', async ({ page }) => {
    await addToCart(page, 'Monstera Deliciosa', 2);
    await page.getByLabel('Promo code').fill('FERN10');
    await page.getByRole('button', { name: 'Apply code' }).click();
    await expect(page.getByRole('status')).toHaveText('Promo code FERN10 applied: 10% off.');
    const summary = page.getByRole('region', { name: 'Order summary' });
    await expect(summary).toContainText('Discount (FERN10) -$6.80');
    await expect(summary).toContainText('Order total $61.20');
  });

  test('expired and unknown promo codes are rejected', async ({ page }) => {
    await addToCart(page, 'Snake Plant', 1);
    await page.getByLabel('Promo code').fill('SPRING5');
    await page.getByRole('button', { name: 'Apply code' }).click();
    await expect(page.getByRole('alert')).toHaveText('This code has expired.');

    await page.getByLabel('Promo code').fill('NOPE');
    await page.getByRole('button', { name: 'Apply code' }).click();
    await expect(page.getByRole('alert')).toHaveText("That code isn't valid.");
  });
});

test.describe('account', () => {
  test('wrong password shows an error', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(ADA.email);
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.');
  });

  test('signing in and out', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in' }).click();
    await signIn(page);
    await expect(page.getByRole('status')).toHaveText(`Welcome back, ${ADA.name}.`);
    await expect(page.getByText(`Signed in as ${ADA.name}`)).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('status')).toHaveText('You have signed out.');
  });
});

test.describe('checkout', () => {
  test('requires signing in first, then returns to checkout', async ({ page }) => {
    await addToCart(page, 'Snake Plant', 1);
    await page.getByRole('link', { name: 'Proceed to checkout' }).click();
    await expect(page.getByRole('status')).toHaveText('Please sign in to check out.');
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checkout');
  });

  test('shows a message for each missing field', async ({ page }) => {
    await addToCart(page, 'Snake Plant', 1);
    await page.goto('/login?next=/checkout');
    await signIn(page);
    await page.getByLabel('Full name').fill('');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByRole('alert')).toHaveText('Please fix the errors below.');
    await expect(page.getByText('Full name is required.')).toBeVisible();
    await expect(page.getByText('Street address is required.')).toBeVisible();
    await expect(page.getByText('City is required.')).toBeVisible();
    await expect(page.getByText('Enter a valid 5-digit code.')).toBeVisible();
    await expect(page.getByLabel('City')).toHaveAttribute('aria-invalid', 'true');
  });

  test('placing an order shows a confirmation and empties the cart', async ({ page }) => {
    await addToCart(page, 'Monstera Deliciosa', 2);
    await page.goto('/login?next=/checkout');
    await signIn(page);
    await page.getByLabel('Street address').fill('12 Fern Lane');
    await page.getByLabel('City').fill('Mossbury');
    await page.getByLabel('Postcode').fill('40210');
    await page.getByRole('radio', { name: 'Pay on delivery' }).check();
    await page.getByRole('button', { name: 'Place order' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Order confirmed');
    await expect(page.getByText(/Your order number is FL-\d+\./)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Order summary' })).toContainText('Order total $68.00');
    await expect(page.getByRole('link', { name: 'Cart (0)' })).toBeVisible();
  });

  test('store credit must cover the order', async ({ page }) => {
    await addToCart(page, 'Brass Watering Can', 1);
    await page.goto('/login?next=/checkout');
    await signIn(page);
    await page.getByLabel('Street address').fill('12 Fern Lane');
    await page.getByLabel('City').fill('Mossbury');
    await page.getByLabel('Postcode').fill('40210');
    await page.getByRole('radio', { name: 'Store credit' }).check();
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByRole('alert')).toHaveText('Not enough store credit for this order.');
  });
});
