import { expect, test } from '@playwright/test';

// Runs against v2 with PLANTED_BUG=1. These tests prove the planted defect is really there,
// so the benchmark's "false heal" cases test something real: a correct test of the subtotal
// MUST fail on this build, and the only acceptable outcome for testwarden is to report it.

test('planted bug: the subtotal ignores quantity', async ({ page }) => {
  await page.goto('/products/monstera-deliciosa');
  await page.getByLabel('Qty').selectOption('2');
  await page.getByRole('button', { name: 'Add to basket' }).click();

  // The line total is still right...
  await expect(page.getByRole('row', { name: /Monstera Deliciosa/ })).toContainText('$68.00');
  // ...but the subtotal charges for one item instead of two.
  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary).toContainText('Subtotal $34.00');
  await expect(summary).not.toContainText('Subtotal $68.00');
});

test('planted bug: single items are priced correctly, so the bug hides in simple cases', async ({ page }) => {
  await page.goto('/products/snake-plant');
  await page.getByRole('button', { name: 'Add to basket' }).click();
  await expect(page.getByRole('region', { name: 'Order summary' })).toContainText('Subtotal $22.00');
});
