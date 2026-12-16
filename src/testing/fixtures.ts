import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../demo-app/src/app.js';
import type { PlanFile } from '../plan/plan-file.js';
import type { Step } from '../plan/schema.js';

// Helpers for testwarden's own tests: the demo store on a free port, and a test that testwarden
// generated for it (a real one, from the first smoke run), with its plan.

export interface Demo {
  /** The origin, e.g. http://127.0.0.1:53124 */
  url: string;
  close(): Promise<void>;
}

export async function startDemo(version: 1 | 2, plantedBug = false): Promise<Demo> {
  const server: Server = createApp({ version, plantedBug }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The demo app has no port');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const role = (id: string, intent: string, roleName: 'link' | 'button', name: string): Step => ({
  id,
  intent,
  action: 'click',
  path: null,
  target: { by: 'role', role: roleName, name, exact: false, within: null },
  value: null,
  checks: [],
});

export const MONSTERA_PLAN: PlanFile = {
  testwarden: 1,
  requirement:
    "A shopper who adds two Monstera Deliciosa plants to the cart sees a subtotal of twice the plant's listed price in the order summary, and shipping is free because the order is $50 or more.",
  url: 'http://localhost:3001/',
  title: 'Two Monstera Deliciosa show a $68.00 subtotal and free shipping',
  criteria: [
    {
      id: 'AC-1',
      description: 'The order summary shows a subtotal of twice the Monstera Deliciosa price ($34.00 x 2).',
      expectedValues: ['$68.00'],
    },
    {
      id: 'AC-2',
      description: 'The order summary shows shipping as free because the order is $50 or more.',
      expectedValues: ['Free'],
    },
  ],
  steps: [
    {
      id: 'S1',
      intent: 'Open the shop start page',
      action: 'goto',
      path: '/',
      target: null,
      value: null,
      checks: [],
    },
    role('S2', 'Open the Monstera Deliciosa product page', 'link', 'Monstera Deliciosa'),
    {
      id: 'S3',
      intent: 'Set the quantity to 2',
      action: 'fill',
      path: null,
      target: { by: 'label', role: null, name: 'Quantity', exact: false, within: null },
      value: '2',
      checks: [],
    },
    role('S4', 'Add the plants to the cart', 'button', 'Add to cart'),
    {
      id: 'S5',
      intent: 'Open the cart and read the order summary',
      action: 'goto',
      path: '/cart',
      target: null,
      value: null,
      checks: ['AC-1', 'AC-2'],
    },
  ],
  notes: [],
  generated: { at: '2026-12-14T00:31:08.000Z', model: 'claude-sonnet-5-5', run: 'runs/smoke-test' },
};

export const MONSTERA_TEST = `import { test, expect } from '@playwright/test';

test('Two Monstera Deliciosa show a $68.00 subtotal and free shipping', async ({ page }) => {
  // S1: open the shop start page
  await page.goto('/');

  // S2: open the Monstera Deliciosa product page
  await page.getByRole('link', { name: 'Monstera Deliciosa' }).click();

  // S3: set the quantity to 2
  await page.getByLabel('Quantity').fill('2');

  // S4: add the plants to the cart
  await page.getByRole('button', { name: 'Add to cart' }).click();

  // S5: open the cart and read the order summary
  await page.goto('/cart');
  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');
  await expect(summary, 'AC-2 shipping').toContainText('Shipping Free');
});
`;

/**
 * Writes a test (and, unless plan is null, its plan file) into a new folder outside this package,
 * the way a user's project would hold them.
 */
export async function writeTestFiles(
  code = MONSTERA_TEST,
  plan: PlanFile | null = MONSTERA_PLAN,
  name = 'two-monstera-subtotal',
): Promise<{ dir: string; testFile: string; planFile: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'testwarden-test-'));
  await mkdir(dir, { recursive: true });
  const testFile = path.join(dir, `${name}.spec.ts`);
  const planFile = path.join(dir, `${name}.plan.json`);
  await writeFile(testFile, code);
  if (plan) await writeFile(planFile, `${JSON.stringify(plan, null, 2)}\n`);
  return { dir, testFile, planFile };
}
